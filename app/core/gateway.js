// Every read and write goes through here. An agent never touches the store itself.
export const DATAPACK_NAMES = ['clinical', 'pharmacy', 'billing'];

// gaps: an agent may save an open question there. It can never save an approval or an answer.
export const ACCESS = {
  summary:    { label: 'Patient summary',  read: ['clinical', 'pharmacy'], write: [], gaps: [] },
  checker:    { label: 'Medicine checker', read: ['clinical', 'pharmacy'], write: [], gaps: ['pharmacy'] },
  billing:    { label: 'Billing',          read: ['billing'],              write: [], gaps: [] },
  pharmacist: { label: 'Pharmacist',       read: ['pharmacy'],             write: ['pharmacy'], gaps: [] },
};

export class AccessDenied extends Error {
  constructor(actor, action, datapack) {
    super(`${ACCESS[actor]?.label ?? actor} may not ${action === 'gaps' ? 'save questions in' : action} the ${datapack} datapack`);
    this.name = 'AccessDenied';
  }
}

export class Gateway {
  constructor(store) {
    this.store = store;
    this.audit = [];
    this.session = 1;
  }
  ctx(actor) { return { actor, session: this.session }; }
  log(actor, action, datapack, patientId, allowed, detail) {
    this.audit.push({ n: this.audit.length + 1, at: Date.now(), session: this.session, actor, action, datapack, patientId, allowed, detail });
  }
  guard(actor, mode, action, datapack, patientId) {
    const allowed = Object.hasOwn(ACCESS, actor) && ACCESS[actor][mode].includes(datapack);
    if (!allowed) {
      this.log(actor, action, datapack, patientId, false, 'Refused before any data was read');
      throw new AccessDenied(actor, mode, datapack);
    }
  }
  async read(actor, datapack, patientId) {
    this.guard(actor, 'read', 'Read record', datapack, patientId);
    const record = await this.store.getRecord(datapack, patientId, this.ctx(actor));
    this.log(actor, 'Read record', datapack, patientId, true, record ? 'Record returned' : 'No record found');
    if (!record) throw new Error(`No ${datapack} record for ${patientId}`);
    return record;
  }
  async recall(actor, datapack, patientId) {
    this.guard(actor, 'read', 'Search memory', datapack, patientId);
    const found = await this.store.searchMemory(datapack, patientId, this.ctx(actor));
    this.log(actor, 'Search memory', datapack, patientId, true, `${found.length} found`);
    return found;
  }
  async remember(actor, datapack, memory) {
    this.guard(actor, 'write', 'Save memory', datapack, memory.patientId);
    const saved = await this.store.addMemory(datapack, memory, this.ctx(actor));
    this.log(actor, 'Save memory', datapack, memory.patientId, true, `Saved as ${saved.id}`);
    return saved;
  }
  async noteGap(actor, datapack, gap) {
    this.guard(actor, 'gaps', 'Save open question', datapack, gap.patientId);
    const saved = await this.store.addMemory(datapack, { ...gap, kind: 'gap' }, this.ctx(actor));
    this.log(actor, 'Save open question', datapack, gap.patientId, true, `Saved as ${saved.id}`);
    return saved;
  }
  // Saves what the agent was asked and what it answered. A failure here never hides the answer.
  // Returns a step for the decision trace. step.ref says where Meko keeps it, when it was saved.
  async turn(actor, datapack, patientId, turn) {
    const step = { actor, datapack, session: this.session, at: Date.now(), input: turn.input, output: turn.output, reasoning: turn.reasoning, plan: turn.plan, ref: null };
    if (!this.store.addTurn) return step;
    this.guard(actor, 'read', 'Save conversation', datapack, patientId);
    let detail = turn.usage?.total_tokens ? `Saved. ${turn.usage.total_tokens} Gemini tokens` : 'Saved';
    try { step.ref = await this.store.addTurn(datapack, turn, this.ctx(actor)) ?? null; } catch (e) { detail = `Problem: ${e.message}`; }
    this.log(actor, 'Save conversation', datapack, patientId, true, detail);
    return step;
  }
  // Reads one saved step back. An agent can read only the steps it saved itself.
  async replay(actor, datapack, patientId, ref) {
    this.guard(actor, 'read', 'Read trace', datapack, patientId);
    let turn = null, detail = 'Not found';
    try { turn = await this.store.getTurn(datapack, actor, ref); if (turn) detail = 'Step returned'; } catch (e) { detail = `Problem: ${e.message}`; }
    this.log(actor, 'Read trace', datapack, patientId, true, detail);
    return turn;
  }
}
