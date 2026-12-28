# Patient Context Desk

A prototype where three agents share made-up patient records, and each agent opens only the datapacks it is allowed to.

**Synthetic data. Not for clinical use.** The project's pharmacist checked the medicine rules on 28 December 2026. They cover only a few examples and are not a full interaction checker.

**[Open the live demo](https://patient-context-desk.onrender.com).** It runs on a free server that sleeps when nobody is using it, so the first load can take about a minute.

## Run it

You need [Node.js](https://nodejs.org) 22 or later. There is nothing else to install.

Without Meko:

```sh
npm start
```

With Meko, create datapacks named `clinical`, `pharmacy` and `billing`, then:

```sh
npm run setup    # asks for your API key and tests it
npm run upload   # sends the 30 made-up patient files
npm run guidance   # makes a guidance datapack and sends the medicine guidance
npm run setup:gemini   # optional: lets Gemini write summaries
npm run setup:billing  # optional: gives the billing agent its own Meko account
npm start
```

Keys are saved in `.env` on your computer. Git ignores that file. Never share it.

Open http://localhost:3000. Run the tests with `npm test`.

## How it uses Meko

| Meko feature | Use |
|---|---|
| Datapacks | clinical, pharmacy, billing, guidance |
| Knowledge base | One file per patient in each patient datapack, and one guidance file for each sourced medicine rule |
| Memory | Alerts a pharmacist approved, open questions from the checker, and the answers |
| Conversations | What each agent and the pharmacist did, and why. **Trace this decision** reads these steps back |
| Collective memory | Team lessons a pharmacist chose to share: the rule only, with no patient details |
| Artifacts | Handover notes, saved and then read back |
| Token tracking | Gemini tokens used for each answer |

## How it fits together

```mermaid
flowchart LR
  P[Pharmacist] --> UI[Web page]
  UI --> A1[Patient summary agent]
  UI --> A2[Medicine checker]
  UI --> A3[Billing agent]
  A1 --> G{Gateway: access list and audit log}
  A2 --> G
  A3 --> G
  G -->|allowed only| M[(Meko: datapacks, knowledge base, memory, conversations)]
  A2 --> R[11 fixed rules]
  A1 --> L[Gemini: wording only]
  A3 --> L
  L --> C[Check against the record]
```

The gateway enforces access in this app, before any call to Meko. A Meko key opens everything its account can open, so keys stay on the server and no agent ever gets one.

**A second lock in Meko (optional).** Make a second Meko account, invite it to the `billing` datapack only, as a member, and run `npm run setup:billing`. The billing agent then reads with that account. The command asks Meko for the other datapacks with that key, and saves the key only if Meko refuses all of them. The server repeats this check when it starts and shows the result.

## Agents that build on each other

Try it with patient P09, whose allergy status is blank:

1. Check amoxicillin, using the example that says the allergy field is still blank. The checker cannot rule out an allergy, so it saves an open question to shared memory.
2. Start a new session. The summary agent shows the question under **Ask at this visit**.
3. Record "Penicillin allergy".
4. Check the same change again. The checker now raises the penicillin alert. The patient's file is still blank; it learned this from shared memory.

The checker can save questions, but only the pharmacist can save answers and approvals.

## Tracing a decision

Press **Trace this decision** on any alert to see what was read, which rule matched, who approved it and where the approval was reused. The steps are read back from Meko conversations and memory, so the trace still works after the app restarts. If Meko cannot return a step, the app says so. Each agent can read back only the steps it saved.

## What Gemini does

Eleven fixed rules decide every medicine alert. Gemini never does. It writes the pre-visit summary, explains alerts, and lets the billing agent choose which datapack to ask for. The gateway can still refuse.

Each draft is checked before it is shown. If it contains a number or a recognised medicine that is not in the record, gives advice, or leaves out a medicine, the app shows the record instead. It does the same if Gemini is still busy after three tries. The check cannot catch every mistake in wording.

## Measuring shared memory

`npm run measure` compares the app with and without shared memory and saves `results.json`. A script plays the pharmacist and approves 11 planted alerts. A new session then meets the same 11 changes. It also compares Gemini's input tokens when it gets one patient's record and approved alerts, or every file and the full approval log. Its test memories go to `meko_default_datapack`, not to the demo datapacks.

Results on 28 December 2026, using Meko Cloud and `gemini-3.5-flash-lite`:

| Measure | With shared memory | Without |
|---|---|---|
| Pharmacist asked again about the same 11 alerts | 0 | 11 |
| Approved alerts shown by the summary agent | 11 | 0 |

| Gemini summaries, 10 patients | One patient's record | Every file |
|---|---|---|
| Average input tokens | 205 | 1,449 |
| Drafts that passed the record check | 10 of 10 | 10 of 10 |

This is a small test on made-up patients, with a script playing the pharmacist. It does not show how the app would perform in a clinic.

## Files

- `app/core/gateway.js`: the access list and audit log
- `app/core/store.js`: keeps data in memory when Meko is not used
- `server/meko.js`: the Meko connection
- `server/gemini.js`: the Gemini connection
- `app/core/writer.js`: Gemini's instructions and the check on its drafts
- `meko-files/`: the made-up patient files to upload
- `app/core/rules.js`: the medicine rules
- `app/core/guidance.js`, `meko-files/guidance/`: short guidance in our own words, from the source named in each rule
- `app/core/service.js`: what each agent does
- `app/core/cases.js`: test answers; never upload this to Meko
- `server.js`: the local server

## Putting a demo online

By default the server answers only on this computer. To host a public demo, set these on the host, never in the code:

| Setting | Value |
|---|---|
| `PUBLIC_HOST` | The demo's address, without `https://` |
| `MEKO_API_KEY` | Your Meko key |
| `MEKO_BILLING_KEY` | Optional: the billing agent's own Meko key |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Your Gemini key and model |

Each visitor then gets a separate session. Their approvals go to `meko_default_datapack`, not the demo datapacks. Daily limits are in `server/public.js`. The counts restart when the server restarts, so also watch your usage pages.
