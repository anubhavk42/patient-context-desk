// Uses a stand-in for Meko, built from its published docs and source. It does not contact Meko.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DATAPACKS } from '../app/core/data.js';
import { GUIDANCE } from '../app/core/guidance.js';
import { DATAPACK_NAMES } from '../app/core/gateway.js';
import { createService } from '../app/core/service.js';
import { MekoClient, MekoStore, findDatapacks, parseRecord } from '../server/meko.js';
import { measure, report } from '../server/measure.js';
import { makeServer } from '../server.js';
import { VisitorStore } from '../server/public.js';
import { request } from 'node:http';
import { makeGuidancePack, uploadAll } from '../server/upload.js';

const KEY = 'mko_tkn_test';
// Meko moves a Markdown heading into a "Section:" line above the text.
const asStored = (text, file) => text.replace(/^# (.+)\n+/, `Document: ${file.replace('.md', '')}\nSection: $1\n\n`);
async function fakeMeko({ sse = false } = {}) {
  const docs = { clinical: [], pharmacy: [], billing: [], guidance: [] }, promoted = [], files = new Map(), packs = ['clinical', 'pharmacy', 'billing', 'meko_default_datapack'], memories = [], conversations = new Map(), calls = [], tickets = new Map(), usageRows = [];
  let live = randomUUID(), base, leaked = false, turnCount = 0;
  const tools = {
    conversation_create: a => { if (!conversations.has(a.session_id)) conversations.set(a.session_id, { id: randomUUID().replaceAll('-', ''), agent_id: a.agent_id, dp: a.datapack_id }); return conversations.get(a.session_id); },
    datapack_list: (a, who) => packs.filter(n => who === 'owner' || n === 'billing').map(n => ({ datapack_id: `id-${n}`, datapack_name: n, grant: who === 'owner' ? 'owner' : 'contributor' })),
    datapack_create: a => { packs.push(a.name); return { datapack_id: `id-${a.name}`, name: a.name }; },
    memory_promote: a => { const out = { inserted_ids: [], updated_ids: [], not_found_ids: [] }; for (const id of a.memory_ids) { const i = memories.findIndex(m => m.id === id); if (i < 0) out.not_found_ids.push(id); else { promoted.push(...memories.splice(i, 1)); out.inserted_ids.push(id); } } return out; },
    artifact_put: a => { const h = createHash('sha256').update(Buffer.from(a.content_base64, 'base64')).digest('hex'); files.set(h, a); return { content_hash: h, filename: a.filename }; },
    artifact_get: a => ({ ...files.get(a.content_hash), content_hash: a.content_hash }),
    knowledgebase_search: a => ({ results: [...docs[a.datapack_id.slice(3)]].reverse().map(t => ({ chunk_text: t })) }),
    memory_add: a => { const m = { id: randomUUID(), data: a.text, dp: a.datapack_id }; memories.unshift(m); return { results: [{ id: m.id }] }; },
    memory_get_all: a => { if (a.promoted) return { promoted_memories: promoted.filter(m => m.dp === a.datapack_id), total_pages: 1 }; const all = memories.filter(m => m.dp === a.datapack_id), n = 1; return { memories: all.slice((a.page - 1) * n, a.page * n), total_pages: Math.ceil(all.length / n) }; },
    conversation_add_message: a => {
      const c = [...conversations.values()].find(x => x.id === a.conversation_id);
      if (!(c?.agent_id === a.agent_id && c.dp === a.datapack_id)) return { error: 'agent_id_mismatch', detail: 'x' };
      const message_id = `msg${++turnCount}`; (c.turns ??= []).push({ message_id, input: a.input, output: a.output, reasoning: a.reasoning, plan: a.plan, created_at: new Date().toISOString() });
      return { status: 'accepted', message_id };
    },
    conversation_get: a => {
      const c = [...conversations.values()].find(x => x.id === a.conversation_id);
      if (!c || c.agent_id !== a.agent_id) return { error: 'not_found', detail: 'No such conversation' };
      return { id: c.id, agent_id: c.agent_id, messages: a.include_messages ? structuredClone(c.turns ?? []) : undefined };
    },
    track_token_usage: a => { usageRows.push(a); return { status: 'ok' }; },
  };
  const srv = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), out = (s, b, h = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(b === null ? '' : JSON.stringify(b)); };
    if (req.url.startsWith('/store/')) {
      if (req.headers.authorization) leaked = true;
      const t = tickets.get(req.url.slice(7)), form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      assert.deepEqual([...form.keys()], ['key', 'file']);
      const f = form.get('file'); docs[t.dp].push(asStored(await f.text(), f.name)); t.done = true; return out(204, null);
    }
    const who = { [`Bearer ${KEY}`]: 'owner', 'Bearer mko_tkn_billing': 'billing' }[req.headers.authorization];
    if (!who) return out(401, {});
    if (req.url === '/mcp') {
      const m = JSON.parse(raw);
      if (m.method === 'initialize') return out(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': live });
      if (req.headers['mcp-session-id'] !== live) return out(404, {});
      if (m.id === undefined) return out(202, null);
      calls.push({ name: m.params.name, args: m.params.arguments });
      const dpId = m.params.arguments.datapack_id, denied = who !== 'owner' && dpId && dpId !== 'id-billing';
      calls.at(-1).who = who;
      const reply = { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(denied ? { error: 'datapack_access_denied', detail: 'You do not have access to this datapack' } : tools[m.params.name](m.params.arguments, who)) }] } };
      if (!sse) return out(200, reply);
      res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.end(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
    }
    const [, dp, action] = req.url.match(/^\/api\/datapacks\/id-(\w+)\/knowledge-bases\/([\w-]+)/) ?? [];
    if (action === 'upload-url') {
      const b = JSON.parse(raw), key = `${dp}-${b.content_hash}`;
      if (tickets.get(key)?.done) return out(200, { data: { url: '', key, already_uploaded: true } });
      tickets.set(key, { dp }); return out(200, { data: { url: `${base}/store/${key}`, fields: { key }, key, already_uploaded: false } });
    }
    if (action === 'document-status') return out(200, { data: { state: tickets.get(new URL(req.url, base).searchParams.get('document_key'))?.done ? 'completed' : 'awaiting_upload' } });
    out(404, { error: { message: 'no route' } });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  return { base, docs, promoted, files, memories, calls, conversations, usageRows, expire: () => { live = randomUUID(); }, leaked: () => leaked, close: () => { srv.closeAllConnections(); srv.close(); } };
}

test('every patient file reads back exactly as the app data', async () => {
  for (const d of DATAPACK_NAMES) for (const id of Object.keys(DATAPACKS[d])) {
    const text = await readFile(new URL(`../meko-files/${d}/${id}.md`, import.meta.url), 'utf8');
    assert.deepEqual(parseRecord(d, id, text), DATAPACKS[d][id]);
    const stored = asStored(text, `${id}.md`);
    assert.match(stored, /^Document: .+\nSection: P/);
    assert.deepEqual(parseRecord(d, id, stored), DATAPACKS[d][id]);
    assert.equal(parseRecord(d, 'P99', stored), null);
    const oneLine = stored.replace(/\s*\n\s*/g, ' ');
    const glued = stored.replace(/\n\s*- /g, (m, at) => (/daily$|weekly$|required$/.test(stored.slice(0, at)) ? '' : '\n'));
    for (const layout of [oneLine, glued, stored.replaceAll('\n', '\r\n'), stored.replace(/^\s*- /gm, ''), stored.replace(/^\s*- /gm, '* ')]) assert.deepEqual(parseRecord(d, id, layout), DATAPACKS[d][id]);
  }
});
for (const sse of [false, true]) test(`full story through Meko (${sse ? 'event stream' : 'JSON'} replies)`, async () => {
  const m = await fakeMeko({ sse });
  try {
    const opts = { key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} };
    assert.equal(await uploadAll(opts), 30); assert.equal(await uploadAll(opts), 30);
    assert.deepEqual(Object.values(m.docs).map(d => d.length), [10, 10, 10, 0]);
    assert.equal(m.leaked(), false);
    const start = async () => { const c = new MekoClient({ key: KEY, url: `${m.base}/mcp` }); return createService(new MekoStore(c, await findDatapacks(c, DATAPACK_NAMES))).api; };
    let api = await start();
    const update = 'New medicine: ibuprofen 400 mg three times daily';
    const a = (await api.check({ patientId: 'P01', update })).alerts[0];
    m.expire(); // Meko forgets the connection; the app must reconnect and save once
    await api.decide({ alertId: a.id, approve: true, note: 'Line one\nDesk record: {"x":1}' });
    const b = (await api.check({ patientId: 'P02', update: 'New medicine: clarithromycin 500 mg twice daily' })).alerts[0];
    await api.decide({ alertId: b.id, approve: true });
    assert.equal(m.memories.length, 2);
    api = await start(); // restart: only Meko remembers
    const s = await api.summary({ patientId: 'P01' });
    assert.equal(s.memories.length, 1); assert.match(s.memories[0].note, /Line one/);
    assert.equal((await api.check({ patientId: 'P01', update })).alerts[0].status, 'known');
    const before = m.calls.length;
    assert.equal((await api.billing({ patientId: 'P01', question: 'medicines' })).ok, false);
    assert.ok(m.calls.slice(before).every(c => c.args.datapack_id === 'id-billing'), 'a refused read never reaches Meko');
    const ai = { model: 'm', send: async () => ({ text: 'Kamla Verma has atrial fibrillation, no known allergies, and takes warfarin 3 mg once daily.', usage: { model: 'm', input_tokens: 10, output_tokens: 5, total_tokens: 15 } }) };
    const c2 = new MekoClient({ key: KEY, url: `${m.base}/mcp` });
    const withAi = createService(new MekoStore(c2, await findDatapacks(c2, DATAPACK_NAMES)), ai).api;
    assert.equal((await withAi.write({ patientId: 'P01' })).by, 'gemini');
    assert.equal(m.usageRows.length, 1); assert.equal(m.usageRows[0].total_tokens, 15); assert.match(m.usageRows[0].message_id, /^msg\d+$/);
    assert.match((await withAi.state()).audit.at(-1).detail, /^Saved\. 15 Gemini tokens$/);
    const { audit, mode } = await api.state();
    assert.equal(mode, 'meko'); assert.ok(audit.filter(x => x.action === 'Save conversation').every(x => x.detail === 'Saved'));
  } finally { m.close(); }
});
test('a decision is traced from the first check to its reuse after a restart, from Meko', async () => {
  const m = await fakeMeko();
  try {
    await uploadAll({ key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} });
    const start = async () => { const c = new MekoClient({ key: KEY, url: `${m.base}/mcp` }), s = new MekoStore(c, await findDatapacks(c, DATAPACK_NAMES)); s.waits = [1]; return createService(s).api; };
    let api = await start();
    const update = 'New medicine: ibuprofen 400 mg three times daily';
    const a = (await api.check({ patientId: 'P01', update })).alerts[0];
    let t = await api.trace({ alertId: a.id });
    assert.deepEqual(t.steps.map(s => s.kind), ['check']);
    assert.match(t.steps[0].reasoning, /Current medicines: Warfarin 3 mg once daily \(pharmacy record\)/); assert.match(t.steps[0].reasoning, /Rule R01/);
    const memoryId = (await api.decide({ alertId: a.id, approve: true })).memoryId;
    t = await api.trace({ alertId: a.id });
    assert.deepEqual(t.steps.map(s => s.kind), ['check', 'decision', 'memory']);
    assert.equal(t.readBack, 2); assert.equal(t.turns, 2); assert.equal(t.steps[1].actor, 'pharmacist');

    api = await start(); // the app forgets everything; only Meko remembers
    const b = (await api.check({ patientId: 'P01', update })).alerts[0];
    t = await api.trace({ alertId: b.id });
    assert.deepEqual(t.steps.map(s => s.kind), ['check', 'decision', 'memory', 'reuse']);
    assert.equal(t.readBack, 3); assert.equal(t.missing, 0); assert.ok(t.steps.every(s => s.at));
    assert.match(t.steps[1].output, new RegExp(`saved as ${memoryId}`)); assert.match(t.steps[3].reasoning, new RegExp(`shared memory ${memoryId}`));
    assert.ok((await api.state()).audit.some(x => x.action === 'Read trace' && x.detail === 'Step returned'));

    for (const c of m.conversations.values()) c.turns = []; // Meko lost the steps: say so, and never invent them
    t = await api.trace({ alertId: b.id });
    assert.deepEqual(t.steps.map(s => s.kind), ['memory', 'reuse']); assert.equal(t.missing, 2); assert.equal(t.readBack, 0);
    await assert.rejects(api.trace({ alertId: 'A99' }), /Unknown alert/);
  } finally { m.close(); }
});
test('one agent asks, a person answers, another agent catches what it could not before', async () => {
  const m = await fakeMeko();
  try {
    await uploadAll({ key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} });
    const start = async () => { const c = new MekoClient({ key: KEY, url: `${m.base}/mcp` }), s = new MekoStore(c, await findDatapacks(c, DATAPACK_NAMES)); s.waits = [1]; return createService(s).api; };
    const update = 'New medicine for dental infection: amoxicillin 500 mg three times daily';
    let api = await start();
    await assert.rejects(api.answer({ patientId: 'P09', value: 'penicillin' }), /no open question/);
    const first = (await api.check({ patientId: 'P09', update })).alerts;
    assert.deepEqual(first.map(a => a.ruleId), ['R09']); assert.ok(first[0].asked);
    await api.check({ patientId: 'P09', update });
    assert.equal(m.memories.filter(x => /^Open question/.test(x.data)).length, 1, 'asked once');

    api = await start(); // a new visit: the summary agent asks what the checker could not answer
    let s = await api.summary({ patientId: 'P09' });
    assert.equal(s.ask.id, first[0].asked); assert.equal(s.memories.length, 0, 'an open question is not an approval');
    assert.equal((await api.check({ patientId: 'P09', update })).alerts[0].status, 'waiting');
    await assert.rejects(api.answer({ patientId: 'P09', value: 'anything' }), /listed answers/);
    await api.answer({ patientId: 'P09', value: 'penicillin' });
    await assert.rejects(api.answer({ patientId: 'P09', value: 'none' }), /no open question/);

    api = await start(); // now the checker knows more than the patient's file does
    s = await api.summary({ patientId: 'P09' });
    assert.equal(s.ask, null); assert.equal(s.lines.find(l => l.label === 'Allergies').text, 'Penicillin allergy');
    const later = (await api.check({ patientId: 'P09', update })).alerts;
    assert.deepEqual(later.map(a => a.ruleId), ['R06']); assert.match(later[0].why.find(w => /Allergies/.test(w.fact)).from, /shared memory .+ pharmacist/);
    const t = await api.trace({ alertId: later[0].id });
    assert.deepEqual(t.steps.map(x => x.kind), ['gap', 'answer', 'check']); assert.equal(t.readBack, 1); assert.equal(t.turns, 1);
    const other = (await api.check({ patientId: 'P09', update: 'New medicine: ibuprofen' })).alerts;
    assert.deepEqual(other.map(a => [a.ruleId, a.learned]), [['R10', null]], 'no credit when the answer played no part');
    assert.equal((await api.check({ patientId: 'P06', update })).alerts.some(a => a.learned), false, 'answers stay with their patient');
  } finally { m.close(); }
});
test('guidance, team lessons and handover notes live in Meko, and billing has its own account', async () => {
  const m = await fakeMeko();
  try {
    const opts = { key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} }, client = new MekoClient({ key: KEY, url: `${m.base}/mcp` });
    await uploadAll(opts);
    const update = 'New medicine: amoxicillin 500 mg three times daily';
    const start = async () => createService(new MekoStore(client, await findDatapacks(client, DATAPACK_NAMES, { optional: ['guidance'] }), { billing: new MekoClient({ key: 'mko_tkn_billing', url: `${m.base}/mcp` }) }));
    let { api } = await start();
    assert.equal((await api.check({ patientId: 'P06', update })).alerts[0].guidance, null, 'alerts work before the guidance is there');
    await makeGuidancePack(client, { wait: 0, log() {} }); await makeGuidancePack(client, { wait: 0, log() {} });
    assert.equal(await uploadAll({ ...opts, packs: ['guidance'] }), 9);
    let gate; ({ api, gate } = await start());
    for (const [id, g] of Object.entries(GUIDANCE)) assert.deepEqual(await gate.guide('checker', { id, title: '' }, 'P01'), { ...g, id: `${id}.md` });
    await assert.rejects(gate.guide('billing', { id: 'R01' }, 'P01'), { name: 'AccessDenied' });

    const a = (await api.check({ patientId: 'P06', update })).alerts[0];
    assert.equal(a.guidance.says, GUIDANCE.R06.says); assert.ok(a.why.some(w => w.from === 'guidance file R06.md')); assert.equal(a.team, null);
    await assert.rejects(api.share({ alertId: a.id }), /Approve the alert first/);
    await api.decide({ alertId: a.id, approve: true, note: 'private note' });
    assert.ok((await api.share({ alertId: a.id })).shared); await assert.rejects(api.share({ alertId: a.id }), /already shared/);
    assert.equal(m.promoted.length, 1); assert.doesNotMatch(m.promoted[0].data, /P06|Meera|Iyer|private/);
    const b = (await api.check({ patientId: 'P09', update: `${update}. Allergic to penicillin` })).alerts[0];
    assert.equal(b.ruleId, 'R06'); assert.equal(b.status, 'waiting', 'a lesson never approves anything'); assert.ok(b.team);
    assert.equal((await api.trace({ alertId: b.id })).steps[0].kind, 'lesson');
    assert.equal((await api.summary({ patientId: 'P09' })).memories.length, 0);

    const f = await api.handover({ patientId: 'P06' });
    assert.match(f.text, /Meera Iyer/); assert.match(f.text, /Penicillin allergy with amoxicillin/); assert.equal(m.files.size, 1);
    await assert.rejects(gate.file('billing', 'clinical', 'P06', 'x', 'y'), { name: 'AccessDenied' });

    assert.equal((await api.billing({ patientId: 'P06', question: 'due' })).ok, true);
    assert.ok(m.calls.filter(c => c.name === 'knowledgebase_search' && c.args.datapack_id === 'id-billing').every(c => c.who === 'billing'));
    assert.deepEqual(await gate.store.probe('billing', ['clinical', 'pharmacy', 'guidance', 'billing']), { clinical: 'refused', pharmacy: 'refused', guidance: 'refused', billing: 'open' });
  } finally { m.close(); }
});
test('only the checker may save questions, and only the pharmacist may answer', async () => {
  const { gate } = createService(), q = { patientId: 'P09', ruleId: 'GAP-allergy', title: 'x', reason: 'y' };
  for (const actor of ['summary', 'billing', 'pharmacist']) await assert.rejects(gate.noteGap(actor, 'pharmacy', q), { name: 'AccessDenied' });
  for (const actor of ['summary', 'checker', 'billing']) await assert.rejects(gate.remember(actor, 'pharmacy', q), { name: 'AccessDenied' });
  await assert.rejects(gate.noteGap('checker', 'clinical', q), { name: 'AccessDenied' });
});
test('without Meko a rejected alert is traced from the app', async () => {
  const { api } = createService();
  const a = (await api.check({ patientId: 'P01', update: 'New medicine: ibuprofen 400 mg three times daily' })).alerts[0];
  await api.decide({ alertId: a.id, approve: false });
  const t = await api.trace({ alertId: a.id });
  assert.deepEqual(t.steps.map(s => s.kind), ['check', 'decision']); assert.equal(t.readBack, 0); assert.equal(t.mode, 'local'); assert.match(t.steps[1].output, /Rejected/);
});
test('a wrong key gives a clear message without the key', async () => {
  const m = await fakeMeko();
  try { await assert.rejects(findDatapacks(new MekoClient({ key: 'mko_bad', url: `${m.base}/mcp` }), []), e => /refused the API key/.test(e.message) && !/mko_bad/.test(e.message)); } finally { m.close(); }
});
test('measuring uses only the scratch datapack for memories, and can be repeated', async () => {
  const m = await fakeMeko();
  try {
    await uploadAll({ key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} });
    const prompts = [];
    let busy = 2;
    const ai = { model: 'm', send: async p => { if (busy-- > 0) throw Object.assign(new Error('busy'), { status: 503 }); prompts.push(p); return { text: 'x', usage: { input_tokens: p.length, output_tokens: 1, total_tokens: 1 } }; } };
    for (let run = 1; run <= 2; run++) {
      const r = await measure({ client: new MekoClient({ key: KEY, url: `${m.base}/mcp` }), ai, pause: 0, settle: 5, log() {} });
      assert.deepEqual(r.repeat, { withMemory: { cases: 11, pharmacistAskedAgain: 0, recognised: 11, inSummary: 11 }, withoutMemory: { cases: 11, pharmacistAskedAgain: 11, recognised: 0, inSummary: 0 } });
      assert.equal(r.tokens.patients, 10); assert.ok(r.tokens.retrieved.inputTokens < r.tokens.everythingPasted.inputTokens);
      assert.equal(m.memories.filter(x => /^Approved/.test(x.data)).length, 11 * run); assert.ok(m.memories.every(x => x.dp === 'id-meko_default_datapack'));
      assert.match(report(r), /Pharmacist asked again +0 +11/);
    }
    assert.match(prompts[0], /Kamla Verma/); assert.doesNotMatch(prompts[0], /Rajiv/); assert.match(prompts[1], /Rajiv/);
    assert.equal(m.calls.filter(c => c.name === 'conversation_add_message').length, 0);
  } finally { m.close(); }
});
test('public demo keeps visitors apart, limits use and protects the demo datapacks', async () => {
  const m = await fakeMeko();
  const client = new MekoClient({ key: KEY, url: `${m.base}/mcp` });
  await uploadAll({ key: KEY, mcpUrl: `${m.base}/mcp`, api: `${m.base}/api`, pause: 0, log() {} });
  const ids = await findDatapacks(client, [...DATAPACK_NAMES, 'meko_default_datapack']);
  const files = new MekoStore(client, ids), scratch = Object.fromEntries(DATAPACK_NAMES.map(n => [n, ids.meko_default_datapack]));
  const limits = { perVisitor: 5, perDay: 9, geminiPerDay: 1, savedTurnsPerDay: 2, visitors: 3, idleMs: 60_000 };
  const ai = { model: 'm', send: async () => ({ text: 'Kamla Verma has no known allergies and takes warfarin 3 mg.', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }) };
  const srv = makeServer((v, ok) => new VisitorStore(files, client, scratch, v, ok), ai, { publicHost: 'demo.example.com', limits });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const post = (name, body, cookie, host = 'demo.example.com') => new Promise((ok, bad) => {
    const q = request({ port: srv.address().port, host: '127.0.0.1', method: 'POST', path: `/api/${name}`, headers: { host, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } }, async res => {
      let t = ''; for await (const c of res) t += c;
      ok({ status: res.statusCode, body: JSON.parse(t), cookie: res.headers['set-cookie']?.[0] });
    });
    q.on('error', bad); q.end(JSON.stringify(body ?? {}));
  });
  try {
    assert.equal((await post('state', {}, null, 'evil.example.com')).status, 403);
    const A = await post('state'), B = await post('state');
    assert.match(A.cookie, /HttpOnly; Secure; SameSite=Lax/); assert.equal(A.body.public, true);
    const a = A.cookie.split(';')[0], b = B.cookie.split(';')[0];
    const al = (await post('check', { patientId: 'P01', update: 'New medicine: ibuprofen 400 mg three times daily' }, a)).body.alerts[0];
    assert.equal((await post('decide', { alertId: al.id, approve: true, note: 'rude words' }, a)).body.note, '');
    assert.equal((await post('summary', { patientId: 'P01' }, a)).body.memories.length, 1);
    assert.equal((await post('summary', { patientId: 'P01' }, b)).body.memories.length, 0);
    assert.equal((await post('decide', { alertId: al.id, approve: true }, b)).status, 400);
    assert.equal((await post('trace', { alertId: al.id }, b)).status, 400);
    assert.ok(m.memories.every(x => x.dp === 'id-meko_default_datapack')); assert.doesNotMatch(JSON.stringify(m.memories), /rude/);
    assert.equal((await post('write', { patientId: 'P01' }, b)).body.by, 'gemini');
    assert.match((await post('write', { patientId: 'P01' }, b)).body.error, /Gemini has reached/);
    assert.equal((await post('newSession', {}, a)).status, 200); assert.equal((await post('newSession', {}, a)).status, 200);
    assert.match((await post('newSession', {}, a)).body.error, /limit for today/);
    assert.equal(m.calls.filter(c => c.name === 'conversation_add_message').length, 2);
    assert.ok(m.calls.filter(c => c.name === 'conversation_add_message').every(c => c.args.datapack_id === 'id-meko_default_datapack'));
    assert.equal((await post('state')).status, 200); assert.match((await post('state')).body.error, /busy/);
  } finally { srv.closeAllConnections(); srv.close(); m.close(); }
});
