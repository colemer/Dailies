// Stripe tells us when a subscription starts, changes or ends. The signature is checked
// before anything is read, and each event is applied once.
import { rpc, SUPABASE_URL, SERVICE_KEY } from '../_shared/common.ts';

const SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';
const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const enc = new TextEncoder();

async function validSignature(payload: string, header: string): Promise<boolean> {
  if (!SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=', 2) as [string, string]).filter((x) => x.length === 2 && x[0] === 't'));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const sigs = header.split(',').filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3));
  const key = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${payload}`)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.some((s) => s.length === hex.length && timingSafe(s, hex));
}
function timingSafe(a: string, b: string) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function firstTime(id: string): Promise<boolean> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/stripe_events`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify({ id }),
  });
  return res.status === 201;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const payload = await req.text();
  if (payload.length > 200_000) return new Response('too big', { status: 413 });
  if (!(await validSignature(payload, req.headers.get('stripe-signature') ?? ''))) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(payload);
  const types = ['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];
  if (!types.includes(ev.type)) return new Response('ignored', { status: 200 });
  if (!(await firstTime(ev.id))) return new Response('duplicate', { status: 200 });
  try {
    // Events can arrive out of order, so read the subscription as it is now.
    const r = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(ev.data.object.id)}`, { headers: { authorization: `Bearer ${STRIPE_KEY}` } });
    if (!r.ok) throw new Error('stripe read ' + r.status);
    const sub = await r.json();
    const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
    await rpc('set_subscription', {
      p_customer: sub.customer,
      p_subscription: sub.id,
      p_status: sub.status,
      p_period_end: end ? new Date(end * 1000).toISOString() : null,
    });
  } catch (e) {
    console.error(e);
    // Let Stripe retry: forget that we saw it.
    await fetch(`${SUPABASE_URL}/rest/v1/stripe_events?id=eq.${encodeURIComponent(ev.id)}`, {
      method: 'DELETE', headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` },
    });
    return new Response('retry', { status: 500 });
  }
  return new Response('ok', { status: 200 });
});
