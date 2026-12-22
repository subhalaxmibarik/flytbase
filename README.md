# Nightjar, a drone security analyst you can question

Docked drones watch a property. A team of six agents turns what they see into alerts, and every alert can say **why it was raised, what it was based on, and what that evidence does not prove**.

Static front end (vanilla ES modules, no build step) plus two optional Netlify Functions. Everything below works without an API key.

![Overview](docs/screen-overview.png)

## Run it

```
npm install
npm run dev      # http://localhost:8888  (Node 20.6+)
npm test         # 576 tests, node:test, no framework
npm run eval:heldout -- <manifests> <model.onnx>   # held-out thermal eval on a local HIT-UAV clone (see docs/EVALUATION.md)
npm run eval     # re-measure the shipped detector (needs ffmpeg and the dev dependencies)
npm run bench    # how build() scales (add frame counts: npm run bench -- 1000 10000)
```

## What changed, in one paragraph

The original app was a good replay of a staged night: six rule-based agents, an index, shared rooms. It had four problems a reviewer would hit in the first five minutes. Several of the brief's own example questions returned nothing; the "detector" was a regular expression over hand-written text, and the interface never said so; alert scores looked like measured accuracy; and an alert could not be questioned. This version keeps all of that working and fixes those four things. The full audit, with before and after answers, is in **[docs/AUDIT.md](docs/AUDIT.md)**.

## The console

| Page | What it is for |
|---|---|
| **Overview** | Welcome and status, quick actions, five stat cards (drones, active, detections, critical alerts, incidents), what needs attention, one-click scenarios |
| **Live Monitoring** | Camera with boxes, map, timeline, recent detections, active alerts, agent activity, **Run detector on this frame** |
| **Drone Fleet** | Drone cards (status, battery, altitude, location, mission, route), zone coverage, mission log |
| **Security Alerts** | Alert cards with evidence, severity, verification, recommended action and the full lifecycle |
| **Footage Intelligence** | Ask about the night by text or voice; search and filter the frame index |
| **Common Points** | What more than one drone saw, visitors, event log |
| **AI Agent Activity** | The six-agent workflow, each agent's task, input, output and time, **real vs simulated**, measured detector results |
| **Shift Reports** | The night as one printable page |
| **Settings** | Alert rules, team and sharing, voice |

The interface was redesigned as a light, flat console with a fixed left sidebar: see [docs/REDESIGN.md](docs/REDESIGN.md).

![Live](docs/screen-live.png)

## Explainable alerts

Press **Why was this raised?** on any alert. Everything in the drawer is read from what the agents recorded when the alert was raised (`public/engine/explain.js`, a pure function with tests). Nothing is generated afterwards.

- **What / where / when**, in plain words, with the incident ID (`INC-8E2`, stable across reloads)
- **How well it is backed up**: corroborated by two drones, confirmed by telemetry, held across frames, or *single sighting, needs more evidence* together with the next step that would confirm it
- **Rule score**, labelled as a rule score. It is a starting value for the rule plus small bumps for extra frames and drones. It is not an accuracy, and the drawer says so
- **Why**: each reason code from the Verifier as a sentence, quoting the *current* thresholds
- **What each agent did**, and where its input came from
- **History** of the same visitor, **evidence** frames with their source, **what to do**
- **What this does not prove**: scripted descriptions and stored boxes are called what they are

Alerts have a lifecycle: **Open, Acknowledged, Resolved, False positive**. A false positive takes a reason and can also trust the visitor so the same alert stops coming back. All of it is shared with the team.

## The agents

![Architecture](docs/architecture.png)

```
frame -> Detector -> Identifier -> Movement -> Verifier -> Master -> Output
```

They run as rules on every frame. Each returns structured JSON (`f.trace`, shown on the AI Agent Activity page and downloadable). With an API key the page also asks a model for the same shape, one call per agent; if a call fails the agent hands over its rule report.

The Detector keeps two kinds of evidence apart, **words** (a description) and **boxes** (a detector), and reports when they disagree. For example, at 00:01 the description names one person and the stored boxes show two, and it says so.

## What is real and what is simulated

| Part | Status | Detail |
|---|---|---|
| Object detection, day clips | Partly real | YOLOX-s ran offline; the boxes are stored, not computed on playback. No scores were kept, so none are shown |
| Object detection, night stills | Dataset labels | Human annotations from HIT-UAV, not a model output |
| Object detection on demand | **Real** | YOLOX-tiny (Apache-2.0) in your browser through onnxruntime-web. Model and runtime are served from this site. Scores are the model's own |
| Uploaded photo or video | **Real**, if it loads | YOLOX-tiny on each sampled frame. With an API key a vision model also writes a caption. If the model fails to load the page says so and falls back to motion only |
| Frame descriptions | Simulated | The recorded watch and the scenarios use hand-written text next to the pictures |
| Plates and clothing | Rules on text | Pattern matching on the description. No plate reader, no face recognition |
| Tracking and dwell | Rules | From frame times and zones, not from video tracking |
| Verification, alert score | Rules | See above |
| Wording and second opinions | Model, optional | Needs a key on the server |
| Real-time | **No** | It replays recorded frames. Nothing reads a live drone feed |

Where the input to a decision is simulated, the interface says so on the alert, in the drawer and on the AI Agent Activity page.

### The same thing, split four ways

| | What |
|---|---|
| **Implemented and tested** | `/api/ai` limits (origin, size, validation, per-IP/room/global quotas, call and token caps, kill switch); structured-claims grounding that rejects model answers with unverifiable claims; incident-level Master context (history, second-drone corroboration, escalation); owner-only member removal; shared store with compare-and-swap; index-assisted search with OR, negation, several zones/drones and "together" (checked against a full scan and a random-query oracle); second-drone contradiction versus corroboration in the Master; lazy per-frame traces (about 25% less memory); media and deadline checks and a per-address ceiling on `/api/ai` (against a fake provider only); six-agent rule engine with eight-field JSON per agent; Master assessment (nothing detected, object detected, insufficient evidence, suspicious behaviour, threat confirmed) with conflicts, evidence quality and rule-locked critical alerts; indexed cross-drone identity; incremental builder; fuzzy search with evidence rows; signed-token roles for shared watches; decision timeline |
| **Simulated** | Frame descriptions, telemetry, times and zones of the recorded watch and scenarios; stored day boxes (YOLOX-s, run offline); plates and clothing (read from text) |
| **Experimental** | Reading grey thermal pictures both ways and keeping the better (low measured accuracy, see above); the polarity idea itself rests on one dataset |
| **Model inference** | YOLOX-tiny in the browser; optional language-model wording and second opinions through `/api/ai`. A model opinion is recorded and shown beside the rule result and never changes an alert |
| **Proposed, not built** | A thermal-trained detector or tiling (`docs/EVALUATION.md`); real user authentication (`docs/SECURITY.md`); colour-palette thermal handling; server-side builder and per-site partitioning for fleet scale; plate reader and appearance embeddings; live drone ingest |

## The detector, measured

Run with `npm run eval`; results go to `public/models/eval.json` and are shown on the AI Agent Activity page. Node CPU, same ONNX graph as the browser. IoU 0.3. The shipped `eval.json` also holds YOLOX-nano's numbers for the comparison below; to reproduce them pass its `.onnx` path as a second argument (the nano model is not in the repo).

| Pictures | Model | Score | Recall | Precision |
|---|---|---|---|---|
| Day clip frames, people and vehicles, vs YOLOX-s (agreement, not accuracy) | tiny | 0.3 | 58% | 98% |
| Day clip frames, people only | tiny | 0.3 | 73% | 100% |
| Night thermal stills, people and vehicles, vs human labels, before the polarity rule | tiny | 0.3 | 6% | 11% |
| Night thermal stills, people and vehicles, polarity rule (grey pictures inverted first), **the 20 stills it was tuned on (in-sample)** | tiny | 0.3 | 47% | 94% |
| **Held-out**: HIT-UAV test split, 579 pictures, **people only**, inverted | tiny | 0.3 | **9%** | 67% |
| Held-out, same, bigger model (measured, not shipped) | s | 0.3 | 17% | 79% |
| Held-out, black-hot rendering, invert-every-picture rule | tiny | 0.3 | 0.7% | 24% |
| Held-out, black-hot rendering, read both ways (now the default, **experimental**) | tiny | 0.3 | 9% | 61% |
| Night thermal stills, people and vehicles, shipped pipeline | tiny | 0.15 | 53% | 67% |

What this means, plainly:

- COCO-trained YOLOX finds people from the side or at an angle reasonably well. It **misses most cars seen from straight above**, which is how the day clips are shot.
- On 80 m thermal stills it was **very poor** (6% of people found). Inverting grey pictures lifted that to 48% of people on those 20 stills, but that rule was **tuned on the same 20 stills it is scored on**. On 579 held-out pictures from the same dataset the figure is **9% (tiny) and 17% (s)**: the detector is limited by object size (median person 14 px) and is not a usable thermal people detector. Grey pictures are now read both ways and the better reading is kept (**experimental**, twice the inference); colour palettes are not handled and fail. Cars seen from 80 m are still missed (0 of 3, and 3 boxes is too few to measure). Crowded group frames are still missed. Full tables, false positives and negatives, the models tried (YOLOX tiny, s, m), tiling and contrast variants, and what a real fix needs are in [`docs/EVALUATION.md`](docs/EVALUATION.md). The app keeps the stored human labels for those frames and shows the live detector next to them so the gap is visible.
- I shipped tiny (20 MB, about 0.25 to 0.5 s per frame in headless Chrome) rather than nano (3.7 MB, 16 ms), because nano's day recall was 33% against tiny's 58%. First use downloads the model once and the browser caches it.

## Scenarios

The Overview page has one-click scripts for the brief's seven cases (loiter at the gate, fence climb, a blue Ford F150 entering repeatedly, after-hours group, fire or smoke, low battery, intruder on the docking pad) and three **controls that must stay quiet** (a courier by day, a fox at night, parked cars). Each states which alert it should raise, and after it plays the page says whether the rules did. They are simulated input, they are tested (`tests/scenarios.test.mjs`), and they play after the recorded night, so the rest of that night appears too.

## Ask the index

Questions are answered from the frame index and cite the frames used. Supported: object, zone and time-window filters ("between 11 PM and 1 AM"), counts and repeats ("how many times did a person visit the main gate", "which vehicle entered twice"), alerts after midnight, common points, and what to do now. When nothing matches, it says what was asked and what the index holds, instead of guessing.

## Scale

`node --expose-gc scripts/bench.mjs` (details and caveats in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md)). Synthetic frames, one Node process on a 2-core container, all six agents plus index and alerts:

| Frames | Build all | Add 1 frame | Search | Heap |
|---|---|---|---|---|
| 1,000 | 50 ms | 83 µs | 5 ms | 17 MB |
| 10,000 | 0.53 s | 14 µs | 17 ms | 74 MB |
| 40,000 | 1.2 s | 51 µs | 360 ms* | 293 MB |
| 100,000 | 3.1 s (2.5 to 4.6 s across runs) | 45 µs | 103 ms* | 560 to 800 MB |

\* first search call, includes building the spelling vocabulary and a GC pause; noisy.

The build is now incremental (`createBuilder().push()`, `sync()`), and the Identifier compares a sighting with recently seen entities and a plate map instead of all of history. 100,000 frames used to take about 80 s; the output is identical (compared on 37, 500 and 5,000 frames, and by tests). Phase E did not make the build faster (run side by side it is about the same as Phase D). The search index only helps selective queries (a time window or a rare word: about 15 ms down to 0); common-term queries cost the same as a scan. What is left: memory is about 5.5 KB per frame because every frame keeps its explanation trace, and the 24 h identity window means a visitor returning after a day is a new entity unless the plate matches.

This is still a **replay engine for a property-sized watch**, not a fleet backend. I added no Redis, Kafka or database: the numbers above show no need. At fleet scale you would partition by site and move the builder to a server; that is not built. The functions log one JSON line per request (task, provider, model, outcome, milliseconds; never prompts, pictures or keys).

## Limits worth knowing

- The footage is real, but the watch is staged: times, zones, telemetry and descriptions were written to match each shot. The footage is also from different places.
- Alerts always come from rules. "Detections" on the Overview page counts objects the Detector agent named; most come from scripted text or stored boxes.
- Shared watches use server-signed tokens and three roles (owner, editor, view-only), but these are links, not user accounts. See [`docs/SECURITY.md`](docs/SECURITY.md) for what is and is not protected.
- The model IDs in `netlify/functions/ai.mjs` were not verified in this session. If a call fails the page falls back to the rule output and says so.
- Uploaded photos, video frames and sound stay on the device and last until reload. Typed frames can be shared.
- Anyone holding an editor link can edit; there is no login, only bearer links. The owner can remove a person (revokes that token), but they can rejoin with an unrevoked invite.
- Optional server settings (all in [`docs/SECURITY.md`](docs/SECURITY.md)): `NIGHTJAR_SECRET` (>= 32 chars, signs room tokens), `AI_DISABLED`, `AI_IP_DAILY` (100), `AI_ROOM_DAILY` (400), `AI_GLOBAL_DAILY` (1500), `AI_MAX_CALLS` (3), `AI_MAX_TOKENS` (1200), `AI_AUTH=room`.

## Not done, on purpose

Authentication and roles, a message queue, a vector database, live video ingestion, fine-tuning a detector, and changing the stack. Each is a real next step; none would make this prototype more correct today.

## Future work, if this became a product

- Train or fine-tune a detector on nadir and thermal footage; measure on a held-out set with human labels for both day and night.
- Replace text-derived identity with a plate reader and appearance embeddings, then re-measure the false-link rate.
- Calibrate the alert score against reviewed outcomes (the new false-positive reasons are the training signal).
- Real telemetry ingestion and the incremental server pipeline above.

## Add your API key (optional)

Open `netlify/keys.mjs` and paste a key between the quotes. One is enough; Gemini is recommended.

```js
export const KEYS = { gemini: 'paste-here', groq: '', openrouter: '' };
```

That file runs on the server. Visitors never receive it. Keep the repository **private**. Alternatively leave the file empty and set `GEMINI_API_KEY`, `GROQ_API_KEY` or `OPENROUTER_API_KEY` as Netlify environment variables.

## Deploy to Netlify

Push to a **private** GitHub repository and import it in Netlify; `netlify.toml` has the settings. Or `npx netlify-cli deploy --prod`. Dragging only `public/` works but leaves out the functions. The detector needs nothing extra: the model, the WASM runtime and the headers are all in the repo (`public/models`, `public/vendor`).

## Files

```
netlify.toml                  publish folder, functions, cache headers for models and runtime
netlify/functions/ai.mjs      /api/ai: agents, summary, Q&A, captions, sound (+ JSON log)
netlify/functions/room.mjs    /api/room: shared watch, server-issued tokens and roles (+ JSON log)
netlify/auth.mjs              HMAC-signed member and invite tokens
public/engine/agents/         the six agents
public/engine/evidence.js     where each detection came from; box matching; boxes to text
public/engine/explain.js      "why was this raised", a pure function
public/engine/trace.js        each agent's report as JSON (eight-field envelope)
public/engine/assess.js       the Master's reading: levels, conflicts, evidence quality, model-opinion check
public/engine/entity-index.js plate map and recent-entity windows for the Identifier
public/engine/query.js        spelling, synonyms, drone and relative-time understanding for search
public/engine/yolox.js        YOLOX pre and post-processing in plain JS (tested)
public/engine/scenarios.js    the seven scenarios and three controls
public/engine/analyst.js      search, summary and Q&A without AI
public/engine/engine.js       runs the team over every frame, builds the index
public/engine/core.js         rules, incident IDs, verification
public/engine/room.js         rules for shared changes, alert lifecycle
public/js/detector.js         onnxruntime-web wrapper, loads on first use, fails loudly
public/js/main.js             state, views, rendering, events
public/models/                yolox_tiny.onnx, eval.json
public/vendor/ort/            onnxruntime-web 1.22 (WASM, single thread)
scripts/eval-detector.mjs     measures the shipped detector pipeline against stored boxes and human labels
scripts/eval-thermal.mjs      compares models and pre-processing on the labelled night stills
scripts/bench.mjs             scale benchmark
docs/                         AUDIT, EVALUATION, ARCHITECTURE, BENCHMARKS, SECURITY, diagram, screenshots
tests/                        engine, agents, explain, scenarios, YOLOX, functions
```

## Footage and credits

Real footage, cropped and re-encoded from open datasets, shown as one site.

- Day clips: Intel sample-videos, CC BY 4.0
- Night thermal stills: HIT-UAV, Suo et al., CC BY 4.0
- Aerial photos and map: OpenDroneMap Aukerman, CC0
- Stored day boxes: YOLOX-s (Apache 2.0), run ahead of time. Night boxes: the dataset's labels
- In-browser detector: YOLOX-tiny (Apache 2.0, Megvii), onnxruntime-web (MIT)
- Typeface: Manrope, SIL Open Font License 1.1
