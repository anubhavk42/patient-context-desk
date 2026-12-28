// Runs the app on this computer: node server.js
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService, runTests } from './app/core/service.js';
import { DATAPACK_NAMES, GUIDANCE_PACK } from './app/core/gateway.js';
import { loadKey } from './server/env.js';
import { Gemini } from './server/gemini.js';
import { MekoClient, MekoStore, findDatapacks } from './server/meko.js';
import { VisitorStore, Visitors } from './server/public.js';

const ROOT = fileURLToPath(new URL('./app/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const send = (res, status, type, body) => { res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff' }); res.end(body); };
const json = (res, status, body) => send(res, status, 'application/json', JSON.stringify(body));

// makeStore gives a fresh store: undefined keeps data in memory, or it returns a MekoStore.
// publicHost turns on the public demo: separate visitors, daily limits and no free-text notes.
export function makeServer(makeStore = () => undefined, ai = null, { publicHost = null, limits } = {}) {
  const visitors = publicHost ? new Visitors(id => createService(makeStore(id, actor => visitors.turnAllowed(actor)), ai), limits) : null;
  const solo = { service: visitors ? null : createService(makeStore(), ai) };
  const run = {
    state: v => v.service.api.state(),
    summary: (v, a) => v.service.api.summary(a),
    check: (v, a) => v.service.api.check(a),
    decide: (v, a) => v.service.api.decide(visitors ? { ...a, note: '' } : a),
    write: (v, a) => v.service.api.write(a),
    explain: (v, a) => v.service.api.explain(a),
    trace: (v, a) => v.service.api.trace(a),
    askBilling: (v, a) => v.service.api.askBilling(a),
    billing: (v, a) => v.service.api.billing(a),
    share: (v, a) => v.service.api.share(a),
    handover: (v, a) => v.service.api.handover(a),
    answer: (v, a) => v.service.api.answer(a),
    newSession: v => v.service.api.newSession(),
    runTests: () => runTests(),
    reset: v => { v.service = createService(visitors ? makeStore(v.id, actor => visitors.turnAllowed(actor)) : makeStore(), ai); return {}; },
  };
  return createServer(async (req, res) => {
    const host = req.headers.host ?? '';
    const allowed = visitors ? host === publicHost : /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/health') return json(res, 200, { app: 'patient-context-desk' });
    if (!allowed) return json(res, 403, { error: visitors ? 'Wrong address' : 'Open this on localhost' });
    if (path.startsWith('/api/')) {
      const name = path.slice(5);
      if (req.method !== 'POST' || !Object.hasOwn(run, name)) return json(res, 404, { error: 'Not found' });
      if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'Send JSON' });
      try {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 10_000) return json(res, 413, { error: 'Too long' }); }
        const args = JSON.parse(body || '{}');
        let v = solo;
        if (visitors) {
          const got = visitors.get(req.headers.cookie); v = got.v;
          if (got.fresh) res.setHeader('set-cookie', `desk=${v.id}; Path=/; HttpOnly; Secure; SameSite=Lax`);
          if (name !== 'state') visitors.spend(v, name);
        }
        const out = await run[name](v, args);
        return json(res, 200, name === 'state' ? { ...out, public: Boolean(visitors) } : out);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    try {
      const file = normalize(join(ROOT, decodeURIComponent(path === '/' ? 'index.html' : path)));
      if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) || !TYPES[extname(file)]) throw new Error();
      send(res, 200, TYPES[extname(file)], await readFile(file));
    } catch { send(res, 404, 'text/plain', 'Not found'); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000, publicHost = process.env.PUBLIC_HOST || null;
  try {
    const key = loadKey();
    let makeStore;
    if (key) {
      const client = new MekoClient({ key }), optional = [GUIDANCE_PACK];
      const clients = process.env.MEKO_BILLING_KEY ? { billing: new MekoClient({ key: process.env.MEKO_BILLING_KEY }) } : {};
      const locked = [...DATAPACK_NAMES.filter(n => n !== 'billing'), GUIDANCE_PACK];
      let proof = null;
      const check = async (store, ids) => { proof = await store.probe('billing', locked.filter(n => ids[n])); if (proof) console.log(`Billing's own Meko account: ${Object.entries(proof).map(([d, r]) => `${d} ${r}`).join(', ')}`); };
      if (publicHost) {
        const ids = await findDatapacks(client, [...DATAPACK_NAMES, 'meko_default_datapack'], { optional });
        const files = new MekoStore(client, ids, clients), scratch = Object.fromEntries(DATAPACK_NAMES.map(n => [n, ids.meko_default_datapack]));
        await check(files, ids);
        makeStore = (visitor, turnAllowed) => Object.assign(new VisitorStore(files, client, scratch, visitor, turnAllowed), { proof });
      } else {
        const ids = await findDatapacks(client, DATAPACK_NAMES, { optional });
        await check(new MekoStore(client, ids, clients), ids);
        makeStore = () => Object.assign(new MekoStore(client, ids, clients), { proof });
      }
    }
    const { GEMINI_API_KEY, GEMINI_MODEL } = process.env;
    const ai = GEMINI_API_KEY && GEMINI_MODEL ? new Gemini({ key: GEMINI_API_KEY, model: GEMINI_MODEL }) : null;
    makeServer(makeStore, ai, { publicHost }).on('error', e => {
      console.error(e.code === 'EADDRINUSE' ? `The app is already running in another window. To stop it, paste:\nkill $(lsof -a -c node -ti tcp:${port} -sTCP:LISTEN)` : `Could not start. ${e.message}`);
      process.exitCode = 1;
    }).listen(port, publicHost ? '0.0.0.0' : '127.0.0.1', () => console.log(`${key ? 'Connected to Meko.' : 'Running without Meko. To connect: npm run setup'}\n${ai ? `Gemini is ready (${ai.model}).` : 'Running without Gemini. To connect: npm run setup:gemini'}\n${publicHost ? `Public demo at https://${publicHost}` : `Open http://localhost:${port}`}`));
  } catch (e) { console.error(`Could not start. ${e.message}`); process.exitCode = 1; }
}
