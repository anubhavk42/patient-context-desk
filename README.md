# Patient Context Desk

A prototype where three agents share made-up patient records, and each agent opens only the datapacks it is allowed to.

**Synthetic data. Not for clinical use.** The project's pharmacist checked the medicine rules on 28 December 2026. They cover only a few examples and are not a full interaction checker.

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
npm run setup:gemini   # optional: lets Gemini write summaries
npm start
```

Keys are saved in `.env` on your computer. Git ignores that file. Never share it.

Open http://localhost:3000. Run the tests with `npm test`.

## How it uses Meko

| Meko feature | Use |
|---|---|
| Datapacks | clinical, pharmacy, billing |
| Knowledge base | One file per patient in each datapack |
| Memory | Alerts a pharmacist approved |
| Conversations | What each agent was asked, answered and why |
| Token tracking | Gemini tokens used for each answer |

## What Gemini does

Eleven fixed rules decide every medicine alert. Gemini never does. It writes the pre-visit summary, explains alerts, and lets the billing agent choose which datapack to ask for. The gateway can still refuse.

Each draft is checked before it is shown. If it contains a number or a recognised medicine that is not in the record, gives advice, or leaves out a medicine, the app shows the record instead. The check cannot catch every mistake in wording.

## Measuring shared memory

`npm run measure` compares the app with and without shared memory and saves `results.json`. A script plays the pharmacist and approves 11 planted alerts. A new session then meets the same 11 changes. It also compares Gemini's input tokens when it gets one patient's record and approved alerts, or every file and the full approval log. Its test memories go to `meko_default_datapack`, not to the demo datapacks.

## Files

- `app/core/gateway.js`: the access list and audit log
- `app/core/store.js`: keeps data in memory when Meko is not used
- `server/meko.js`: the Meko connection
- `server/gemini.js`: the Gemini connection
- `app/core/writer.js`: Gemini's instructions and the check on its drafts
- `meko-files/`: the made-up patient files to upload
- `app/core/rules.js`: the medicine rules
- `app/core/service.js`: what each agent does
- `app/core/cases.js`: test answers; never upload this to Meko
- `server.js`: the local server

## Putting a demo online

By default the server answers only on this computer. To host a public demo, set these on the host, never in the code:

| Setting | Value |
|---|---|
| `PUBLIC_HOST` | The demo's address, without `https://` |
| `MEKO_API_KEY` | Your Meko key |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Your Gemini key and model |

Each visitor then gets a separate session. Their approvals go to `meko_default_datapack`, not the demo datapacks. Daily limits are in `server/public.js`. The counts restart when the server restarts, so also watch your usage pages.
