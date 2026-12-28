import { GUIDANCE } from './guidance.js';

// Where records and memories live. MemoryStore keeps everything in memory.
// server/meko.js has a MekoStore with the same methods, used when there is an API key.
export class MemoryStore {
  constructor(datapacks) {
    this.records = datapacks;
    this.memories = [];
  }
  async getRecord(datapack, patientId) {
    const record = this.records[datapack]?.[patientId];
    return record ? structuredClone(record) : null;
  }
  async addMemory(datapack, memory) {
    const saved = { id: `M${this.memories.length + 1}`, datapack, ...memory };
    this.memories.push(saved);
    return structuredClone(saved);
  }
  async searchMemory(datapack, patientId) {
    return structuredClone(this.memories.filter(m => m.datapack === datapack && m.patientId === patientId));
  }
  async getGuidance({ id }) { return GUIDANCE[id] ? { ...GUIDANCE[id], id: `${id}.md` } : null; }
  lessons = [];
  async addLesson(datapack, lesson) {
    const saved = { id: `L${this.lessons.length + 1}`, ...lesson };
    this.lessons.push(saved);
    return structuredClone(saved);
  }
  async getLessons() { return structuredClone(this.lessons); }
  async saveFile(datapack, filename, text) { return { id: 'not in Meko', filename, text }; }
  async listMemories() {
    return structuredClone(this.memories);
  }
}
