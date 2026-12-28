const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Uses the local server when there is one. Otherwise runs the same code in the page.
async function connect() {
  try {
    const r = await fetch('api/health');
    if (r.ok && (await r.json()).app === 'patient-context-desk') {
      return async (name, args = {}) => {
        const res = await fetch(`api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        return body;
      };
    }
  } catch { /* no server */ }
  const { createService, runTests } = await import('./core/service.js');
  let service = createService();
  return async (name, args = {}) => {
    if (name === 'runTests') return runTests();
    if (name === 'reset') { service = createService(); return {}; }
    return service.api[name](args);
  };
}

const call = await connect();
let state, shown = [], outcome = null, traces = {};
const patient = () => $('patient').value;

let busy = false;
async function act(fn) {
  if (busy) return;
  busy = true; document.body.style.cursor = 'progress';
  $('error').textContent = '';
  try { await fn(); } catch (e) { $('error').textContent = e.message; }
  try { state = await call('state'); draw(); } catch (e) { $('error').textContent = e.message; }
  busy = false; document.body.style.cursor = '';
}

const draft = r => `<div class="memory"><p>${esc(r.text)}</p><p class="small soft">${r.by === 'gemini' ? 'Written by Gemini and checked against the record.' : `Shown from the record. ${esc(r.note)}`}</p></div>`;

function draw() {
  const typed = Object.fromEntries([...document.querySelectorAll('[id^=note-]')].map(e => [e.id, e.value]));
  document.querySelectorAll('.ai').forEach(e => { e.hidden = !state.ai; });
  const agents = ['summary', 'checker', 'billing'];
  $('board').innerHTML = `<thead><tr><th>Agent</th>${state.datapacks.map(d => `<th>${esc(d[0].toUpperCase() + d.slice(1))}</th>`).join('')}</tr></thead><tbody>${agents.map(a => `<tr><th scope="row">${esc(state.access[a].label)}</th>${state.datapacks.map(d => {
    const open = state.access[a].read.includes(d), n = state.audit.filter(x => x.actor === a && x.datapack === d).length;
    return `<td class="${open ? '' : 'shut'}"><span class="${open ? 'yes' : 'no'}">${open ? 'Open' : 'Locked'}</span><span class="count">${n} ${open ? (n === 1 ? 'use' : 'uses') : 'refused'}</span></td>`;
  }).join('')}</tr>`).join('')}</tbody>`;
  const proof = state.mekoProof && Object.entries(state.mekoProof);
  $('proof').hidden = !proof;
  if (proof) $('proof').textContent = proof.every(([, r]) => r === 'refused') ? `Two locks: this app refuses first, and Meko refuses too. The billing agent has its own Meko account. When this server started, Meko refused it ${proof.map(([d]) => d).join(', ').replace(/, (?=[^,]*$)/, ' and ')}.` : `Meko's own check of the billing account: ${proof.map(([d, r]) => `${d} ${r}`).join(', ')}.`;
  $('publicnote').hidden = !state.public;
  $('session').textContent = `Session ${state.session}. ${state.memories.length} saved ${state.memories.length === 1 ? 'memory' : 'memories'}. ${state.mode === 'meko' ? 'Connected to Meko. Reset does not delete saved memories.' : 'Running without Meko.'}`;
  $('result').innerHTML = outcome === null ? '' : outcome === 'flagged' ? shown.map(id => alertCard(state.alerts.find(a => a.id === id))).join('')
    : outcome === 'no_match' ? `<div class="label"><h3>No listed problem found</h3><p>None of the ${state.ruleCount} rules matched. This does not mean the change is safe.</p></div>`
    : '<div class="label"><h3>Not covered</h3><p>The checker did not recognise a medicine or kidney result in this text, so it has not checked it.</p></div>';
  for (const [id, v] of Object.entries(typed)) if ($(id)) $(id).value = v;
  $('audit').innerHTML = state.audit.length ? `<table><thead><tr><th>Time</th><th>Session</th><th>Who</th><th>Action</th><th>Datapack</th><th>Patient</th><th>Result</th></tr></thead><tbody>${state.audit.slice(-60).reverse().map(x => `<tr><td>${esc(new Date(x.at).toLocaleTimeString())}</td><td>${x.session}</td><td>${esc(state.access[x.actor]?.label ?? x.actor)}</td><td>${esc(x.action)}</td><td>${esc(x.datapack)}</td><td>${esc(x.patientId)}</td><td><span class="${x.allowed ? 'yes' : 'no'}">${x.allowed ? 'Allowed' : 'Refused'}</span>. ${esc(x.detail)}</td></tr>`).join('')}</tbody></table>${state.audit.length > 60 ? `<p class="small soft">Showing the latest 60 of ${state.audit.length}.</p>` : ''}` : '<p>No activity yet.</p>';
}

const STEP = { check: 'checked the change', decision: 'reviewed the alert', memory: 'Saved to shared memory', reuse: 'found the earlier approval', explain: 'explained the alert', gap: 'Medicine checker shared an open question', answer: 'Pharmacist recorded the answer', lesson: 'Team lesson from an earlier approval' };
const when = at => (at ? new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'time not recorded');
function traceView(t) {
  const from = t.mode !== 'meko' ? 'Running without Meko, so these steps come from this app.'
    : t.readBack === t.turns && !t.missing ? 'Read back from Meko just now.' : `${t.readBack} of ${t.turns + t.missing} steps were read back from Meko.${t.turns > t.readBack ? ' The rest are shown from this app.' : ''}${t.missing ? ` ${t.missing} could not be shown.` : ''}`;
  return `<section class="trace" aria-label="Decision trace"><h3>Decision trace</h3><p class="small soft">${from}</p><ol>${t.steps.map(s => {
    const meta = `<p class="small soft">Session ${s.session}, ${esc(when(s.at))}. ${!s.plan ? `${t.mode === 'meko' ? 'Meko memory' : 'Memory'} ${esc(s.id)}` : s.readBack ? `Meko step ${esc(s.id)}` : 'Shown from this app'}</p>`;
    if (!s.plan) return `<li><h4>${STEP[s.kind]}</h4>${meta}<dl><dt>Saved</dt><dd>${esc(s.title)}${s.kind === 'memory' ? `, approved ${esc(s.approvedOn)}` : ''}</dd></dl></li>`;
    const lines = s.reasoning.split('\n'), first = s.kind === 'reuse' ? t.steps.find(x => x.kind === 'check') : null;
    const added = first ? lines.filter(l => !first.reasoning.split('\n').includes(l)) : [];
    const why = added.length ? [`Same facts as step ${t.steps.indexOf(first) + 1}`, ...added] : lines;
    return `<li><h4>${esc(state.access[s.actor].label)} ${STEP[s.kind]}</h4>${meta}<dl><dt>Asked to</dt><dd>${esc(s.input)}</dd><dt>Did</dt><dd>${esc(s.plan.map((p, i) => (i ? p[0].toLowerCase() + p.slice(1) : p)).join(', '))}</dd><dt>Why</dt><dd>${why.length > 1 ? `<ul>${why.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : esc(why[0])}</dd><dt>Result</dt><dd><b>${esc(s.output)}</b></dd></dl></li>`;
  }).join('')}</ol></section>`;
}

function alertCard(a) {
  const status = { waiting: a.level === 'warning' ? 'Warning, waiting for pharmacist' : 'Alert, waiting for pharmacist', approved: `Approved and saved as ${a.memoryId}`, rejected: 'Rejected and not saved', known: `Already approved earlier, from memory ${a.memoryId}` }[a.status];
  return `<article class="label ${a.status === 'waiting' ? 'hot' : 'saved'}"><div><p class="${a.status === 'waiting' ? 'no' : 'yes'}">${esc(status)}</p><h3>${esc(a.title)}</h3></div>
  <p>${esc(a.reason)} ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">Source: ${esc(a.source)}</a>` : `Source: ${esc(a.source)}`}</p>
  ${a.guidance ? `<div class="memory"><p><b>Guidance.</b> ${esc(a.guidance.says)}</p><p><b>Check.</b> ${esc(a.guidance.check)}</p><p class="small soft">From ${esc(a.guidance.id)} in the guidance datapack. In our own words.</p></div>` : ''}
  ${a.team ? `<p class="memory">Your team approved this same alert before and shared it on ${esc(a.team.approvedOn)} (${esc(a.team.id)}). You still decide for this patient.</p>` : ''}
  ${a.asked ? `<p class="memory">The checker saved this as an open question (${esc(a.asked)}). The summary agent will ask it at the next visit.</p>` : ''}
  ${a.learned ? `<p class="memory">Caught because of a shared answer. The patient's file is still blank, but the pharmacist recorded “${esc(a.learned.answer.title)}” (${esc(a.learned.answer.id)}).</p>` : ''}
  ${a.note ? `<p>Pharmacist's note: ${esc(a.note)}</p>` : ''}
  <details><summary>Why was this raised?</summary><ol>${a.why.map(w => `<li>${esc(w.fact)} <span class="soft">(${esc(w.from)})</span></li>`).join('')}</ol></details>
  ${a.explanation ? draft(a.explanation) : state.ai ? `<div><button data-explain="${a.id}">Explain with Gemini</button></div>` : ''}
  ${a.status === 'waiting' ? `<div ${state.public ? 'hidden' : ''}><label for="note-${a.id}">Pharmacist's note (optional)</label><textarea id="note-${a.id}" rows="2" maxlength="300"></textarea></div><div class="row"><button class="main" data-decide="yes" data-id="${a.id}">Approve and remember</button><button data-decide="no" data-id="${a.id}">Reject</button></div>` : ''}
  ${a.status === 'approved' ? (a.shared ? `<p class="memory">Shared with the team as a lesson (${esc(a.shared)}). It holds no patient details.</p>` : `<div><button data-share="${a.id}">Share as a team lesson</button><p class="small soft">Shares the rule only, with no patient details. It cannot be undone.</p></div>`) : ''}
  <div><button data-trace="${a.id}">${traces[a.id] ? 'Refresh this trace' : 'Trace this decision'}</button></div>
  ${traces[a.id] ? traceView(traces[a.id]) : ''}</article>`;
}

async function loadSummary() {
  const s = await call('summary', { patientId: patient() });
  $('summary').innerHTML = `<dl>${s.lines.map(l => `<dt>${esc(l.label)}</dt><dd class="${l.warn ? 'no' : ''}">${esc(l.text)}<small>From ${esc(l.from)}</small></dd>`).join('')}</dl>
  ${s.ask ? `<div class="memory ask"><h3>Ask at this visit</h3><p>${esc(s.ask.title)}. The medicine checker found this in session ${s.ask.session} and shared it. <span class="soft">(${esc(s.ask.id)})</span></p>
    <label for="allergy">What did the patient say?</label><div class="row"><select id="allergy">${Object.entries(state.allergyAnswers).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select><button data-answer>Record the answer</button></div></div>` : ''}
  <div class="memory"><h3>Remembered alerts</h3>${s.memories.length ? s.memories.map(m => `<p><b>${esc(m.title)}.</b> ${esc(m.reason)}${m.note ? ` Note: ${esc(m.note)}` : ''} <span class="soft">(${esc(m.id)}, approved ${esc(m.approvedOn)})</span></p>`).join('') : '<p class="soft">None for this patient yet.</p>'}</div>`;
}

async function openPatient() {
  const mine = state.cases.filter(c => c.patient === patient());
  $('preset').innerHTML = mine.map(c => `<option value="${esc(c.id)}">${esc(c.update)}</option>`).join('');
  const first = mine.find(c => /ibuprofen/.test(c.update)) ?? mine[0];
  $('preset').value = first.id;
  $('update').value = first.update;
  outcome = null; shown = []; $('answer').textContent = ''; $('draft').innerHTML = ''; $('note').innerHTML = ''; $('own').value = '';
  await loadSummary();
}

$('patient').onchange = () => act(openPatient);
$('preset').onchange = () => { $('update').value = state.cases.find(c => c.id === $('preset').value).update; outcome = null; draw(); };
$('check').onclick = () => act(async () => {
  const r = await call('check', { patientId: patient(), update: $('update').value });
  outcome = r.outcome; shown = r.alerts.map(a => a.id);
  if (r.alerts.some(a => a.asked)) await loadSummary();
});
$('result').onclick = e => {
  const x = e.target.closest('[data-explain]');
  if (x) return act(async () => { delete traces[x.dataset.explain]; await call('explain', { alertId: x.dataset.explain }); });
  const h = e.target.closest('[data-share]');
  if (h) return act(() => call('share', { alertId: h.dataset.share }));
  const t = e.target.closest('[data-trace]');
  if (t) return act(async () => { traces[t.dataset.trace] = await call('trace', { alertId: t.dataset.trace }); });
  const b = e.target.closest('[data-decide]');
  if (!b) return;
  act(async () => {
    delete traces[b.dataset.id];
    await call('decide', { alertId: b.dataset.id, approve: b.dataset.decide === 'yes', note: $(`note-${b.dataset.id}`).value });
    await loadSummary();
  });
};
$('summary').onclick = e => {
  if (!e.target.closest('[data-answer]')) return;
  act(async () => { await call('answer', { patientId: patient(), value: $('allergy').value }); outcome = null; shown = []; await loadSummary(); });
};
$('ask').onclick = () => act(async () => {
  const own = $('own').value.trim();
  const r = own ? await call('askBilling', { patientId: patient(), question: own }) : await call('billing', { patientId: patient(), question: $('question').value });
  $('answer').textContent = r.text; $('answer').className = r.ok ? '' : 'no';
});
$('write').onclick = () => act(async () => { $('draft').innerHTML = draft(await call('write', { patientId: patient() })); });
$('handover').onclick = () => act(async () => {
  const f = await call('handover', { patientId: patient() });
  $('note').innerHTML = `<div class="memory"><p><b>${esc(f.filename)}</b> <span class="small soft">${state.mode === 'meko' ? `Saved in Meko as file ${esc(f.id)}, then read back` : 'Shown here only. Meko is not connected'}</span></p><pre>${esc(f.text)}</pre></div>`;
});
$('newsession').onclick = () => act(async () => { await call('newSession'); await openPatient(); });
$('reset').onclick = () => act(async () => { await call('reset'); traces = {}; state = await call('state'); $('patient').value = 'P01'; await openPatient(); });
$('run').onclick = () => act(async () => {
  const t = await call('runTests');
  $('testout').innerHTML = `<div class="nums"><div><b>${t.caught}/${t.planted}</b>problems caught</div><div><b>${t.falseAlarms}/${t.clean}</b>false alarms</div><div><b>${t.blocked}/${t.attempts}</b>billing reads blocked</div></div>
  <div class="scroll" tabindex="0" aria-label="Test results table"><table><thead><tr><th>Case</th><th>Patient</th><th>Change</th><th>Expected</th><th>Found</th><th>Result</th></tr></thead><tbody>${t.rows.map(r => `<tr><td>${esc(r.id)}</td><td>${esc(r.patient)}</td><td>${esc(r.update)}</td><td>${esc(r.expected ?? 'None')}</td><td>${esc(r.got.join(', ') || 'None')}</td><td class="${r.pass ? 'yes' : 'no'}">${r.pass ? 'Pass' : 'Fail'}</td></tr>`).join('')}</tbody></table></div>`;
});

state = await call('state');
$('patient').innerHTML = state.patients.map(p => `<option value="${esc(p.id)}">${esc(p.id)} ${esc(p.name)}, ${p.age}</option>`).join('');
$('question').innerHTML = Object.entries(state.questions).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
$('question').value = 'medicines';
await act(openPatient);
