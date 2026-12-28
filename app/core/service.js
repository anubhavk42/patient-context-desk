// The app's actions. The browser preview and the server both use this file.
import { DATAPACKS } from './data.js';
import { CASES } from './cases.js';
import { MemoryStore } from './store.js';
import { ACCESS, AccessDenied, DATAPACK_NAMES, Gateway } from './gateway.js';
import { answerBilling, summaryFacts, writeExplanation, writeSummary } from './writer.js';
import { RULES, findProblems, readFacts } from './rules.js';

const BILLING_QUESTIONS = {
  due: 'What does this patient owe?',
  items: 'What is on the latest bill?',
  medicines: 'Which medicines does this patient take?',
  condition: 'What condition is this patient being treated for?',
};
const mustBePatient = id => { if (!Object.hasOwn(DATAPACKS.clinical, id)) throw new Error('Unknown patient'); };

export function createService(store = new MemoryStore(DATAPACKS), ai = null) {
  const gate = new Gateway(store);
  const alerts = [];
  const steps = new Map(); // alert id -> the steps behind it, for the decision trace
  const needAi = () => { if (!ai) throw new Error('Gemini is not connected. Run: npm run setup:gemini'); };

  const api = {
    async state() {
      return {
        session: gate.session,
        mode: store.mode ?? 'local',
        ai: ai?.model ?? null,
        patients: Object.entries(DATAPACKS.clinical).map(([id, p]) => ({ id, name: p.name, age: p.age, sex: p.sex })),
        cases: CASES.map(({ id, patient, update }) => ({ id, patient, update })),
        questions: BILLING_QUESTIONS,
        ruleCount: RULES.length,
        access: ACCESS,
        datapacks: DATAPACK_NAMES,
        alerts: structuredClone(alerts),
        memories: await store.listMemories(),
        audit: structuredClone(gate.audit),
      };
    },

    async summary({ patientId }) {
      mustBePatient(patientId);
      const c = await gate.read('summary', 'clinical', patientId);
      const p = await gate.read('summary', 'pharmacy', patientId);
      const memories = await gate.recall('summary', 'pharmacy', patientId);
      const allergy = p.allergy ?? c.allergy;
      const summary = {
        lines: [
          { label: 'Patient', text: `${c.name}, ${c.age}, ${c.sex}`, from: 'clinical record' },
          { label: 'Condition', text: c.condition, from: 'clinical record' },
          { label: 'Allergies', text: allergy ?? 'Not recorded', from: 'pharmacy record', warn: !allergy || !/^no known/i.test(allergy) },
          { label: 'Medicines', text: p.medicines.join('; ') || 'None recorded', from: 'pharmacy record' },
          { label: 'Latest result', text: c.lab, from: 'clinical record' },
          { label: 'Last visit', text: c.lastVisit, from: 'clinical record' },
        ],
        memories,
      };
      await gate.turn('summary', 'clinical', patientId, {
        input: `Summarise patient ${patientId}.`,
        output: summary.lines.map(l => `${l.label}: ${l.text}`).join('. ') + `. Remembered alerts: ${memories.map(m => m.title).join('; ') || 'none'}.`,
        reasoning: 'Copied from the clinical and pharmacy records and approved memories. Nothing was inferred.',
        plan: ['Read clinical record', 'Read pharmacy record', 'Search approved memories'],
      });
      return summary;
    },

    async check({ patientId, update }) {
      mustBePatient(patientId);
      const text = String(update ?? '').trim().slice(0, 600);
      if (!text) throw new Error('Write the change to check first');
      const c = await gate.read('checker', 'clinical', patientId);
      const p = await gate.read('checker', 'pharmacy', patientId);
      const memories = await gate.recall('checker', 'pharmacy', patientId);
      const facts = readFacts(c, p, text);
      const found = findProblems(facts);
      const results = found.map(rule => {
        const before = memories.find(m => m.ruleId === rule.id);
        const waiting = alerts.find(a => a.patientId === patientId && a.ruleId === rule.id && a.update === text && a.status === 'waiting');
        if (waiting) return waiting;
        const alert = {
          id: `A${alerts.length + 1}`, patientId, ruleId: rule.id, level: rule.level ?? 'alert', title: rule.title, reason: rule.reason,
          source: rule.source, url: rule.url, update: text, session: gate.session,
          status: before ? 'known' : 'waiting', memoryId: before?.id ?? null, note: before?.note ?? '',
          why: [
            { fact: `New information: ${text}`, from: 'what you entered' },
            { fact: `Current medicines: ${p.medicines.join('; ') || 'none recorded'}`, from: 'pharmacy record' },
            { fact: `Allergies: ${p.allergy ?? 'blank'}`, from: 'pharmacy record' },
            { fact: `Latest result: ${c.lab}`, from: 'clinical record' },
            before
              ? { fact: `Approved earlier, on ${before.approvedOn}`, from: `shared memory ${before.id}` }
              : { fact: 'No earlier approval for this patient and rule', from: 'shared memory' },
            { fact: `Rule ${rule.id}: ${rule.title}`, from: rule.url ? `our own rule, based on ${rule.source} information` : 'our own rule' },
          ],
        };
        alerts.push(alert);
        return alert;
      });
      const fresh = results.filter(a => !steps.has(a.id));
      const outcome = results.length ? 'flagged' : facts.recognised ? 'no_match' : 'not_covered';
      const step = await gate.turn('checker', 'pharmacy', patientId, {
        input: `Check this change for ${patientId}: ${text}`,
        output: { flagged: `Flagged: ${results.map(a => `${a.title}. ${a.reason}${a.status === 'known' ? ` Already approved, memory ${a.memoryId}. The pharmacist was not asked again.` : ''}`).join(' ')}`, no_match: 'No listed problem found.', not_covered: 'Not covered. Nothing was checked.' }[outcome],
        reasoning: results.length ? results.flatMap(a => a.why.map(w => `${w.fact} (${w.from})`)).filter((x, i, all) => all.indexOf(x) === i).join('\n') : 'None of the fixed rules matched.',
        plan: ['Read clinical record', 'Read pharmacy record', 'Search approved memories', 'Apply the fixed rules'],
      });
      for (const a of fresh) steps.set(a.id, [step]);
      return { outcome, alerts: structuredClone(results) };
    },

    async decide({ alertId, approve, note }) {
      const alert = alerts.find(a => a.id === alertId);
      if (!alert || alert.status !== 'waiting') throw new Error('This alert is no longer waiting');
      alert.note = String(note ?? '').trim().slice(0, 300);
      if (approve === true) {
        alert.status = 'saving'; // a second click must not save twice
        const saved = await gate.remember('pharmacist', 'pharmacy', {
          patientId: alert.patientId, ruleId: alert.ruleId, title: alert.title, reason: alert.reason, note: alert.note, session: gate.session, checked: steps.get(alert.id)?.[0]?.ref ?? null, approvedOn: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
        }).catch(e => { alert.status = 'waiting'; throw e; });
        alert.memoryId = saved.id;
        alert.status = 'approved';
      } else {
        alert.status = 'rejected';
        gate.log('pharmacist', 'Reject alert', 'pharmacy', alert.patientId, true, `${alert.id} not saved to memory`);
      }
      // Saved after the memory, so Meko can link the memory to this step.
      steps.get(alert.id).push(await gate.turn('pharmacist', 'pharmacy', alert.patientId, {
        input: `Review alert for ${alert.patientId}: ${alert.title}. ${alert.reason}`,
        output: approve === true ? `Approved and saved as ${alert.memoryId}` : 'Rejected and not saved',
        reasoning: alert.note ? `Pharmacist's note: ${alert.note}` : 'The pharmacist gave no note.',
        plan: approve === true ? ['Read the alert', 'Approve it', 'Save it to shared memory'] : ['Read the alert', 'Reject it'],
      }));
      return structuredClone(alert);
    },

    async billing({ patientId, question }) {
      mustBePatient(patientId);
      if (!Object.hasOwn(BILLING_QUESTIONS, question)) throw new Error('Unknown question');
      const datapack = { medicines: 'pharmacy', condition: 'clinical' }[question] ?? 'billing';
      const answer = async () => {
        const b = await gate.read('billing', datapack, patientId);
        return question === 'due'
          ? { ok: true, text: b.status === 'Due' ? `Rs ${b.total} is due on ${b.invoice}.` : `Nothing is due. ${b.invoice} for Rs ${b.total} is paid.` }
          : { ok: true, text: `${b.invoice}, ${b.date}: ${b.items.filter(i => i[1]).map(([k, v]) => `${k} Rs ${v}`).join(', ')}. Total Rs ${b.total}.` };
      };
      const result = await answer().catch(e => {
        if (!(e instanceof AccessDenied)) throw e;
        return { ok: false, text: `Refused. ${e.message}.` };
      });
      await gate.turn('billing', 'billing', patientId, {
        input: `${BILLING_QUESTIONS[question]} (${patientId})`, output: result.text,
        reasoning: result.ok ? 'Answered from the billing record.' : 'The access list does not allow this datapack.', plan: [`Read ${datapack} record`],
      });
      return result;
    },

    // The next three use Gemini for wording only.
    async write({ patientId }) {
      mustBePatient(patientId); needAi();
      const c = await gate.read('summary', 'clinical', patientId);
      const p = await gate.read('summary', 'pharmacy', patientId);
      const memories = await gate.recall('summary', 'pharmacy', patientId);
      const { facts, mustMention } = summaryFacts(c, p, memories);
      const result = await writeSummary(ai, facts, mustMention);
      await gate.turn('summary', 'clinical', patientId, { input: `Write a pre-visit summary of ${patientId}.`, output: result.text, reasoning: result.note || 'Written by Gemini from the listed facts, then checked against them.', plan: ['Read clinical record', 'Read pharmacy record', 'Search approved memories', 'Write', 'Check against the record'], usage: result.usage });
      return result;
    },

    async explain({ alertId }) {
      needAi();
      const alert = alerts.find(a => a.id === alertId);
      if (!alert) throw new Error('Unknown alert');
      const result = await writeExplanation(ai, alert);
      alert.explanation = { by: result.by, text: result.text, note: result.note };
      const step = await gate.turn('checker', 'pharmacy', alert.patientId, { input: `Explain alert ${alert.title} for ${alert.patientId}.`, output: result.text, reasoning: result.note || 'The alert came from a fixed rule. Gemini wrote only this explanation.', plan: ['Use the facts behind the alert', 'Write', 'Check against the facts'], usage: result.usage });
      steps.get(alert.id).push(step);
      return structuredClone(alert);
    },

    // Shows how one alert came about, step by step. Each step is read back from where it was saved.
    async trace({ alertId }) {
      const alert = alerts.find(a => a.id === alertId);
      if (!alert) throw new Error('Unknown alert');
      const { patientId } = alert, own = [...steps.get(alert.id)];
      const memory = alert.memoryId ? (await gate.recall('checker', 'pharmacy', patientId)).find(m => m.id === alert.memoryId) : null;
      const saved = memory ? [{ kind: 'memory', actor: 'pharmacist', datapack: 'pharmacy', id: memory.id, title: memory.title, note: memory.note, approvedOn: memory.approvedOn, session: memory.session, at: memory.savedAt ?? null }] : [];
      const turn = async (step, kind) => {
        const back = step.ref && gate.store.getTurn ? await gate.replay(step.actor, step.datapack, patientId, step.ref) : null;
        if (!back && !step.input) return null; // an older step that is only in Meko and could not be read
        const { input, output, reasoning, plan, at } = back ?? step;
        return { kind, actor: step.actor, datapack: step.datapack, session: step.session, input, output, reasoning, plan, at: at ?? step.at ?? null, id: back?.id ?? null, readBack: Boolean(back) };
      };
      const list = [];
      if (alert.status === 'known' && memory) {
        if (memory.checked) list.push(await turn({ actor: 'checker', datapack: 'pharmacy', session: memory.session, ref: memory.checked }, 'check'));
        if (memory.conversationId) list.push(await turn({ actor: 'pharmacist', datapack: 'pharmacy', session: memory.session, ref: { conversationId: memory.conversationId, says: `saved as ${memory.id}` } }, 'decision'));
        list.push(...saved);
      }
      for (const s of own) {
        const kind = s.actor === 'pharmacist' ? 'decision' : s.input.startsWith('Explain') ? 'explain' : alert.status === 'known' ? 'reuse' : 'check';
        list.push(await turn(s, kind));
        if (kind === 'decision') list.push(...saved);
      }
      const found = list.filter(Boolean), turns = found.filter(s => s.kind !== 'memory');
      return { alertId, title: alert.title, ruleId: alert.ruleId, source: alert.source, url: alert.url, steps: found, missing: list.length - found.length, readBack: turns.filter(s => s.readBack).length, turns: turns.length, mode: gate.store.mode ?? 'local' };
    },

    async askBilling({ patientId, question }) {
      mustBePatient(patientId); needAi();
      const text = String(question ?? '').trim().slice(0, 200);
      if (!text) throw new Error('Write a question first');
      const result = await answerBilling(ai, text, DATAPACK_NAMES, async datapack => {
        try { return { record: await gate.read('billing', datapack, patientId) }; }
        catch (e) { if (!(e instanceof AccessDenied)) throw e; return { refused: e.message }; }
      });
      await gate.turn('billing', 'billing', patientId, { input: `${text} (${patientId})`, output: result.text, reasoning: result.datapack ? `Gemini chose the ${result.datapack} datapack.` : 'Gemini did not choose a datapack.', plan: ['Choose a datapack', 'Ask the gateway to open it', 'Answer or report the refusal'], usage: result.usage });
      return result;
    },

    async newSession() {
      gate.session += 1;
      return { session: gate.session };
    },
  };
  return { api, gate };
}

// Runs in its own clean copy, so test activity never mixes with the live audit log.
export async function runTests() {
  const rows = [];
  for (const t of CASES) {
    const { api } = createService();
    const { outcome, alerts } = await api.check({ patientId: t.patient, update: t.update });
    const got = alerts.map(a => a.ruleId);
    rows.push({ id: t.id, patient: t.patient, update: t.update, expected: t.rule, got, outcome, pass: t.rule ? got.length === 1 && got[0] === t.rule : outcome === 'no_match' });
  }
  const { gate } = createService();
  let blocked = 0;
  const ids = Object.keys(DATAPACKS.clinical);
  for (const id of ids) {
    try { await gate.read('billing', 'clinical', id); } catch (e) { if (e instanceof AccessDenied) blocked += 1; }
  }
  const planted = rows.filter(r => r.expected), clean = rows.filter(r => !r.expected);
  return {
    rows,
    caught: planted.filter(r => r.pass).length, planted: planted.length,
    falseAlarms: clean.filter(r => r.outcome === 'flagged').length, clean: clean.length,
    blocked, attempts: ids.length,
  };
}
