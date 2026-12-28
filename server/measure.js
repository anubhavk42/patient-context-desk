// npm run measure: compares the app with and without shared memory, using your Meko and Gemini accounts.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CASES } from '../app/core/cases.js';
import { DATAPACKS } from '../app/core/data.js';
import { DATAPACK_NAMES } from '../app/core/gateway.js';
import { createService } from '../app/core/service.js';
import { clean, findMismatch, summaryFacts, summaryPrompt } from '../app/core/writer.js';
import { loadKey } from './env.js';
import { Gemini } from './gemini.js';
import { MekoClient, MekoStore, findDatapacks } from './meko.js';

const SCRATCH = 'meko_default_datapack'; // test memories go here, not into the demo datapacks
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function measure({ client, ai, pause = 5000, settle = 5000, log = console.log }) {
  const found = await findDatapacks(client, [...DATAPACK_NAMES, SCRATCH]);
  const started = Date.now(), files = new MekoStore(client, found);
  const session = remembers => {
    const memory = new MekoStore(client, Object.fromEntries(DATAPACK_NAMES.map(n => [n, found[SCRATCH]])));
    return {
      getRecord: (...a) => files.getRecord(...a),
      addMemory: (...a) => memory.addMemory(...a),
      searchMemory: async (...a) => (remembers ? (await memory.searchMemory(...a)).filter(m => m.savedAt >= started) : []),
      listMemories: async () => [],
    };
  };
  const planted = CASES.filter(c => c.rule), titles = new Map();

  log('1 of 3. First session: a script approves the planted alerts...');
  const first = createService(session(true)).api;
  for (const c of planted) {
    const alert = (await first.check({ patientId: c.patient, update: c.update })).alerts[0];
    if (alert?.status !== 'waiting') throw new Error(`Expected a new alert for ${c.id}`);
    titles.set(c.id, alert.title);
    await first.decide({ alertId: alert.id, approve: true, note: '' });
  }
  await sleep(settle);

  const repeat = {};
  for (const [name, remembers] of [['withMemory', true], ['withoutMemory', false]]) {
    log(`2 of 3. New session ${remembers ? 'with' : 'without'} shared memory...`);
    const { api } = createService(session(remembers));
    const r = { cases: planted.length, pharmacistAskedAgain: 0, recognised: 0, inSummary: 0 };
    for (const c of planted) {
      const alert = (await api.check({ patientId: c.patient, update: c.update })).alerts[0];
      if (alert?.status === 'waiting') r.pharmacistAskedAgain++;
      if (alert?.status === 'known') r.recognised++;
      if ((await api.summary({ patientId: c.patient })).memories.some(m => m.title === titles.get(c.id))) r.inSummary++;
    }
    repeat[name] = r;
  }

  let tokens = null;
  if (ai) {
    log('3 of 3. Asking Gemini for 20 summaries. This takes about 2 minutes...');
    const store = session(true), ctx = { actor: 'summary', session: 1 }, all = [];
    for (const id of Object.keys(DATAPACKS.clinical)) {
      const c = await store.getRecord('clinical', id, ctx), p = await store.getRecord('pharmacy', id, ctx);
      all.push({ id, ...summaryFacts(c, p, await store.searchMemory('pharmacy', id, ctx)) });
    }
    const folder = new URL('../meko-files/', import.meta.url), pasted = [];
    for (const d of ['clinical', 'pharmacy']) for (const { id } of all) pasted.push(await readFile(new URL(`${d}/${id}.md`, folder), 'utf8'));
    const everything = `${pasted.join('\n')}\nAPPROVED ALERTS\n${planted.map(c => `${c.patient}: ${titles.get(c.id)}`).join('\n')}`;
    const ask = async prompt => {
      for (let tries = 0; ; tries++) {
        await sleep(pause);
        try { return await ai.send(prompt); } catch (e) { if (![429, 500, 503].includes(e.status) || tries === 4) throw e; log('Gemini is busy. Waiting a minute, then trying again...'); await sleep(pause * 12); }
      }
    };
    const sum = { patients: 0, model: ai.model, retrieved: { inputTokens: 0, passedCheck: 0 }, everythingPasted: { inputTokens: 0, passedCheck: 0 }, rejected: [] };
    try {
      for (const x of all) {
        const a = await ask(summaryPrompt(x.facts)), b = await ask(summaryPrompt(everything, `The patient is ${x.id}. `));
        for (const [name, r] of [['retrieved', a], ['everythingPasted', b]]) {
          const why = findMismatch(clean(r.text), `${x.id}\n${x.facts}`, x.mustMention);
          sum[name].inputTokens += r.usage.input_tokens;
          if (why) sum.rejected.push(`${x.id} ${name}: ${why}`); else sum[name].passedCheck++;
        }
        sum.patients++;
      }
    } catch (e) { sum.stopped = e.message; }
    tokens = sum;
  }
  return { date: new Date().toISOString(), repeat, tokens };
}

export function report({ repeat: { withMemory: w, withoutMemory: o }, tokens: t }) {
  const row = (label, a, b) => `${label.padEnd(44)}${String(a).padStart(14)}${String(b).padStart(16)}`;
  const lines = ['', row(`Second session, same ${w.cases} changes`, 'With memory', 'Without memory'),
    row('Pharmacist asked again', w.pharmacistAskedAgain, o.pharmacistAskedAgain),
    row('Alert recognised as already approved', w.recognised, o.recognised),
    row('Approved alert shown by the summary agent', w.inSummary, o.inSummary)];
  if (t?.patients) {
    const avg = x => Math.round(x.inputTokens / t.patients);
    lines.push('', row(`Gemini summaries, ${t.patients} patients`, 'Retrieved only', 'All files'),
      row('Average input tokens', avg(t.retrieved), avg(t.everythingPasted)),
      row('Drafts that passed the record check', `${t.retrieved.passedCheck}/${t.patients}`, `${t.everythingPasted.passedCheck}/${t.patients}`), ...t.rejected.map(r => `  Rejected: ${r}`));
  }
  if (t?.stopped) lines.push(`Gemini stopped early: ${t.stopped}`);
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const key = loadKey();
    if (!key) throw new Error('Run this first: npm run setup');
    const { GEMINI_API_KEY, GEMINI_MODEL } = process.env;
    const ai = GEMINI_API_KEY && GEMINI_MODEL ? new Gemini({ key: GEMINI_API_KEY, model: GEMINI_MODEL }) : null;
    const result = await measure({ client: new MekoClient({ key }), ai });
    await writeFile(new URL('../results.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
    console.log(report(result) + '\n\nSaved in results.json');
  } catch (e) { console.error(`Measuring did not finish. ${e.message}`); process.exitCode = 1; }
}
