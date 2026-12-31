# Taking Dailies public: setup

Everything is built. These steps connect the accounts that only you can create and pay for.
None of the keys below ever go in this repo, in chat, or in `config.js` (except the two public values in step 2).

## 1. Supabase (accounts, database, server)
1. Create a project at supabase.com (free tier is fine to launch). Save the database password.
2. **Authentication → Providers → Email:** on. Turn **Confirm email** on.
3. **Authentication → Email Templates → Magic Link:** replace the body with:
   `Your Dailies code is {{ .Token }}. It expires in 1 hour.` (same for **Confirm signup**).
4. **Authentication → SMTP:** connect a sender (Resend's free tier works). Supabase's built-in email only sends a few per hour, which breaks sign-up at launch.
5. **Authentication → Rate Limits:** leave the defaults (they cap code emails per hour).
6. Optional but recommended: **Authentication → Attack Protection → CAPTCHA** with Cloudflare Turnstile. Put the Turnstile *site* key in `config.js` as `turnstileSiteKey`.
7. **Authentication → URL Configuration:** Site URL `https://colemer.github.io/Dailies/`.

## 2. Public values in `config.js`
From **Project Settings → API**: the Project URL and the `anon` `public` key. Both are designed to be public.

## 3. Anthropic
Create an API key at console.anthropic.com in a workspace just for Dailies, and set a **monthly spend limit** on that workspace (e.g. $100). That is the last line of defense under the app's own daily cap.

## 4. Stripe
1. Create a product "Dailies Pro" with a **$19/month** recurring price. Copy the price ID (`price_…`).
2. **Developers → Webhooks → Add endpoint:** `https://<project-ref>.supabase.co/functions/v1/stripe-webhook`, events `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy the signing secret (`whsec_…`).
3. **Settings → Billing → Customer portal:** turn on cancel and update payment method.
4. Start in test mode; switch the keys to live when you're ready.

## 5. GitHub secrets (repo → Settings → Secrets and variables → Actions)
Secrets: `SUPABASE_ACCESS_TOKEN` (supabase.com → Account → Access tokens), `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`,
`ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`.
Optional variables: `DAILY_SPEND_CAP_USD` (default 15), `APP_URL`, `APP_ORIGINS`.
Then **Actions → Deploy backend → Run workflow**.

## 6. Make your own account Pro
Sign up in the app, then in Supabase **SQL editor**:
```sql
update profiles set plan = 'pro', is_admin = true where email = 'you@example.com';
```
Admins also see the ready-made BlueWater plan.

## Limits (change in `supabase/migrations`, function `dailies_limits`)
| | Free | Pro |
|---|---|---|
| Channels | 1 | unlimited |
| AI plans | 2 total, 2 days each, ≤3 videos/day | 20 a month, up to 30 days |
| AI shot lists | 12 total | 300 a month |
| Model | Haiku (cheapest) | Sonnet |
| Speed | 6 calls/minute | 6/minute, 60/hour |

All of this is enforced on the server. Service-wide, AI calls stop for everyone once the last 24 hours' spend reaches `DAILY_SPEND_CAP_USD`.
