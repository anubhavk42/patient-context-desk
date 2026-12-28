// npm run upload: sends the 30 made-up patient files to their datapacks. Safe to run again.
// npm run guidance: makes the guidance datapack if needed and sends the medicine guidance to it.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadKey } from './env.js';
import { MekoClient, findDatapacks } from './meko.js';
import { DATAPACK_NAMES, GUIDANCE_PACK } from '../app/core/gateway.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const FILES = new URL('../meko-files/', import.meta.url);

export async function uploadAll({ key, mcpUrl, api = 'https://api.mekodata.ai/api/v1', pause = 1100, tries = 40, log = console.log, packs = DATAPACK_NAMES }) {
  // Meko allows 60 API calls a minute, so calls are spaced out.
  const rest = async (method, path, body) => {
    await sleep(pause);
    const res = await fetch(api + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${key}`, 'user-agent': 'patient-context-desk/0.2', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    const reply = await res.json().catch(() => ({}));
    if (!res.ok || reply.error) throw new Error(`Meko: ${reply.error?.message ?? `error ${res.status}`}`);
    return reply.data ?? reply;
  };
  const ids = await findDatapacks(new MekoClient({ key, ...(mcpUrl ? { url: mcpUrl } : {}) }), packs);
  const waiting = [];
  for (const datapack of packs) {
    const dir = new URL(`${datapack}/`, FILES), base = `/datapacks/${encodeURIComponent(ids[datapack])}/knowledge-bases`;
    for (const filename of (await readdir(dir)).filter(f => /^[PR]\d+\.md$/.test(f)).sort()) {
      const bytes = await readFile(new URL(filename, dir));
      const link = await rest('POST', `${base}/upload-url`, { filename, size: bytes.length, content_hash: createHash('sha256').update(bytes).digest('hex') });
      if (!link.already_uploaded) {
        const form = new FormData();
        for (const [k, v] of Object.entries(link.fields ?? {})) form.append(k, v);
        form.append('file', new Blob([bytes], { type: 'text/markdown' }), filename);
        const sent = await fetch(link.url, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) }); // no API key here
        if (!sent.ok) throw new Error(`${datapack}/${filename} was not accepted (error ${sent.status})`);
      }
      waiting.push({ name: `${datapack}/${filename}`, path: `${base}/document-status?document_key=${encodeURIComponent(link.key)}` });
      log(`${link.already_uploaded ? 'Already there' : 'Sent'}: ${datapack}/${filename}`);
    }
  }
  log('Waiting for Meko to index the files...');
  const total = waiting.length;
  for (let i = 0; waiting.length && i < tries * total; i++) {
    const f = waiting.shift(), { state, message } = await rest('GET', f.path);
    if (['failed', 'abandoned', 'oversized'].includes(state)) throw new Error(`${f.name} ${state}. ${message ?? ''}`);
    if (state !== 'completed') waiting.push(f);
  }
  if (waiting.length) throw new Error(`${waiting.length} files are still being indexed. Wait a few minutes and run this again`);
  log(`Done. All ${total} files are ready.\nNext: npm start`);
  return total;
}
// Meko can take a little while to get a new datapack ready.
export async function makeGuidancePack(client, { wait = 5000, tries = 24, log = console.log } = {}) {
  if ((await findDatapacks(client, [], { optional: [GUIDANCE_PACK] }))[GUIDANCE_PACK]) return;
  log('Making the guidance datapack in Meko...');
  const c = await client.call('conversation_create', { agent_id: 'desk_setup', session_id: 'patient-context-desk-setup', title: 'Patient Context Desk setup' });
  await client.call('datapack_create', { name: GUIDANCE_PACK, conversation_id: c.id });
  for (let i = 0; i < tries; i++) {
    if ((await findDatapacks(client, [], { optional: [GUIDANCE_PACK] }))[GUIDANCE_PACK]) return;
    await sleep(wait);
  }
  throw new Error('Meko has not finished making the datapack. Wait a few minutes and run this again');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = loadKey();
  try { if (!key) throw new Error('Run this first: npm run setup'); 
    if (process.argv.includes('--guidance')) { await makeGuidancePack(new MekoClient({ key })); await uploadAll({ key, packs: [GUIDANCE_PACK] }); } else await uploadAll({ key });
  }
  catch (e) { console.error(`Upload did not finish. ${e.message}`); process.exitCode = 1; }
}
