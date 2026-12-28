// Public demo mode. Turned on by PUBLIC_HOST, for example PUBLIC_HOST=my-demo.onrender.com
import { randomUUID } from 'node:crypto';
import { MekoStore } from './meko.js';

export const LIMITS = { perVisitor: 60, perDay: 400, geminiPerDay: 80, savedTurnsPerDay: 60, visitors: 200, idleMs: 60 * 60_000 };
const GEMINI_COST = { write: 1, explain: 1, askBilling: 2 };

// Reads the real demo files, but keeps each visitor's approvals apart, in the scratch datapack.
export class VisitorStore {
  mode = 'meko';
  constructor(files, client, scratchIds, visitor, turnAllowed) {
    this.files = files; this.own = new MekoStore(client, scratchIds); this.visitor = visitor; this.turnAllowed = turnAllowed;
  }
  mine(list) { return list.filter(m => m.visitor === this.visitor); }
  getRecord(...a) { return this.files.getRecord(...a); }
  getGuidance(...a) { return this.files.getGuidance(...a); }
  addLesson(datapack, lesson, ctx) { return this.own.addLesson(datapack, { ...lesson, visitor: this.visitor }, ctx); }
  async getLessons(...a) { return this.mine(await this.own.getLessons(...a)); }
  saveFile(...a) { return this.own.saveFile(...a); }
  addMemory(datapack, memory, ctx) { return this.own.addMemory(datapack, { ...memory, visitor: this.visitor }, ctx); }
  async searchMemory(...a) { return this.mine(await this.own.searchMemory(...a)); }
  async listMemories() { return this.mine(await this.own.listMemories()); }
  getTurn(...a) { return this.own.getTurn(...a); }
  async addTurn(...a) {
    if (!this.turnAllowed(a[2].actor)) throw new Error('the public demo has reached its daily save limit');
    return this.own.addTurn(...a);
  }
}

// Gives each visitor a separate service and counts what they use. Counts restart with the server.
export class Visitors {
  constructor(makeService, limits = LIMITS, now = Date.now) {
    this.makeService = makeService; this.limits = limits; this.now = now; this.map = new Map(); this.day = null; this.roll();
  }
  roll() {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.actions = 0; this.gemini = 0; this.turns = 0; for (const v of this.map.values()) v.used = 0; }
  }
  // Opening a patient saves a summary step, so summaries may use only half. The rest is kept for decisions.
  turnAllowed(actor) {
    this.roll();
    if (this.turns >= this.limits.savedTurnsPerDay * (actor === 'summary' ? 0.5 : 1)) return false;
    this.turns++;
    return true;
  }
  get(cookie = '') {
    this.roll();
    const id = cookie.match(/(?:^|;\s*)desk=([0-9a-f-]{36})(?:;|$)/)?.[1];
    let v = this.map.get(id);
    if (v) { v.seen = this.now(); return { v, fresh: false }; }
    for (const [k, x] of this.map) if (this.now() - x.seen > this.limits.idleMs) this.map.delete(k);
    if (this.map.size >= this.limits.visitors) throw new Error('The demo is busy. Try again in a few minutes');
    v = { id: randomUUID(), seen: this.now(), used: 0 };
    v.service = this.makeService(v.id);
    this.map.set(v.id, v);
    return { v, fresh: true };
  }
  spend(v, action) {
    this.roll();
    if (v.used >= this.limits.perVisitor || this.actions >= this.limits.perDay) throw new Error('This public demo has reached its limit for today. The code on GitHub runs with your own keys');
    const cost = GEMINI_COST[action] ?? 0;
    if (cost && this.gemini + cost > this.limits.geminiPerDay) throw new Error('Gemini has reached the demo limit for today. Everything else still works');
    v.used++; this.actions++; this.gemini += cost;
  }
}
