// npm run setup:gemini: asks for a Gemini API key, finds a model that works, then saves both in .env.
import { askHidden, saveEnv } from './env.js';
import { pickModel } from './gemini.js';

try {
  const key = await askHidden('Paste your Gemini API key, then press Enter (it stays hidden): ');
  if (!/^[A-Za-z0-9._-]{20,}$/.test(key)) throw new Error('That does not look like an API key');
  console.log('Looking for a Gemini model that works with this key...');
  const model = await pickModel(key);
  await saveEnv({ GEMINI_API_KEY: key, GEMINI_MODEL: model });
  console.log(`Connected. Using ${model}.\nNext: npm start`);
} catch (e) { console.error(`Setup did not finish. ${e.message}`); process.exitCode = 1; }
