// Checked by the project's pharmacist on 28 December 2026. For synthetic data only.
// level: 'alert' for a conflict or missing information, 'warning' for a pair that needs review or monitoring.
const NHS = 'https://www.nhs.uk/medicines/';
const DM = 'https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=';
const pair = (a, b) => f => f.all.has(a) && f.all.has(b) && (f.added.has(a) || f.added.has(b));

export const RULES = [
  { id: 'R01', title: 'Warfarin with ibuprofen', reason: 'Higher bleeding risk.', source: 'NHS', url: NHS + 'ibuprofen-for-adults/taking-ibuprofen-with-other-medicines-and-herbal-supplements/', test: pair('warfarin', 'ibuprofen') },
  { id: 'R02', title: 'Simvastatin with clarithromycin', reason: 'Contraindicated: risk of serious muscle damage.', source: 'DailyMed label', url: DM + 'cf859977-2d84-0fcb-e053-2a95a90a6269', test: pair('simvastatin', 'clarithromycin') },
  { id: 'R03', title: 'Isosorbide mononitrate with sildenafil', reason: 'Contraindicated: blood pressure can fall severely.', source: 'DailyMed label', url: DM + '0d739bf3-0672-4504-9064-b39d6b200b47', test: pair('isosorbide mononitrate', 'sildenafil') },
  { id: 'R04', title: 'Methotrexate with trimethoprim', reason: 'Risk of severe bone marrow suppression.', source: 'NHS Specialist Pharmacy Service', url: 'https://sps.nhs.uk/articles/managing-interactions-with-methotrexate/', test: pair('methotrexate', 'trimethoprim') },
  { id: 'R05', level: 'warning', title: 'Ramipril with spironolactone', reason: 'Risk of high potassium. Can be used together with potassium and kidney monitoring.', source: 'MHRA', url: 'https://assets.publishing.service.gov.uk/media/5a7f382de5274a2e8ab4ad99/DSU_Feb_2016_pdf__2_.pdf', test: pair('ramipril', 'spironolactone') },
  { id: 'R06', title: 'Penicillin allergy with amoxicillin', reason: 'Amoxicillin is a penicillin.', source: 'NHS', url: NHS + 'amoxicillin/who-can-and-cannot-take-amoxicillin/', test: f => f.added.has('amoxicillin') && /penicillin|amoxicillin/i.test(f.allergy ?? '') },
  { id: 'R07', title: 'Paracetamol with co-codamol', reason: 'Both contain paracetamol, so there is an overdose risk.', source: 'NHS', url: NHS + 'co-codamol-for-adults/taking-co-codamol-with-other-medicines-and-herbal-supplements/', test: pair('paracetamol', 'co-codamol') },
  { id: 'R08', title: 'Metformin with eGFR below 30', reason: 'Contraindicated in severe kidney impairment.', source: 'DailyMed label', url: DM + '239834b0-121a-4903-b3ee-90bb4db4753b', test: f => f.all.has('metformin') && f.egfr !== null && f.egfr < 30 },
  { id: 'R11', level: 'warning', title: 'Metformin with eGFR 30 to 44', reason: 'Review the benefit and risk of metformin. Starting it in this range is not recommended.', source: 'DailyMed label', url: DM + '239834b0-121a-4903-b3ee-90bb4db4753b', test: f => f.all.has('metformin') && f.egfr !== null && f.egfr >= 30 && f.egfr < 45 },
  { id: 'R09', title: 'Allergy status is blank', reason: 'Record allergy status before adding a medicine.', source: 'Project rule', url: null, test: f => f.added.size > 0 && !f.allergy },
  { id: 'R10', title: 'Dose or frequency is missing', reason: 'The order is incomplete.', source: 'Project rule', url: null, test: f => f.incomplete.length > 0 },
];

// Medicines and products the checker can recognise.
export const KNOWN = ['warfarin', 'ibuprofen', 'simvastatin', 'clarithromycin', 'isosorbide mononitrate', 'sildenafil', 'methotrexate', 'folic acid', 'trimethoprim', 'ramipril', 'spironolactone', 'amoxicillin', 'paracetamol', 'co-codamol', 'metformin', 'amlodipine', 'cetirizine', 'hypromellose', 'white soft paraffin', 'saline nasal spray'];

const named = text => KNOWN.filter(k => new RegExp(`(^|[^a-z-])${k}($|[^a-z-])`, 'i').test(text));
const DOSE = /\d+(\.\d+)?\s*(mg|mcg|g|ml|%|units?)\b|\d+(\.\d+)?%|\d+\/\d+|applied|spray/i;
const FREQUENCY = /once|twice|times|daily|nightly|at night|weekly|hourly|when required/i;
const STOPPED = /\b(stop|stopped|stopping|discontinue|discontinued)\b/i;

export function readFacts(clinical, pharmacy, update) {
  const all = new Set(pharmacy.medicines.flatMap(named));
  const added = new Set();
  const incomplete = [];
  for (const sentence of update.split(/\.\s+|\n+/)) {
    if (/allerg/i.test(sentence)) continue;
    const found = named(sentence);
    if (STOPPED.test(sentence)) { found.forEach(m => all.delete(m)); continue; }
    for (const m of found) {
      added.add(m);
      all.add(m);
      if (!DOSE.test(sentence) || !FREQUENCY.test(sentence)) incomplete.push(m);
    }
  }
  let allergy = pharmacy.allergy ?? clinical.allergy ?? null;
  if (/no known allerg/i.test(update)) allergy ??= 'No known allergies';
  const reported = update.match(/allergic to ([a-z-]+)/i);
  if (reported) allergy = [allergy, reported[1]].filter(Boolean).join('; ');
  const egfr = (update.match(/eGFR\s*(?:is|of|:)?\s*(\d+)/i) ?? (clinical.lab ?? '').match(/eGFR\s*(\d+)/i))?.[1];
  const recognised = added.size > 0 || /eGFR\s*(?:is|of|:)?\s*\d+/i.test(update) || STOPPED.test(update);
  return { all, added, incomplete, allergy, egfr: egfr === undefined ? null : Number(egfr), recognised };
}

export const findProblems = facts => RULES.filter(r => r.test(facts));
