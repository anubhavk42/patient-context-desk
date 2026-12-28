// npm run setup: asks for the Meko API key, tests it, then saves it in .env on this computer.
import { askHidden, saveEnv } from './env.js';
import { MekoClient, findDatapacks } from './meko.js';
import { DATAPACK_NAMES } from '../app/core/gateway.js';

try {
  const key = await askHidden('Paste your Meko API key, then press Enter (it stays hidden): ');
  if (!/^mko_[A-Za-z0-9_-]+$/.test(key)) throw new Error('That does not look like a Meko key. It should start with mko_');
  console.log('Checking the key with Meko...');
  await findDatapacks(new MekoClient({ key }), DATAPACK_NAMES);
  await saveEnv({ MEKO_API_KEY: key });
  console.log('Connected. Found the clinical, pharmacy and billing datapacks.\nNext: npm run upload');
} catch (e) { console.error(`Setup did not finish. ${e.message}`); process.exitCode = 1; }
