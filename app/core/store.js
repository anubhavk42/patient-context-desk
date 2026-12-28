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
  async listMemories() {
    return structuredClone(this.memories);
  }
}
