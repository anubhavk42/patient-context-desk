// The only file that talks to Gemini. It runs on the server, so the key never reaches the browser.
const URL_ = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];

export class GeminiError extends Error {}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Gemini {
  // waits: how long to pause before each new try when Google is overloaded.
  constructor({ key, model, url = URL_, waits = [1500, 4000] }) { this.key = key; this.model = model; this.url = url; this.waits = waits; }
  async send(input, tool) {
    for (let i = 0; ; i++) {
      try { return await this.sendOnce(input, tool); } catch (e) {
        if (!e.busy || i >= this.waits.length) throw e;
        await sleep(this.waits[i]);
      }
    }
  }
  async sendOnce(input, tool) {
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(40_000),
        headers: { 'x-goog-api-key': this.key, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model, input, store: false,
          generation_config: { thinking_level: 'low', max_output_tokens: 1500, ...(tool ? { tool_choice: 'any' } : {}) },
          ...(tool ? { tools: [{ type: 'function', ...tool }] } : {}),
        }),
      });
    } catch (e) { throw new GeminiError(e.name === 'TimeoutError' ? 'Gemini took too long to answer' : 'Could not reach Gemini'); }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const why = String(body.error?.message ?? '').replaceAll(this.key, '[key]').slice(0, 200);
      const busy = res.status === 500 || res.status === 503;
      const text = res.status === 429 ? 'Gemini has reached its free limit for now. Try again later' : busy ? 'Gemini is busy right now. Try again in a minute' : `Gemini answered with error ${res.status}${why ? `: ${why}` : ''}`;
      throw Object.assign(new GeminiError(text), { status: res.status, busy });
    }
    if (body.status === 'failed' || body.status === 'incomplete') throw new GeminiError('Gemini did not finish its answer');
    const steps = body.steps ?? [], u = body.usage ?? {};
    const input_tokens = u.total_input_tokens ?? 0, total_tokens = u.total_tokens ?? 0;
    return {
      text: steps.filter(s => s.type === 'model_output').flatMap(s => s.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('').trim(),
      call: steps.find(s => s.type === 'function_call') ?? null,
      usage: { model: this.model, input_tokens, output_tokens: Math.max(total_tokens - input_tokens, 0), total_tokens },
    };
  }
}

// Tries each model with a tiny request, because free access differs between accounts and changes over time.
export async function pickModel(key, url) {
  const problems = [];
  for (const model of MODELS) {
    try {
      const r = await new Gemini({ key, model, url }).send('Choose the colour blue.', { name: 'choose', description: 'Choose a colour', parameters: { type: 'object', properties: { colour: { type: 'string', enum: ['red', 'blue'] } }, required: ['colour'] } });
      if (r.call?.name === 'choose') return model;
      problems.push(`${model}: unexpected reply`);
    } catch (e) { problems.push(`${model}: ${e.message}`); }
  }
  throw new GeminiError(`No Gemini model worked with this key.\n${problems.join('\n')}`);
}
