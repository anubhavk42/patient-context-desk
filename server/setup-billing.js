// npm run setup:billing: gives the billing agent its own Meko account, then proves what Meko lets it open.
import { DATAPACK_NAMES, GUIDANCE_PACK } from '../app/core/gateway.js';
import { askHidden, loadKey, saveEnv } from './env.js';
import { MekoClient, MekoStore, findDatapacks } from './meko.js';

try {
  const owner = loadKey();
  if (!owner) throw new Error('Run this first: npm run setup');
  const key = await askHidden("Paste the billing account's Meko API key, then press Enter (it stays hidden): ");
  if (!/^mko_[A-Za-z0-9_-]+$/.test(key)) throw new Error('That does not look like a Meko key. It should start with mko_');
  if (key === owner) throw new Error('That is your main key. Use a key made in the second account');
  const ids = await findDatapacks(new MekoClient({ key: owner }), DATAPACK_NAMES, { optional: [GUIDANCE_PACK] });
  const billing = new MekoClient({ key }), store = new MekoStore(new MekoClient({ key: owner }), ids, { billing });
  const bill = await store.getRecord('billing', 'P01', { actor: 'billing', session: 1 });
  console.log(`Billing records: open (read ${bill.invoice})`);
  const proof = await store.probe('billing', Object.keys(ids).filter(n => n !== 'billing'));
  for (const [name, result] of Object.entries(proof)) console.log(`${name}: ${result} by Meko`);
  if (Object.values(proof).some(r => r !== 'refused')) throw new Error('This account can open more than billing, or Meko did not give a clear answer. The key was not saved');
  await saveEnv({ MEKO_BILLING_KEY: key });
  console.log('Saved. Meko itself now keeps the billing agent out of everything except billing.');
} catch (e) { console.error(`Setup did not finish. ${e.message}`); process.exitCode = 1; }
