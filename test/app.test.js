import test from 'node:test';
import assert from 'node:assert/strict';
import { createService, runTests } from '../app/core/service.js';
import { ACCESS, DATAPACK_NAMES } from '../app/core/gateway.js';
import { makeServer } from '../server.js';
const server = makeServer();

test('all 21 cases and 10 blocked reads', async () => {
  const r = await runTests();
  assert.deepEqual(r.rows.filter(x => !x.pass), []);
  assert.deepEqual([r.caught, r.falseAlarms, r.blocked], [11, 0, 10]);
});
test('every actor is held to its access list', async () => {
  for (const actor of [...Object.keys(ACCESS), 'stranger', 'toString']) for (const d of DATAPACK_NAMES) {
    const { gate } = createService();
    const may = Object.hasOwn(ACCESS, actor) && ACCESS[actor].read.includes(d);
    if (may) assert.ok(await gate.read(actor, d, 'P01')); else await assert.rejects(gate.read(actor, d, 'P01'), { name: 'AccessDenied' });
    assert.equal(gate.audit.at(-1).allowed, may);
  }
});
test('an approved alert is remembered in a new session; a rejected one is not', async () => {
  for (const approve of [true, false]) {
    const { api } = createService();
    const update = 'New medicine: ibuprofen 400 mg three times daily';
    const first = (await api.check({ patientId: 'P01', update })).alerts[0];
    assert.equal(first.status, 'waiting');
    await api.decide({ alertId: first.id, approve, note: 'ok' });
    await assert.rejects(api.decide({ alertId: first.id, approve: true }));
    await api.newSession();
    assert.equal((await api.summary({ patientId: 'P01' })).memories.length, approve ? 1 : 0);
    assert.equal((await api.summary({ patientId: 'P02' })).memories.length, 0);
    assert.equal((await api.check({ patientId: 'P01', update })).alerts[0].status, approve ? 'known' : 'waiting');
  }
});
test('unknown medicines are reported as not covered', async () => {
  const { api } = createService();
  assert.equal((await api.check({ patientId: 'P01', update: 'New medicine: zzzmycin 5 mg daily' })).outcome, 'not_covered');
});
test('billing answers bills and is refused clinical data', async () => {
  const { api } = createService();
  assert.equal((await api.billing({ patientId: 'P01', question: 'due' })).ok, true);
  for (const question of ['medicines', 'condition']) {
    const r = await api.billing({ patientId: 'P01', question });
    assert.equal(r.ok, false); assert.doesNotMatch(r.text, /warfarin|fibrillation/i);
  }
});
test('server serves the app and hides other files', async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/')).status, 200);
    assert.equal((await fetch(base + '/..%2fserver.js')).status, 404);
    const post = (n, b) => fetch(`${base}/api/${n}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    assert.equal((await (await post('state', {})).json()).patients.length, 10);
    assert.equal((await post('check', { patientId: 'P99', update: 'x' })).status, 400);
    assert.equal((await post('constructor', {})).status, 404);
  } finally { server.closeAllConnections(); server.close(); }
});
test('two quick approvals save only one memory', async () => {
  const { api } = createService();
  const { id } = (await api.check({ patientId: 'P01', update: 'New medicine: ibuprofen 400 mg three times daily' })).alerts[0];
  const r = await Promise.allSettled([api.decide({ alertId: id, approve: true }), api.decide({ alertId: id, approve: true })]);
  assert.deepEqual(r.map(x => x.status), ['fulfilled', 'rejected']);
  assert.equal((await api.state()).memories.length, 1);
});
test('eGFR limits for metformin', async () => {
  const { api } = createService();
  for (const [egfr, want] of [[29, 'R08'], [30, 'R11'], [44, 'R11'], [45, undefined]]) {
    const r = await api.check({ patientId: 'P08', update: `New lab result: eGFR ${egfr}` });
    assert.equal(r.alerts[0]?.ruleId, want); assert.ok(r.alerts.length <= 1);
  }
  assert.equal((await api.check({ patientId: 'P05', update: 'New medicine: spironolactone 25 mg once daily' })).alerts[0].level, 'warning');
});
