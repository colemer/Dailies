-- Dailies public backend.
-- Clients can read only their own profile. Everything else (quotas, AI usage, billing)
-- is changed only by the edge functions, which run with the service role.

-- ---------- limits: one place to change them ----------
create or replace function public.dailies_limits() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'free', jsonb_build_object(
      'plans_total', 2,        -- one plan plus one redo, ever
      'scripts_total', 12,     -- shot lists, ever
      'plan_days', 2,
      'videos_per_day', 3,
      'channels', 1),
    'pro', jsonb_build_object(
      'plans_month', 20,       -- fair use; keeps the worst case under the $19 price
      'scripts_month', 300,
      'per_hour', 60,
      'plan_days', 30,
      'max_videos', 45,
      'channels', 100),
    'per_minute', 6            -- every account
  );
$$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  name text not null default '',
  phone text not null default '',
  plan text not null default 'free' check (plan in ('free', 'pro')),
  is_admin boolean not null default false,
  stripe_customer_id text unique,
  stripe_subscription_id text,
  subscription_status text,
  current_period_end timestamptz,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles for select to authenticated using (auth.uid() = id);
-- No insert, update or delete policies: users cannot change their plan or anything else.
revoke insert, update, delete on public.profiles from anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    left(regexp_replace(coalesce(new.raw_user_meta_data ->> 'name', ''), '[\r\n\t]', ' ', 'g'), 80),
    left(regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '[^0-9+() .-]', '', 'g'), 32)
  )
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- AI usage log ----------
create table public.ai_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('plan', 'script')),
  model text not null default '',
  status text not null default 'started' check (status in ('started', 'ok', 'failed')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);
create index ai_calls_user_time on public.ai_calls (user_id, created_at desc);
create index ai_calls_time on public.ai_calls (created_at);
alter table public.ai_calls enable row level security;   -- no policies: server only
revoke all on public.ai_calls from anon, authenticated;

create table public.stripe_events (
  id text primary key,
  created_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from anon, authenticated;

-- ---------- quota check and reservation ----------
-- Runs under a per-user lock, so two requests at once can't both slip under a limit.
-- A started call counts against the limit; a call the server marks failed is given back.
create or replace function public.begin_ai_call(p_user uuid, p_kind text, p_daily_cap numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim jsonb := public.dailies_limits();
  prof public.profiles;
  spent numeric;
  n_minute int; n_hour int; n_kind int;
  cap int;
  new_id bigint;
begin
  if p_kind not in ('plan', 'script') then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 7));
  select * into prof from public.profiles where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'auth');
  end if;

  -- Everyone's spend in the last 24 hours: a hard stop for the whole service.
  select coalesce(sum(cost_usd), 0) into spent from public.ai_calls where created_at > now() - interval '24 hours';
  if spent >= p_daily_cap then
    return jsonb_build_object('ok', false, 'code', 'busy');
  end if;

  select count(*) into n_minute from public.ai_calls
   where user_id = p_user and created_at > now() - interval '1 minute';
  if n_minute >= (lim ->> 'per_minute')::int then
    return jsonb_build_object('ok', false, 'code', 'slow');
  end if;

  if prof.plan = 'pro' then
    select count(*) into n_hour from public.ai_calls
     where user_id = p_user and created_at > now() - interval '1 hour';
    if n_hour >= (lim -> 'pro' ->> 'per_hour')::int then
      return jsonb_build_object('ok', false, 'code', 'slow');
    end if;
    select count(*) into n_kind from public.ai_calls
     where user_id = p_user and kind = p_kind and status <> 'failed'
       and created_at > date_trunc('month', now());
    cap := (lim -> 'pro' ->> (p_kind || 's_month'))::int;
  else
    select count(*) into n_kind from public.ai_calls
     where user_id = p_user and kind = p_kind and status <> 'failed';
    cap := (lim -> 'free' ->> (p_kind || 's_total'))::int;
  end if;
  if n_kind >= cap then
    return jsonb_build_object('ok', false, 'code', 'quota', 'plan', prof.plan);
  end if;

  insert into public.ai_calls (user_id, kind) values (p_user, p_kind) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'plan', prof.plan, 'limits', lim -> prof.plan);
end $$;

create or replace function public.finish_ai_call(p_id bigint, p_status text, p_model text, p_in int, p_out int, p_cost numeric)
returns void
language sql security definer set search_path = public as $$
  update public.ai_calls
     set status = case when p_status in ('ok', 'failed') then p_status else status end,
         model = left(coalesce(p_model, ''), 60),
         input_tokens = greatest(coalesce(p_in, 0), 0),
         output_tokens = greatest(coalesce(p_out, 0), 0),
         cost_usd = greatest(coalesce(p_cost, 0), 0)
   where id = p_id;
$$;

create or replace function public.usage_status(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  prof public.profiles;
  lim jsonb := public.dailies_limits();
  since timestamptz;
begin
  select * into prof from public.profiles where id = p_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'auth'); end if;
  since := case when prof.plan = 'pro' then date_trunc('month', now()) else '-infinity'::timestamptz end;
  return jsonb_build_object(
    'ok', true,
    'plan', prof.plan,
    'name', prof.name,
    'email', prof.email,
    'is_admin', prof.is_admin,
    'subscription_status', prof.subscription_status,
    'current_period_end', prof.current_period_end,
    'limits', lim -> prof.plan,
    'used', jsonb_build_object(
      'plans', (select count(*) from public.ai_calls where user_id = p_user and kind = 'plan' and status <> 'failed' and created_at > since),
      'scripts', (select count(*) from public.ai_calls where user_id = p_user and kind = 'script' and status <> 'failed' and created_at > since)
    )
  );
end $$;

-- Billing state, set only by the Stripe webhook.
create or replace function public.set_subscription(p_customer text, p_subscription text, p_status text, p_period_end timestamptz)
returns void
language sql security definer set search_path = public as $$
  update public.profiles
     set plan = case when p_status in ('active', 'trialing') then 'pro' else 'free' end,
         stripe_subscription_id = p_subscription,
         subscription_status = p_status,
         current_period_end = p_period_end
   where stripe_customer_id = p_customer
     -- an old subscription ending must not cancel a newer active one
     and not (p_status not in ('active', 'trialing') and plan = 'pro'
              and stripe_subscription_id is not null and stripe_subscription_id <> p_subscription);
$$;

-- Only the service role (the edge functions) may call these.
revoke execute on function public.begin_ai_call(uuid, text, numeric) from public, anon, authenticated;
revoke execute on function public.finish_ai_call(bigint, text, text, int, int, numeric) from public, anon, authenticated;
revoke execute on function public.usage_status(uuid) from public, anon, authenticated;
revoke execute on function public.set_subscription(text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.begin_ai_call(uuid, text, numeric) to service_role;
grant execute on function public.finish_ai_call(bigint, text, text, int, int, numeric) to service_role;
grant execute on function public.usage_status(uuid) to service_role;
grant execute on function public.set_subscription(text, text, text, timestamptz) to service_role;
