// Starts a Stripe checkout for Dailies Pro, or opens the Stripe billing portal.
// Only signed-in users; the price, the return pages and the customer are all decided here, not by the browser.
import { cors, json, userFrom, readJson, originAllowed, SUPABASE_URL, SERVICE_KEY } from '../_shared/common.ts';

const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const PRICE = Deno.env.get('STRIPE_PRICE_ID') ?? '';
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://colemer.github.io/Dailies/').replace(/\/?$/, '/');

async function stripe(path: string, params: Record<string, string>) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${STRIPE_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`stripe ${path}: ${j?.error?.message ?? res.status}`);
  return j;
}

async function profile(id: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${id}&select=email,name,plan,stripe_customer_id`, {
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` },
  });
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] : null;
}

async function saveCustomer(id: string, customer: string) {
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${id}&stripe_customer_id=is.null`, {
    method: 'PATCH',
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ stripe_customer_id: customer }),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { code: 'method' });
  if (!originAllowed(req)) return json(req, 403, { code: 'origin' });
  if (!STRIPE_KEY || !PRICE) return json(req, 503, { code: 'billing_off' });
  const user = await userFrom(req);
  if (!user) return json(req, 401, { code: 'auth' });
  const body = await readJson(req, 2000);
  const p = await profile(user.id);
  if (!p) return json(req, 401, { code: 'auth' });

  try {
    let customer: string = p.stripe_customer_id;
    if (!customer) {
      const c = await stripe('customers', { email: p.email || user.email, name: p.name || '', 'metadata[user_id]': user.id });
      customer = c.id;
      await saveCustomer(user.id, customer);
      const again = await profile(user.id); // another request may have saved one first
      customer = again?.stripe_customer_id ?? customer;
    }
    if (body?.action === 'portal') {
      const s = await stripe('billing_portal/sessions', { customer, return_url: APP_URL + '#account' });
      return json(req, 200, { url: s.url });
    }
    if (p.plan === 'pro') return json(req, 409, { code: 'already_pro' });
    const s = await stripe('checkout/sessions', {
      mode: 'subscription', customer, client_reference_id: user.id,
      'line_items[0][price]': PRICE, 'line_items[0][quantity]': '1',
      allow_promotion_codes: 'true',
      'subscription_data[metadata][user_id]': user.id,
      success_url: APP_URL + '#upgraded', cancel_url: APP_URL + '#account',
    });
    return json(req, 200, { url: s.url });
  } catch (e) {
    console.error(e);
    return json(req, 502, { code: 'billing_error' });
  }
});
