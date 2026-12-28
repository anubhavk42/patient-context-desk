// Short guidance behind each medicine rule, in our own words, from the source named in rules.js.
// The same text is in meko-files/guidance, which is what the checker reads when Meko is connected.
export const GUIDANCE = {
  R01: { says: 'Bleeding is the main side effect of warfarin, and ibuprofen is listed among the medicines that do not mix well with it.', check: 'Ask why the painkiller is needed and look for signs of bleeding.' },
  R02: { says: 'Clarithromycin raises simvastatin levels, which increases the risk of serious muscle damage. The label says not to use them together.', check: 'If clarithromycin cannot be avoided, the label says to pause simvastatin during the course.' },
  R03: { says: 'Using sildenafil with a nitrate such as isosorbide mononitrate can cause severe low blood pressure, fainting or reduced blood flow to the heart. The label says not to use them together.', check: 'Ask whether the patient has already taken sildenafil.' },
  R04: { says: 'Trimethoprim with methotrexate can suppress the bone marrow, and deaths have been reported. The risk appears higher in older people and in kidney disease.', check: 'Avoid the combination if possible. If it cannot be avoided, contact the methotrexate prescriber and monitor the full blood count often.' },
  R05: { says: 'Spironolactone with an ACE inhibitor such as ramipril can cause severe high potassium. The MHRA advises against using them together routinely in heart failure.', check: 'If the combination is essential, use the lowest effective doses and monitor potassium and kidney function regularly.' },
  R06: { says: 'Amoxicillin is a penicillin. Anyone who has reacted to penicillin or amoxicillin needs to tell a doctor before starting it.', check: 'Confirm what the reaction was and when it happened.' },
  R07: { says: 'Co-codamol already contains paracetamol, so adding more paracetamol risks an overdose.', check: 'Look for paracetamol in other products too, such as cold and flu remedies.' },
  R08: { says: 'Metformin is contraindicated when eGFR is below 30.', check: 'Confirm the eGFR result and its date.' },
  R11: { says: 'Starting metformin is not recommended when eGFR is between 30 and 45. If eGFR falls below 45 during treatment, weigh the benefit and risk of continuing.', check: 'Confirm whether this is a new start or existing treatment.' },
};
