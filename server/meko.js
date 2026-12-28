// The only file that talks to Meko. It runs on the server, so the API key never reaches the browser.
import { randomUUID } from 'node:crypto';
import { DATAPACKS } from '../app/core/data.js';

const AGENT = 'patient-context-desk/0.2';
const WAIT = 30_000;

export class MekoError extends Error {}

// A small MCP client: JSON-RPC over HTTP.
export class MekoClient {
  constructor({ key, url = 'https://mcp.mekodata.ai/mcp' }) {
    if (!key) throw new MekoError('No Meko API key. Run: npm run setup');
    this.key = key; this.url = url; this.id = 0; this.sessionId = null; this.version = null; this.ready = null;
  }
  async post(message) {
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(WAIT),
        headers: {
          authorization: `Bearer ${this.key}`, 'user-agent': AGENT, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
          ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}), ...(this.version ? { 'mcp-protocol-version': this.version } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      });
    } catch (e) { throw new MekoError(e.name === 'TimeoutError' ? 'Meko took too long to answer' : 'Could not reach Meko'); }
    if (res.status === 401 || res.status === 403) throw new MekoError('Meko refused the API key. Run: npm run setup');
    if (res.status === 429) throw new MekoError('Meko says too many requests. Wait a minute and try again');
    const text = await res.text();
    if (!res.ok) throw Object.assign(new MekoError(`Meko answered with error ${res.status}`), { status: res.status });
    this.sessionId = res.headers.get('mcp-session-id') ?? this.sessionId;
    if (message.id === undefined) return null;
    const bodies = /event-stream/.test(res.headers.get('content-type') ?? '')
      ? text.split(/\r?\n\r?\n/).map(ev => ev.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n')).filter(Boolean)
      : [text];
    for (const b of bodies) {
      let reply;
      try { reply = JSON.parse(b); } catch { continue; }
      if (reply.id !== message.id) continue;
      if (reply.error) throw new MekoError(`Meko: ${reply.error.message}`);
      return reply.result;
    }
    throw new MekoError('Meko sent a reply this app could not read');
  }
  connect() {
    this.ready ??= (async () => {
      this.sessionId = null; this.version = null;
      const r = await this.post({ id: ++this.id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'patient-context-desk', version: '0.2.0' } } });
      this.version = r.protocolVersion;
      await this.post({ method: 'notifications/initialized' });
    })().catch(e => { this.ready = null; throw e; });
    return this.ready;
  }
  async call(name, args, retry = true) {
    await this.connect();
    let result;
    try { result = await this.post({ id: ++this.id, method: 'tools/call', params: { name, arguments: args } }); }
    catch (e) {
      // 404 means the connection expired before the call ran, so sending it again is safe.
      if (retry && e.status === 404) { this.ready = null; return this.call(name, args, false); }
      throw e;
    }
    const text = result?.content?.find(c => c.type === 'text')?.text ?? '';
    let value;
    try { value = JSON.parse(text); } catch { throw new MekoError(`Meko ${name}: ${text.slice(0, 200) || 'empty reply'}`); }
    if (result.isError || (value && !Array.isArray(value) && value.error)) throw new MekoError(`Meko ${name}: ${value.detail ?? value.error ?? 'failed'}`);
    return value;
  }
}

// optional: names that may be missing. shared: also accept datapacks another account shared with this one.
export async function findDatapacks(client, names, { optional = [], shared = false } = {}) {
  const conversation = await client.call('conversation_create', { agent_id: 'desk_setup', session_id: 'patient-context-desk-setup', title: 'Patient Context Desk setup' });
  const all = await client.call('datapack_list', { conversation_id: conversation.id });
  const ids = {};
  for (const name of [...names, ...optional]) {
    const match = all.filter(d => d.datapack_name === name && (shared || d.grant === 'owner'));
    if (!match.length && optional.includes(name)) continue;
    if (match.length !== 1) throw new MekoError(match.length ? `More than one datapack is named ${name}` : `No datapack named ${name} in this Meko account`);
    ids[name] = match[0].datapack_id;
  }
  return ids;
}

// Reads a patient file by its labels, so it works however Meko lays out the lines.
const LABELS = {
  clinical: ['Age and sex', 'Condition', 'Allergies', 'Latest result', 'Last visit'],
  pharmacy: ['Allergies', 'Current medicines'],
  billing: ['Consultation', 'Pharmacy items', 'Laboratory services', 'Total', 'Status'],
};
export function parseRecord(datapack, patientId, text) {
  const heading = text.match(new RegExp(`\\b${patientId}\\s+(?:Section:\\s*${patientId}\\s+)?([A-Z][^\\n]*?)\\s*(?:\\n|SYNTHETIC DATA|$)`));
  if (heading === null) return null;
  const fail = what => { throw new MekoError(`Could not read ${what} in the ${datapack} file for ${patientId}. Meko sent: ${JSON.stringify(text.slice(0, 500))}`); };
  const labels = LABELS[datapack];
  const found = [...text.matchAll(new RegExp(`(${labels.join('|')})\\W{0,3}:`, 'g'))];
  const field = label => {
    const i = found.findIndex(m => m[1] === label);
    if (i < 0) fail(`"${label}"`);
    const value = text.slice(found[i].index + found[i][0].length, found[i + 1]?.index).replace(/^[\s*•-]+|[\s*•-]+$/g, '');
    return value || fail(`"${label}"`);
  };
  const allergy = () => (/^\\?\[blank/i.test(field('Allergies')) ? null : field('Allergies'));
  const name = heading[1].trim();
  if (datapack === 'clinical') {
    const [age, sex] = field('Age and sex').split(',').map(s => s.trim());
    return { name, age: Number(age), sex, condition: field('Condition'), allergy: allergy(), lab: field('Latest result'), lastVisit: field('Last visit') };
  }
  if (datapack === 'pharmacy') {
    // Meko can join list lines with nothing between them, as in "once weeklyFolic acid".
    const list = field('Current medicines').split(/\n|\s[*•-]\s|(?<=[a-z])(?=[A-Z])/).map(l => l.replace(/^[\s*•-]+/, '').trim()).filter(Boolean);
    return { name, allergy: allergy(), medicines: /^none recorded$/i.test(list[0]) ? [] : list };
  }
  const [, invoice, date] = text.match(/Invoice (INV-\d+), (\d+ \w+ \d{4})/) ?? fail('the invoice');
  const rupees = label => Number(field(label).match(/\d+/)?.[0] ?? fail(`"${label}"`));
  const items = labels.slice(0, 3).map(label => [label, rupees(label)]);
  return { name, invoice, date, items, total: rupees('Total'), status: field('Status') };
}

export function parseGuidance(ruleId, text) {
  if (!new RegExp(`\\b${ruleId}\\b`).test(text)) return null;
  const part = (from, to) => text.match(new RegExp(`${from}\\W{0,3}:\\s*([\\s\\S]*?)\\s*(?:[-*•]\\s*)?(?:${to}\\W{0,3}:|$)`))?.[1].replace(/\s+/g, ' ').replace(/[\s*•-]+$/, '').trim();
  const says = part('Guidance', 'What to check'), check = part('What to check', 'Source');
  return says && check ? { says, check } : null;
}

const MARK = '\nDesk record: ';
const saysWhat = m => (m.kind === 'gap' ? `Open question for patient ${m.patientId}: ${m.title}. ${m.reason} Found by the medicine checker.`
  : m.kind === 'lesson' ? `Team lesson for any patient: ${m.title}. ${m.reason} A pharmacist approved this alert and shared it on ${m.approvedOn}.`
  : m.kind === 'answer' ? `Answer for patient ${m.patientId}: ${m.title}. Recorded by the pharmacist on ${m.approvedOn}.`
  : `Approved medicine alert for patient ${m.patientId}: ${m.title}. ${m.reason}${m.note ? ` Pharmacist's note: ${m.note}` : ''} Approved on ${m.approvedOn}.`);
export const packMemory = m => `${saysWhat(m)}${MARK}${JSON.stringify(m)}`;
export function unpackMemory(text) {
  const at = text?.lastIndexOf(MARK) ?? -1;
  if (at < 0) return null;
  try { const m = JSON.parse(text.slice(at + MARK.length)); return (m.patientId || m.kind === 'lesson') && m.ruleId ? m : null; } catch { return null; }
}

export class MekoStore {
  mode = 'meko';
  waits = [700, 1300, 2000, 3000];
  // clients: an agent can have its own Meko account, which Meko itself limits.
  constructor(client, ids, clients = {}) {
    this.client = client; this.clients = clients; this.guidance = new Map(); this.ids = ids; this.run = randomUUID().slice(0, 8);
    this.records = new Map(); this.conversations = new Map(); this.memories = [];
  }
  as(actor) { return this.clients[actor] ?? this.client; }
  conversation(datapack, { actor, session }) {
    const key = `desk-${this.run}-${session}-${actor}-${datapack}`;
    if (!this.conversations.has(key)) {
      const made = this.as(actor).call('conversation_create', { agent_id: `desk_${actor}`, datapack_id: this.ids[datapack], session_id: key, title: `Patient Context Desk: ${actor}, session ${session}` })
        .then(c => { if (!c.id) throw new MekoError('Meko did not start a conversation'); return c.id; });
      made.catch(() => this.conversations.delete(key));
      this.conversations.set(key, made);
    }
    return this.conversations.get(key);
  }
  async base(datapack, ctx) {
    return { conversation_id: await this.conversation(datapack, ctx), datapack_id: this.ids[datapack], agent_id: `desk_${ctx.actor}` };
  }
  // Patient files do not change during the demo, so each is fetched once to save free searches.
  async getRecord(datapack, patientId, ctx) {
    const key = `${datapack}/${patientId}`;
    if (!this.records.has(key)) {
      const base = await this.base(datapack, ctx), name = DATAPACKS.clinical[patientId]?.name ?? '';
      let record, seen = [];
      for (const query of [`${patientId} ${name}`, patientId]) {
        const { results } = await this.as(ctx.actor).call('knowledgebase_search', { query, limit: 20, ...base });
        seen = (results ?? []).map(r => r.chunk_text ?? '');
        record = seen.map(t => parseRecord(datapack, patientId, t)).find(Boolean);
        if (record) break;
      }
      if (!record) throw new MekoError(`Meko returned ${seen.length} ${datapack} passages, but none for ${patientId}.${seen[0] ? ` The first one starts: ${seen[0].slice(0, 160)}` : ''}`);
      this.records.set(key, record);
    }
    return structuredClone(this.records.get(key));
  }
  // Reads every saved alert, not only the closest matches, so none is missed.
  async searchMemory(datapack, patientId, ctx) {
    const base = await this.base(datapack, ctx), found = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const r = await this.client.call('memory_get_all', { ...base, page, page_size: 100 });
      pages = r.total_pages ?? 1;
      for (const m of r.memories ?? []) { const alert = unpackMemory(m.data); if (alert) found.push({ ...alert, id: m.id.slice(0, 8), datapack }); }
    }
    // Keep alerts saved moments ago, in case Meko does not list them yet.
    const same = (a, b) => a.savedAt === b.savedAt && a.patientId === b.patientId && a.ruleId === b.ruleId;
    this.memories = [...found, ...this.memories.filter(m => !found.some(f => same(f, m)))];
    return structuredClone(this.memories.filter(m => m.datapack === datapack && m.patientId === patientId));
  }
  async addMemory(datapack, memory, ctx) {
    const base = await this.base(datapack, ctx);
    const full = { ...memory, savedAt: Date.now(), conversationId: base.conversation_id };
    const r = await this.client.call('memory_add', { text: packMemory(full), ...base });
    const saved = { ...full, datapack, id: r.results?.[0]?.id?.slice(0, 8) ?? 'saved' };
    this.memories.push(saved);
    return structuredClone(saved);
  }
  async addTurn(datapack, { input, output, reasoning, plan, usage }, ctx) {
    const base = await this.base(datapack, ctx);
    const saved = await this.as(ctx.actor).call('conversation_add_message', { input, output, reasoning, plan, seed: randomUUID(), ...base });
    if (usage?.total_tokens) await this.as(ctx.actor).call('track_token_usage', { conversation_id: base.conversation_id, datapack_id: base.datapack_id, name: `desk_${ctx.actor}`, ...usage, ...(saved.message_id ? { message_id: saved.message_id } : {}) })
      .catch(e => { throw new MekoError(`the answer was saved, but not its token count (${e.message})`); });
    return { conversationId: base.conversation_id, messageId: saved.message_id ?? null };
  }
  // Reads a saved step back from Meko. A step saved moments ago can take a little while to appear.
  async getTurn(datapack, actor, { conversationId, messageId, says }, waits = this.waits) {
    for (let i = 0; ; i++) {
      const c = await this.as(actor).call('conversation_get', { conversation_id: conversationId, datapack_id: this.ids[datapack], agent_id: `desk_${actor}`, include_messages: true });
      const m = (c.messages ?? []).find(x => (messageId ? (x.message_id ?? x.id) === messageId : says && String(x.output ?? '').includes(says)));
      if (m) return { input: m.input ?? '', output: m.output ?? '', reasoning: m.reasoning ?? '', plan: Array.isArray(m.plan) ? m.plan : [m.plan].filter(Boolean), at: Date.parse(m.created_at) || null, id: String(m.message_id ?? m.id ?? '').slice(0, 8) };
      if (i >= waits.length) return null;
      await new Promise(r => setTimeout(r, waits[i]));
    }
  }
  // Guidance does not change during the demo, so each rule is searched once.
  async getGuidance({ id, title }, ctx) {
    if (!this.ids.guidance) return null;
    if (!this.guidance.has(id)) {
      const { results } = await this.as(ctx.actor).call('knowledgebase_search', { query: `${id} ${title}`, limit: 10, ...await this.base('guidance', ctx) });
      const hit = (results ?? []).map(r => ({ g: parseGuidance(id, r.chunk_text ?? ''), r })).find(x => x.g);
      if (!hit) return null;
      this.guidance.set(id, { ...hit.g, id: `${id}.md` });
    }
    return structuredClone(this.guidance.get(id));
  }
  // A lesson is saved, then moved to Meko's collective memory, which every agent of the datapack can use.
  async addLesson(datapack, lesson, ctx) {
    const base = await this.base(datapack, ctx), full = { ...lesson, savedAt: Date.now() };
    const r = await this.client.call('memory_add', { text: packMemory(full), ...base });
    const id = r.results?.[0]?.id;
    if (!id) throw new MekoError('Meko did not save the lesson');
    const p = await this.client.call('memory_promote', { memory_ids: [id], ...base });
    if (p.not_found_ids?.length) throw new MekoError('Meko saved the lesson but could not share it yet');
    return { ...full, id: id.slice(0, 8) };
  }
  async getLessons(datapack, ctx) {
    const base = await this.base(datapack, ctx), found = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const r = await this.client.call('memory_get_all', { ...base, promoted: true, page, page_size: 100 });
      pages = r.total_pages ?? 1;
      for (const m of r.promoted_memories ?? r.memories ?? []) { const l = unpackMemory(m.data ?? m.memory); if (l?.kind === 'lesson') found.push({ ...l, id: String(m.id).slice(0, 8) }); }
    }
    return found;
  }
  async saveFile(datapack, filename, text, ctx) {
    const base = await this.base(datapack, ctx);
    const put = await this.client.call('artifact_put', { filename, content_base64: Buffer.from(text).toString('base64'), content_type: 'text/markdown', ...base });
    if (!put.content_hash) throw new MekoError('Meko did not save the file');
    const got = await this.client.call('artifact_get', { content_hash: put.content_hash, ...base });
    if (!got.content_base64) throw new MekoError('Meko saved the file but did not send it back');
    return { id: put.content_hash.slice(0, 8), filename, text: Buffer.from(got.content_base64, 'base64').toString('utf8') };
  }
  // Asks Meko for datapacks this agent should not have, and reports who said no.
  async probe(actor, datapacks) {
    const client = this.clients[actor];
    if (!client) return null;
    const out = {};
    for (const d of datapacks) {
      try {
        const c = await client.call('conversation_create', { agent_id: `desk_${actor}`, datapack_id: this.ids[d], session_id: `desk-${this.run}-probe-${d}`, title: 'Access check' });
        const r = await client.call('knowledgebase_search', { query: 'patient', limit: 1, conversation_id: c.id, datapack_id: this.ids[d], agent_id: `desk_${actor}` });
        out[d] = Array.isArray(r.results) ? 'open' : 'unknown';
      } catch (e) { out[d] = /denied|access|not.?found|permission|forbidden/i.test(e.message) ? 'refused' : 'unknown'; }
    }
    return out;
  }
  async listMemories() { return structuredClone(this.memories); }
}
