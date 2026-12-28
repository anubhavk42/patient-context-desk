import { chmod, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
export const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));
export function loadKey() {
  try { process.loadEnvFile(ENV_FILE); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return process.env.MEKO_API_KEY || null;
}

// Changes only the given lines and keeps the rest.
export async function saveEnv(values, file = ENV_FILE) {
  const old = await readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
  const keep = old.split('\n').filter(l => l.trim() && !Object.keys(values).some(k => l.startsWith(`${k}=`)));
  await writeFile(file, [...keep, ...Object.entries(values).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n', { mode: 0o600 });
  await chmod(file, 0o600);
}

export function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('Run this in Terminal'));
    let value = '';
    stdout.write(prompt); stdin.setRawMode(true); stdin.setEncoding('utf8'); stdin.resume();
    const done = (fn, v) => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', read); stdout.write('\n'); fn(v); };
    const read = chunk => {
      for (const c of chunk.replace(/\x1b\[20[01]~/g, '')) {
        if (c === '\u0003') return done(reject, new Error('Stopped'));
        if (c === '\r' || c === '\n') return done(resolve, value.trim());
        if (c === '\u007f') value = value.slice(0, -1); else if (c >= ' ') value += c;
      }
    };
    stdin.on('data', read);
  });
}
