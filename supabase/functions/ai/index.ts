// Dailies AI endpoint: plans a channel or writes a shot list for a signed-in user.
// The browser never sees the Anthropic key, never chooses the model, the prompt or the length,
// and every call is checked against the user's plan and the service-wide daily spend cap first.
import { cors, json, userFrom, rpc, readJson, str, int, originAllowed } from '../_shared/common.ts';
import { PLAN_TOOL, PLAN_SYS, SCRIPT_TOOL, SCRIPT_SYS } from '../_shared/prompts.ts';

const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const DAILY_CAP = Number(Deno.env.get('DAILY_SPEND_CAP_USD') ?? '15');
const MODELS: Record<string, string> = {
  free: Deno.env.get('MODEL_FREE') ?? 'claude-haiku-5-5',
  pro: Deno.env.get('MODEL_PRO') ?? 'claude-sonnet-5-5',
};
// Dollars per million tokens [input, output]. Kept on the high side so the spend cap trips early.
const PRICES: Record<string, [number, number]> = JSON.parse(
  Deno.env.get('MODEL_PRICES') ?? '{"claude-haiku-5-5":[1,5],"claude-sonnet-5-5":[2,10]}',
);
const MAX_TOKENS = { free: { plan: 3000, script: 2500 }, pro: { plan: 16000, script: 4000 } } as const;

type Limits = { plan_days?: number; videos_per_day?: number; max_videos?: number };

function planRequest(body: Record<string, unknown>, tier: 'free' | 'pro', lim: Limits) {
  const text = str(body.text, 600);
  if (text.length < 3) return null;
  const ch = (body.channel ?? {}) as Record<string, unknown>;
  const name = str(ch.name, 60), objective = str(ch.objective, 200);
  const rules = tier === 'free'
    ? `\n\nThis is a free account: plan exactly ${lim.plan_days ?? 2} days, numbered 1 to ${lim.plan_days ?? 2}, with at most ${lim.videos_per_day ?? 3} videos a day. Use the pace the person asked for if it fits inside that, otherwise ${lim.videos_per_day ?? 3} a day.`
    : `\n\nPlan at most ${lim.plan_days ?? 30} days and at most ${lim.max_videos ?? 45} videos in total. If the person asks for more, plan the first ${lim.max_videos ?? 45} and say in the pace field that the rest can be planned next.`;
  const prompt = (name ? `Channel: ${name}${objective ? '\nObjective: ' + objective : ''}\n\n` : '') + `What the person asked for:\n${text}` + rules;
  return { system: PLAN_SYS, prompt, tool: PLAN_TOOL };
}

function scriptRequest(body: Record<string, unknown>) {
  const ch = (body.channel ?? {}) as Record<string, unknown>;
  const v = (body.video ?? {}) as Record<string, unknown>;
  const title = str(v.title, 120);
  if (!title) return null;
  const prompt = `Channel: ${str(ch.name, 60)}${ch.objective ? ' (' + str(ch.objective, 200) + ')' : ''}
Audience: ${str(ch.audience, 200) || 'general'}
Tone: ${str(ch.tone, 120) || 'natural'}

Video ${int(v.n, 1, 999, 1)}: ${title}
Format: ${str(v.format, 60) || 'talking head'}
Target length: ${int(v.seconds, 5, 180, 30)} seconds
Theme: ${str(v.theme, 80) || 'none'}
Opening line: "${str(v.hook, 200)}"

Write its shot list.`;
  return { system: SCRIPT_SYS, prompt, tool: SCRIPT_TOOL };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { code: 'method' });
  if (!originAllowed(req)) return json(req, 403, { code: 'origin' });

  const user = await userFrom(req);
  if (!user) return json(req, 401, { code: 'auth' });
  const body = await readJson(req);
  if (!body) return json(req, 400, { code: 'bad_request' });

  const action = body.action;
  if (action === 'status') {
    const s = await rpc('usage_status', { p_user: user.id });
    return json(req, 200, s);
  }
  if (action !== 'plan' && action !== 'script') return json(req, 400, { code: 'bad_request' });
  if (!ANTHROPIC_KEY) return json(req, 503, { code: 'busy' });

  // Reserve the call (or refuse) before spending anything.
  const r = await rpc<{ ok: boolean; code?: string; id?: number; plan?: 'free' | 'pro'; limits?: Limits }>(
    'begin_ai_call', { p_user: user.id, p_kind: action, p_daily_cap: DAILY_CAP },
  );
  if (!r.ok) return json(req, r.code === 'auth' ? 401 : 429, { code: r.code, plan: r.plan });
  const tier = r.plan === 'pro' ? 'pro' : 'free';
  const built = action === 'plan' ? planRequest(body, tier, r.limits ?? {}) : scriptRequest(body);
  const model = MODELS[tier];
  const finish = (status: string, inT = 0, outT = 0) => {
    const [pi, po] = PRICES[model] ?? [2, 10];
    return rpc('finish_ai_call', { p_id: r.id, p_status: status, p_model: model, p_in: inT, p_out: outT, p_cost: (inT * pi + outT * po) / 1e6 }).catch(() => {});
  };
  if (!built) { await finish('failed'); return json(req, 400, { code: 'bad_request' }); }

  let upstream: Response;
  try {
    upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model, max_tokens: MAX_TOKENS[tier][action], system: built.system,
        messages: [{ role: 'user', content: built.prompt }],
        tools: [built.tool], tool_choice: { type: 'tool', name: built.tool.name }, stream: true,
      }),
    });
  } catch {
    await finish('failed');
    return json(req, 502, { code: 'upstream' });
  }
  if (!upstream.ok || !upstream.body) {
    await finish('failed');
    console.error('anthropic error', upstream.status, await upstream.text().catch(() => ''));
    return json(req, upstream.status === 429 || upstream.status === 529 ? 503 : 502, { code: upstream.status === 529 ? 'busy' : 'upstream' });
  }

  // Pass Anthropic's event stream straight through, reading the token counts as it goes by.
  let inT = 0, outT = 0, buf = '';
  const dec = new TextDecoder();
  const reader = upstream.body.getReader();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { controller.close(); await finish('ok', inT, outT); return; }
        controller.enqueue(value);
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          try {
            const d = JSON.parse(line.slice(5));
            if (d.type === 'message_start') inT = d.message?.usage?.input_tokens ?? inT;
            if (d.type === 'message_delta') outT = d.usage?.output_tokens ?? outT;
          } catch { /* partial line */ }
        }
      } catch (e) {
        controller.error(e);
        await finish('ok', inT, outT);
      }
    },
    async cancel() {
      await reader.cancel().catch(() => {});
      await finish('ok', inT, outT); // the browser left; what was generated still counts
    },
  });
  return new Response(stream, { status: 200, headers: { ...cors(req), 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
});
