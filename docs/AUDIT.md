# Audit and upgrade notes

This is the Phase 1 audit that came before any change, what it found, what was changed, and what was deliberately left alone. Everything here was run, not read.

## Method

1. Ran the original test suite (**78 of 78 passing**; the old README said 62).
2. Read every engine file, then ran the brief's own example questions against the original engine.
3. Looked for claims the interface made that the code did not support.
4. Fixed in this order: wrong answers, then honesty about evidence, then explainability, then the interface, then scale. Tests were added with each change, so the suite grew from 78 to 155.

The original code is untouched in `nightjar-main/`; this version was built in a copy.

## What the audit found

### Wrong or empty answers (all fixed)

| Question | Original | Now |
|---|---|---|
| "suspicious activities after midnight" | Nothing | Alerts after midnight, citing only frames inside the window |
| "which vehicle entered the property twice" | Nothing | The white hatchback, with both visits |
| "how many times did a person visit the main gate" | Ignored "main gate" | Zone-aware count (a person at the fence is not a gate visit) |
| "what happened between 11 PM and 1 AM" | Ignored the window; missed the 00:01 gate loiter | Summary of that window only, and says so if it is empty |
| "truck events" | Nothing, no explanation | The shipped footage has no truck, so the answer now says what was asked and what the index holds. The brief's blue Ford F150 is demonstrated by a scenario |
| Detector said "1 person" at 00:01 while the overlay drew two boxes | Contradiction hidden | Reported as a conflict between description and boxes |
| Low-battery alert at 18% while the drone was already returning to dock | Same urgency as a drone about to fall | Low severity, different action ("watch the return, hold the next launch"). At or below 10% it is critical. The old test expecting exactly one alert was kept green by lowering severity, not by suppressing the alert |

### Claims the code did not support (fixed or disclosed)

- **The "detector" was a regular expression over hand-written text.** The boxes were precomputed offline. Nothing in the app said so. Now every object carries its source, the Agents view has a real-versus-simulated table, and there is a real detector (below).
- **"% sure" looked like a measured accuracy.** It is a starting value per rule plus bumps. Renamed **rule score**, defined in the UI and in the explanation drawer. A confidence is carried only where a model produced one; stored boxes have no scores and show none.
- **Alerts could not be questioned.** Now they can (`explain()`).
- **No false-positive path.** Only Resolve existed. Added Acknowledge, False positive with a reason, and trust-the-visitor.
- **Not fixed:** the model IDs in `ai.mjs` (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `qwen3.8-27b`) could not be verified in this environment. The page falls back to rule output when a call fails, and says so.

## What was added

| Brief section | Change |
|---|---|
| 2 Multi-agent architecture | The six agents already existed and were kept. Each now returns structured JSON (`f.trace`); the Detector separates words from boxes and reports conflicts |
| 3 Computer vision | YOLOX-tiny in the browser (onnxruntime-web, WASM). Run on any frame, with live boxes and scores drawn next to the stored ones and an agreement count. Also run on every uploaded photo or video frame. If it fails to load the page says so and falls back |
| 4 Frame index and search | Time windows, counts, repeats and zone-aware visits; honest no-match message |
| 5 Alerts | Stable incident IDs, verification levels, rule score, lifecycle (open, acknowledged, resolved, false positive) |
| 6 Multi-drone | Already present (common points, one memory). Added a mission log per drone and route/altitude on the drone card |
| 7 Dashboard | Console with Overview stat cards. The long marketing-style scroll was replaced; every renderer was kept. Later redesigned as a light console with a fixed left sidebar and nine pages: see `REDESIGN.md` |
| 8 Explainable AI | `explain()` and the "Why was this raised?" drawer; AI Agent Activity page with per-agent JSON; real-versus-simulated table |
| 9 Tests | 78 to 155 tests, including a scenario library with controls that must stay quiet |
| 10 Scalability | Measured benchmark, three quadratic scans removed, written scale-out path, structured logs in both functions |

## Decisions

**Which detector.** The options were a Python server model (breaks "stay deployable on Netlify" and adds a runtime), a cloud vision model (needs a key, cannot give boxes or scores reliably), or an ONNX model in the browser. Browser ONNX keeps the key out of the front end, needs no server, and lets a reviewer open the link and press a button. YOLOX is Apache-2.0 and has a documented ONNX export.

**Nano or tiny.** Nano is 3.7 MB and 16 ms; tiny is 20 MB and 37 ms (server CPU). Day-clip recall at score 0.3 was 33% for nano and 58% for tiny; the cost of tiny is one 20 MB download, cached. Tiny shipped.

**Why the numbers look poor on some footage.** The day clips are shot looking straight down, and the detector was trained on COCO, which is mostly side views. It misses cars from above. The thermal stills are taken from 80 m, where a person is a few pixels. These are findings about the footage, and they are reported, not tuned away.

**What the day numbers mean.** The stored day boxes come from a larger model, YOLOX-s, so day recall and precision measure *agreement with a bigger model*, not accuracy. Only the night numbers are against human labels.

**Scores for stored boxes.** None were kept when they were computed. The interface shows none rather than invent one.

**What was not built, and why.** Authentication and roles, a message queue, a vector database, live video ingestion. Each adds moving parts with no way to verify them here and no effect on correctness today. See README, "Scale", for the order in which they would be needed.

## Detector evaluation

Method: for each stored box set, run the model on the picture the box was made for (video frames extracted with ffmpeg at the exact timestamps; stills as shipped), match one-to-one by IoU 0.3 within the same class group (person, vehicle, animal), and count. Pipeline checked against the official YOLOX `dog.jpg` (dog 0.85, bicycle 0.82, car 0.82) before measuring.

Full table: `public/models/eval.json`, shown on the AI Agent Activity page. Summary for the shipped model, score 0.3 and 0.15:

| Pictures | Classes | 0.3 recall / precision | 0.15 recall / precision |
|---|---|---|---|
| Day clips (vs YOLOX-s), 58 frames | people and vehicles | 58% / 98% | 71% / 96% |
| Day clips | people only | 73% / 100% | 84% / 94% |
| Night stills (vs human labels), 20 images, before Phase D | people and vehicles | 6% / 11% | 24% / 17% |
| Night stills, after the polarity rule (Phase D) | people and vehicles | 47% / 94% | 53% / 67% |
| Night stills, before Phase D | people only | 6% / 50% | 26% / 40% |
| Night stills, after the polarity rule | people only | 48% / 94% | 58% / 75% |

The sample is small (58 and 20 frames from a handful of clips and stills). Treat these as indicative, not as a benchmark.

## Bugs found while testing my own changes

- Query "events." kept its full stop in the search words: strip trailing punctuation.
- "after midnight" cited frames before midnight: cite only frames inside the window.
- YOLOX decoded only the classes the app keeps, so a chair could become a "person": take the argmax over all 80 classes, then filter.
- The model reported birds on thermal pictures that contain none: birds are not a kept class.
- The first detector evaluation (on poster images) showed 15% recall, which was a flaw in the evaluation (stored boxes are for the video time, not the poster time), not in the model. Rewrote it to use real frames at the stored timestamps.
- Scenario attribution: playing a scenario moves the playhead past the end of the recorded night, so the page first blamed the scenario for alerts the recorded night was about to raise. It now lists only alerts containing the scenario's own frames.
- Opening `/#fleet` scrolled to the element with that id and hid the page title: views now use `#/fleet`.
- Uploading the ten-person thermal group picture: YOLOX-tiny returned one "Person" at 36% and one "Sheep" at 41%, very likely a mislabelled person. The text extractor had no word for sheep or horse, so the Detector agent silently ignored a box the overlay was drawing. Added both, and an unexplained animal box is now reported as a conflict like people and vehicles. The mislabel itself is the model's, and is left visible on purpose.
- A fixed mobile tab bar inside a blurred nav bar was trapped by it (`backdrop-filter` creates a containing block). The redesign removed the blurred bar; the mobile menu is a drawer outside the top bar.

## Verified

- Tests: `npm test`, 159 passing, 0 failing (155 plus four added by the second audit below).
- Headless Chrome, all nine pages at 1440, 1024, 768 and 390 px: no console errors, no horizontal overflow. Interaction run after the redesign: 47 checks, 0 failing (`REDESIGN.md`).
- Interaction run in headless Chrome: scenario, alert, "why" drawer, false positive with reason, Closed tab, live detector on the 00:01 thermal still (1 box at 31%, 0 of the 2 labelled people matched), photo upload through the detector.

## Not verified

- **The deployed site.** This work was done in a separate copy and has not been deployed. The assignment link was not touched.
- **The model IDs** for the optional cloud AI.
- **Browsers other than headless Chrome**, including Safari WASM, and real phone hardware.
- **Voice features**, unchanged from the original and not re-tested.

## Second audit (repo only)

Run against the repository, not the deployed site (the deployed site is behind a Netlify login and could not be opened). Everything below was executed locally.

### Found and fixed

| Finding | Evidence | Fix |
|---|---|---|
| AI wording replaced the rule answer with no check | A mocked model reply "A red truck entered at 02:00" was shown for an 11 PM to 1 AM question | `grounded()` rejects wording that names a time, vehicle, animal or colour that is not in the footage, the question or the rule answer. The rule answer is shown with a note. Without a rule match the model must also cite a real frame |
| "which drone saw the van" returned the battery answer | Any question containing "drone" went to the telemetry reply | Telemetry now needs battery, altitude, telemetry, charge, or "drone" with a status word. "Which drone saw X" is answered from the frames that match X |
| "between 25:00 and 99:00" returned 03:05 to 03:14 frames | Hours and minutes were never range-checked | Impossible times are refused with a message |
| A shared room could be grown without limit | 30 requests produced 600 keys in each of four maps, 438 KB | Ceilings per collection and 150 KB per document; extra changes are refused |
| Any string accepted as an AI triage verdict | "Definitely real" would be displayed | Only the three allowed verdicts are accepted, otherwise the rule triage is used |
| Raw WASM error shown when the detector files fail to load | Blocked the model in the browser | Plain message |

### Found and not fixed (status after Phase D)

Phase D (below) addressed the first four. The original wording is kept so the history is honest.

- ~~**Night detection is not usable.** 6% recall and 11% precision at score 0.3 on 20 thermal stills.~~ **Improved, not solved.** A polarity rule lifts person recall to 48% at 94% precision on the same stills (tuned on that set; see `docs/EVALUATION.md`). Cars remain at 0 of 3. A thermal-trained model is still the real fix and could not be tested here.
- ~~**Build time is superlinear above about 20,000 frames.**~~ **Fixed.** 100,000 frames build in 2.5 s (was about 80 s). See `docs/BENCHMARKS.md`.
- ~~**The language model narrates; it does not decide; a disagreement is not shown.**~~ **Changed.** The model's opinion is recorded and shown beside the rule result, with a warning when it disagrees; critical alerts can never be dismissed by it (tested).
- ~~**Rooms have no authentication.**~~ **Replaced with server-issued signed tokens and roles.** Still not user accounts; see `docs/SECURITY.md`.
- ~~**Search matches exact words.**~~ **Fixed:** spelling correction, synonyms, drone and relative-time filters; dates the footage lacks are refused.
- `grounded()` is a check on words, not on truth. It catches invented subjects and times, not every wrong sentence.

## Phase D: verification and technical improvement

Start state verified, not assumed: tree clean at `de479a6`, 159/159 tests, nine pages loading. **The deployed Netlify site is private and could not be opened, so it was not compared with the repo.**

Found while verifying Phase D itself (each has a test):
- `main.js` declared `sync` twice after the engine change: the page would not have loaded. Unit tests cannot see this; a browser run did.
- "No person or vehicle in view" created a Vehicle entity: negation only covered the first word of an "or" list.
- The Master's confidence used 0 to 100 while other agents used 0 to 1.
- My own first stored-evaluation tests passed vacuously (wrong JSON keys). Rewritten to check real numbers.
- A new CSS class `.lvl` collided with an existing meter class and rendered an empty bar.

| Phase | Result | Where |
|---|---|---|
| Thermal detection | 6% to 48% person recall at 94% precision, tuned on the test set; cars unmeasurable | `docs/EVALUATION.md` |
| Agent contract | Every agent returns agent, task, input, findings, confidence, frames, reasoning, action | `public/engine/trace.js` |
| Master | Five levels (nothing detected, object detected, insufficient evidence, suspicious behaviour, threat confirmed); conflicts listed; critical locked | `public/engine/assess.js` |
| Identity | Indexed candidates, 24 h window, per-frame claim set; same person on two drones is one entity and one alert; two people never merged; one person never in two zones in one minute | `entity-index.js`, `agents/identifier.js` |
| Duplicate incidents | Not a separate mechanism: same entity gives one alert naming both drones. **Known gap:** a caption like "Two people: red jacket and blue jacket" yields a "People" aggregate plus two persons, so three alerts. I did not add merging by zone and time because it changes alert behaviour and no data here shows how often it happens. | tests `identity: ...` |
| Scale | Incremental builder, 100k frames in 2.5 s | `docs/BENCHMARKS.md` |
| Search | Typos, synonyms, drone numbers, relative time, honest refusals, evidence rows | `public/engine/query.js`, `analyst.js` |
| Room security | Signed tokens, roles, revoke, validation | `docs/SECURITY.md` |
| Explainability | Master decision, conflicts, decision timeline, model vs rule labels | Alerts drawer, Agents page |


---

## Phase E: final engineering hardening and validation

Method: every claim in the earlier docs was re-checked against code and a run, not against the docs. Test count at the end of this phase is in the README.

### Verified implementation summary
| Claim from earlier docs | Result |
|---|---|
| Six agents, 8-field JSON, Master levels, locked critical rules | **Verified** in code and tests. Still rule-based; the language model never raises or dismisses an alert |
| Indexed identity, incremental build | **Verified**, output identical to the Phase D engine on a 3,000-frame watch. **Build speed is not better than Phase D** (see `docs/BENCHMARKS.md`) |
| "Search is indexed" | **Partly.** True and tested-equal to the scan, but it helps only selective queries |
| `/api/ai` was safe | **Not true as written.** It had no per-caller limit, no body cap and no output cap. Fixed (below) |
| Shared-room tokens are signed | **Verified.** There was no per-person revoke and the signing secret was generated per instance. Fixed |
| "About half the people on 80 m stills are found" | **True only for the 20 tuned stills.** On 579 held-out pictures: 9% (tiny), 17% (s). The README number was optimistic |
| Earlier note that people look "darker than ground" in 108 val pictures | **Wrong.** That count was driven by vehicles. For people: 10 val, 17 test. Retracted |
| Alerts are explainable | **Verified**, and extended with incident context (history, second-drone corroboration, escalation) |

### What changed in Phase E, why, and how it was tested
1. **`/api/ai` secured** (`netlify/functions/ai.mjs`, `netlify/quota.mjs`, `netlify/store.mjs`): same-origin and content-type checks, 2 MB body cap, field validation, member-token identification, per-IP / per-room / global daily quotas (compare-and-swap, fail closed; IPs HMAC-hashed, never stored raw), at most 3 provider calls and a clamped output-token cap per request, vision/audio cost 3, kill switch `AI_DISABLED`. 16 tests in `tests/ai-security.test.mjs`. **Not tested against a live provider: no keys were available**, so the token cap is untested end to end.
2. **Grounded AI answers** (`public/engine/grounding.js`): the model must return structured `claims` (frame, object, drone, time, zone, entity, rule, action). Each claim is checked against engine state and the prose must be covered by the claims; **one failed claim rejects the whole answer** and the page shows the rule answer plus a plain reason. Triage actions are checked the same way. Problem codes: unknown_frame, bad_time, time_mismatch, wrong_drone, zone_mismatch, unknown_zone, unknown_entity, entity_not_in_frame, object_not_in_frame, unknown_rule, rule_not_supported, action_without_incident, action_not_supported, uncovered_*, no_claims, too_long. 22 tests, plus a browser check where a mocked model invented a "red helicopter" and F9999 and both were refused. Limits: this stops invented *facts about the watch*; it does not judge whether a true statement is a good inference.
3. **Incident-level Master reasoning** (`assess.js: incidentContext`): prior visits, earlier alerts, second-drone corroboration, escalation of the same party (low to higher severity). A second drone can lift weak evidence; an escalating high-severity alert with no contested findings can become *threat confirmed*. All rule-based. Seven new tests.
4. **Search reliability** (`analyst.js`): spelling on the question text with a vocabulary that grows with the watch, STOP verbs and common words, a fixed `return(ed)` pattern, per-candidate answers with a clarification question when "the same vehicle" is ambiguous, person/vehicle filtering in common-point answers, zone-aware visit counts. Found by running the eight questions against a two-drone fixture whose expected answers were written by hand first; six real bugs were found that way (listed in git history of `analyst.js`).
5. **Room security** (`room.js`, `main.js`): owner-only `kick` (revokes one person's token, cannot kick self or owner), shared storage with compare-and-swap writes (24 concurrent edits tested), signing secret from `NIGHTJAR_SECRET` (>= 32 chars) or generated once and stored. **A removed person can rejoin with an unrevoked invite link**; rotate links to stop that. This is pseudonymous link authorization, not authentication; see `docs/SECURITY.md`.
6. **Thermal validation**: see `docs/EVALUATION.md`, "Phase E". Held-out HIT-UAV test split (579 pictures), results generated by script, input format ablation, synthetic black-hot and palette renderings. The polarity step is now "read both ways, keep the better" and is **experimental**.

### Search reliability: the eight required questions
Run on the hand-written two-drone watch (`tests/searchfix.mjs`). Expected answers were written before the fixes; the tests assert them exactly (`tests/search-reliability.test.mjs`, Q1 to Q8).

| Question | Actual answer (abridged) | Frames linked |
|---|---|---|
| which drone observed the blue vehicle | Drone 1: 2 frames (A01 12:00, A05 17:40, garage) | A01, A05 |
| did the same vehicle return | 2 candidates, 1 came back: Blue Ford F150 came back (12:00, 17:40); Grey sedan did not. Asks which one was meant | A01, A05, and the sedan frame |
| which person was seen near the gate | Courier, 12:30 to 12:33; hooded person, 23:58 (fence-only person excluded) | 3 |
| did two drones observe the same person | Hooded person (Drone 1 gate 23:58, Drone 2 fence 00:10, *different place*); courier (both at the gate). States the match is by description, not face or plate | 4 |
| show activity during the last two hours | 2 frames (02:30, 03:40); states the window is the last 2 h *of the replay* (01:40 to 03:40), not the wall clock | 2 |
| which vehicles appeared after midnight | Grey sedan, 00:20 | 1 |
| show all repeated visits | Blue Ford F150 (2), hooded person (2); single visits left out | 4 |
| what happened near the perimeter fence | 4 fence frames only, with times | 4 |

Also tested: typos (fixed and shown to the user), synonyms (pedestrian, entrance, boundary, automobile), object + colour + zone + time together, "yesterday" refused (the footage has no dates), open questions ("show me stuff") get a clarification, a nonexistent vehicle gets "nothing", and every answer's frames exist at the stated time and drone. **These results are on one hand-written fixture of about a dozen frames. They show the logic is right; they are not a measured accuracy on real operator questions.**

### Remaining limitations (all of them)
- **No push access to GitHub from here**; everything is local commits and a patch. The deployed Netlify site is private and was **never inspected**.
- **Thermal accuracy is low and not independently validated** (person recall 9% tiny / 17% s on the held-out set; cars about 7 to 13%; bicycles 0%). One dataset, one sensor family. Up to 20 of 579 test pictures may overlap the tuned stills. HIT-UAV has almost no real black-hot data (17 test pictures), so black-hot was only tested on a synthetic inversion. Colour palettes fail (F1 below 0.02). Do not present this as a thermal detector.
- Tiling lifts tiny's person recall to 26 to 31% at 4 to 9x the compute; **not shipped**.
- `/api/ai` token cap and quotas are untested against live providers. Quotas depend on Blobs; with the in-memory fallback they reset per instance.
- Room links are bearer links, not accounts; kick is per token; no audit log of who joined.
- Benchmarks are a synthetic replay on a noisy 2-core machine; no real-drone integration; build speed unchanged from Phase D; heap ranged 560 to 800 MB at 100k.
- Search and grounding are tested on small hand-written fixtures.

## Phase F: final validation, AI improvement and production hardening

Refinement, not a rebuild: UI, architecture and working features untouched. The Phase E claims were re-tested, not assumed (`npm test`: 364 tests, all passing; headless Chrome flow: 47/47 checks, nine pages, video, search, Ask, drawer).

### Bugs found by testing the Phase E code (all fixed, each with a test)
| Where | Bug | Effect |
|---|---|---|
| `assess.js` | Any frame from another drone in the zone counted as corroboration, even "gate clear" or a different person | An alert could reach threat confirmed on the strength of a drone that saw nothing, or someone else |
| `assess.js` | No notion of contradiction | A second drone showing an empty zone was invisible to the Master |
| `grounding.js` | "Log only, false alarm" and "no action needed" accepted as actions for critical alerts; prose calling a critical incident harmless passed | A model could talk a critical alert down |
| `grounding.js` | "Ford F150" read as a frame id | A true answer rejected |
| `ai.mjs` | Free room creation multiplied the room budget | Quota bypass by minting rooms |
| `ai.mjs` | No content checks on media, no overall deadline, a key-related 400 treated like bad input | Spend on junk, a hung provider could hold the request, no fallback on a wrong key |
| `ai.mjs`, `keys.mjs` | A key pasted in the repo file overrode the environment variable | Encouraged committing keys; now the environment wins |
| search | "dog or fox" returned nothing ("or" matched inside "Ford"); "gate or fence" used the first zone only; "drone 1 or drone 2" returned one drone; "purple" was spell-corrected to "people"; negation was silently dropped; out-of-order frames broke time parsing | Wrong or empty answers |

### What was added
`tests/master-scenarios.test.mjs` (scenarios A to H; a mutation check against the old `assess.js` failed 6 of 18, so they have teeth), `grounding-required.test.mjs` (the seven required cases), `ai-failure.test.mjs` (17 failure modes against a fake provider), `search-semantics.test.mjs`, `trace-lazy.test.mjs`, `thermal-selection.test.mjs`. Thermal: `scripts/infer-cache.mjs`, `select-thermal.mjs`, `doc-thermal.mjs`, `lib/thermal-lib.mjs`. Lazy traces, contradiction logic and the search rewrite are described in ARCHITECTURE.md; the deployment notes in SECURITY.md; the model comparison in EVALUATION.md.

### Thermal result in one paragraph
Chosen on val, scored once on test: the shipped YOLOX-tiny scores person F1 0.16 on test; the same family at larger size (YOLOX-s, 36 MB) and a lower threshold reaches 0.41 in one pass and 0.53 with 2x2 tiles; cars and bikes stay poor (car recall at most 31%, bike about 0). The app default was **not** changed: the bigger model needs an input-size change, a real-browser latency measurement and a false-alarm check on the app's own footage, none of which was done. A trained detector (fine-tuned on HIT-UAV) is the real fix and was impossible here (no torch, 2 cores, model hosts blocked).

### Limitations that remain (all of them)
- **No push access to GitHub from here**: everything is local commits and a patch. The deployed Netlify site is private and was never inspected.
- **No live provider call was ever made.** `/api/ai` is validated against a fake `fetch` only. Real error bodies, latency, token accounting and `max_tokens` behaviour are unverified. The 22 s default deadline may exceed Netlify's synchronous function limit on your plan (unchecked); lower `AI_DEADLINE_MS` if so.
- The origin check does not bind requests without an `Origin` header; only quotas stop those.
- Room links are bearer links, not accounts; "remove" is per token and an unexpired invite can rejoin; no production authentication.
- Thermal numbers are one dataset, one sensor family, scored against COCO weights never trained on thermal; real black-hot pictures are almost absent from the data (10 val / 17 test). Synthetic palette renderings are not camera output.
- Contradiction is a heuristic (3-minute window, same zone): an empty frame from another drone is weak evidence, and the UI says so. Search and grounding were tested on hand-written fixtures plus a random oracle built from the same generator, so shared blind spots are possible.
- Benchmarks are a synthetic replay on a noisy 2-core machine (30 to 100% run-to-run). The Phase F memory saving is real in A/B runs; build time is not faster.
- (Closed in Phase G, see below.) The new drawer line "Not confirmed by Drone N" was syntax-checked and its data is unit-tested, but I did not exercise it in the browser with a contradicting second drone (the 47-check flow does not create one).

## Phase G: correctness, security and deployment validation
Rules held: no rebuild, no redesign, a change only where a probe reproduced a problem, existing suite first (364 passing at the start; **412 passing at the end**, `npm test`). Nothing below claims a live provider or a real Netlify deployment was tested: neither was.

### Findings
| # | Finding | Class |
|---|---|---|
| 1 | Media checks were magic bytes plus a length: a file with the right first bytes and garbage after it, or cut short, passed and spent quota | **Fixed and tested** (`netlify/media.mjs`, `tests/media-strict.test.mjs`, 12 tests, real ffmpeg/sharp fixtures) |
| 2 | Residual media gaps: a cut on an Ogg page / fragmented-MP4 box / MP3 or AAC frame boundary, live WebM cut inside a cluster, FLAC cut inside audio frames still pass | **Tested but not fixed** (undetectable without decoding; asserted in tests) |
| 3 | A frame from another drone with no detector output, an empty/obscured description or a docked drone counted as a *contradiction* | **Fixed and tested** (`assess.js`, `corroboration-g.test.mjs`) |
| 4 | A frame whose text said "clear" while its detector boxes showed a person counted as a contradiction | **Fixed and tested** |
| 5 | Two drones matched on place and time only ("Person", "White car") gave strong evidence / threat confirmed | **Fixed and tested** (now moderate, with the reason) |
| 6 | Conflict text named drones by id ("Drone d2") | **Fixed**; checked in the browser E2E |
| 7 | Grounding accepted a "harmless" excuse that did not cite the critical frame, and prose such as "I have closed the alert" | **Fixed and tested** (`grounding.js`, `grounding-g.test.mjs`) |
| 8 | A legitimate answer "Drone 2 did not see them" is rejected because a drone named in prose must be backed by a cited claim | **Tested but not fixed** (kept deliberately; the rule answer is shown instead; test documents it) |
| 9 | Search: "not drone 2" left a dangling "not" as a required word and returned "Nothing in the index matches ... not" | **Fixed and tested** (negated drones are now a real filter) |
| 10 | Search: "everything except people" returned nothing ("everything" was a required word) | **Fixed and tested** |
| 11 | Search: a negation that could not be applied (`person not`) quietly fell back to a wider search in the UI filter | **Fixed and tested** (`search()` returns nothing, the answer says what it cannot leave out) |
| 12 | Search: the answer sentence could describe visits/times that its own filters had removed (for example the other drone's 12:33 when asked for drone 1) | **Fixed and tested** (sentence built from the returned frames; checked for every clock time) |
| 13 | Search: the no-match message echoed a reshuffled query ("vehicle person at the main gate") | **Fixed and tested** (says "person and vehicle in the same frame at the main gate") |
| 14 | `AI_DEADLINE_MS` default 22 s may exceed the platform's synchronous limit | **Fixed to a safe default (8 s) and tested; the real site limit is unverified: requires deployment credentials or manual verification** |
| 15 | Live provider calls (Gemini, Groq, OpenRouter) | **Not tested: no keys in this environment; requires deployment credentials or manual verification** |
| 16 | YOLOX-s / tiling as default | **Not adopted**; browser WASM latency measured (docs/EVALUATION.md); default stays tiny |
| 17 | Drawer "Not confirmed by Drone N" and the "neither for nor against" line were never exercised in a browser | **Fixed and tested in a real browser** (`tests/e2e/phase-g.py`) |

### Browser E2E
Real app, headless Chrome, `scripts/dev.mjs`: `tests/e2e/flow.py` 47/47 and `tests/e2e/phase-g.py` 37/37 (all nine pages on desktop and at 390 px with no horizontal overflow, search with negated drone, unknown term and unusable negation, Ask with no match, the contradiction scenario built through the UI by adding a Drone 2 frame that shows nothing, the blind-view variant, the corroboration variant, an AI answer that tries to call a critical alert harmless and close it, and 503 / 429 replies from the AI endpoint). The AI endpoint in those last three checks is **mocked in the browser**: they test the page's handling, not a provider. Console errors, page errors, failed requests and HTTP >= 400 were collected; the only ones were the two mocked 503/429 replies on purpose. Not browser-tested: the shared-room flow, voice, photo/video upload to a real provider, touch gestures, Safari/Firefox.

### Remaining limitations
- No GitHub push access from here; the deployed Netlify site is private and was never opened. A deployed 504 or a quota-store problem would not have been seen.
- No live AI provider call has been made; real error bodies, latency and token accounting are unverified.
- The synchronous function limit of the real site is unknown (docs and forum posts conflict, see SECURITY.md).
- Origin validation is a browser control, not authentication; room links are bearer links, not production identity.
- Contradiction remains a heuristic (3-minute window, same zone); a missed detection by another drone is exactly what it cannot rule out, and the UI says so.
- Thermal numbers are still one dataset and COCO weights never trained on thermal; the default detector is weak on small thermal people.
- Search was tested on hand-written fixtures and a seeded random watch with an independent oracle, not on real operator queries.

## Phase G.1: targeted audit (detector vs text, containers, endpoint, lifecycle)
Rules held: no redesign, no refactor, a change only where a probe reproduced a problem. `npm test`: **446 of 446** (412 at the start). Browser flows re-run: `tests/e2e/flow.py` 47/47, `tests/e2e/phase-g.py` 38/38 (headless Chrome against `scripts/dev.mjs`; the AI endpoint was mocked in three of those checks, which test the page, not a provider).

| # | Finding | Class |
|---|---|---|
| 1 | Drone 2 *text says person*, no detector output: already **not** a contradiction (the words count); it was counted as corroboration with no sign it was words only | **Fixed and tested** (labelled "description only"; `tests/evidence-hierarchy.test.mjs`) |
| 2 | Text says person but a detector ran on that frame and boxed none (or only a car): corroboration was silently kept at full strength | **Fixed and tested** (still not a contradiction, capped at moderate, reason shown) |
| 3 | Text says clear but boxes show a person: correct (no contradiction), but the box was invisible to the operator | **Fixed and tested** (listed as "counts neither for nor against") |
| 4 | Text says clear with no detector output was worded as if a detector had missed the person | **Fixed and tested** (says it rests on the description alone, no detector to have missed anything) |
| 5 | Both sources empty / obscured / docked: unreadable, neither for nor against; a detector with zero boxes is not absence | **Tested, no change needed** |
| 6 | WebP: missing final padding, odd length, non-ASCII chunk id, VP8 partition larger than its chunk, zero size, bad VP8L version were all accepted | **Fixed and tested** (`tests/media-containers.test.mjs`) |
| 7 | WAV: RIFF size smaller or larger than the file, junk after data, missing padding, inconsistent fmt (bits, block align, byte rate, unknown tag), partial samples were all accepted | **Fixed and tested** |
| 8 | MP4: `soun` was searched for in the **bytes after moov**, so a video-only file with that text in its payload passed; child boxes were not checked against their parent; empty mdat accepted | **Fixed and tested** |
| 9 | Structure is not decodability: a WAV of constant bytes, a filler mdat or VP8 payload still pass; a cut on a page, box or frame boundary still passes | **Tested but not fixed** (needs a decoder; asserted in tests) |
| 10 | Endpoint: malformed media is a 400 with exactly `{ok, reason, field}`, no provider call, no quota, no key or payload in responses or logs; validators never throw under random corruption | **Tested** (`tests/media-endpoint.test.mjs`; fake provider fetch) |
| 11 | `reconcile()` read "dismiss", "ignore", "harmless", "no threat" as *unsure*, so the refusal note did not appear (nothing was ever applied) | **Fixed and tested** |
| 12 | Lifecycle: viewer, anonymous, forged and other-room tokens change nothing; a role or `by` in the body is ignored; a display name already taken gets an id suffix; a removed editor loses the right at once; no page path from a model result to a status change | **Tested** (`tests/lifecycle-auth.test.mjs`), no change needed |
| 13 | Live Netlify function, a real AI provider, real timeout limit, visitor/room quotas on the deployed store, secrets in deployed assets and logs | **Not tested: requires deployment credentials** (none in this environment; the repo's `keys.mjs` is empty and no provider or Netlify variable exists) |

Display names are chosen by the caller; only the id and role come from the token. The record of *who* changed a status is therefore a label with collision suffixing, not an authenticated identity.

## Phase G.2: final patch review
Final run on this tree: `npm test` **452 of 452**; `tests/e2e/flow.py` 47/47; `tests/e2e/phase-g.py` 38/38 (headless Chrome, local dev server). Not tested: the deployed site, a live provider, the real Netlify timeout (no credentials).
- **Lifecycle test (Fixed and tested).** The old viewer test took its token from a second `setup()`, i.e. a different room, so the refusal could have been a room mismatch. It now uses one room: its own viewer token is accepted for reading (HTTP 200), refused for ack, resolve, false positive, reopen, take, drop and note with `read-only`, and the stored status, owner and notes are byte-identical afterwards. Anonymous, garbage, empty, other-room, owner-of-another-room and signature-cut tokens are tested separately (401, state unchanged). The removed editor's token is tested in the same room with a precondition (it worked before removal). Disabling the viewer check in `room.js` makes these fail; no authorization code changed.
- **Evidence hierarchy (Fixed and tested, wording only).** `reports.detector.objects` is `extract(f.text)`: a regex parse of the description, not detector output. `observe()` already classified it as `text_only`, so no classification changed; the documentation and a code comment that called it a "structured detector report" were wrong and are corrected. Two operator-facing sentences did say "the detector" for something only the description said ("a rule fired, but the detector reports nothing in view", "the detector found a person"); they now say "the description names…" unless boxes exist. Tests prove the objects equal the text parse, ignore boxes, and cannot be read as confirmed whatever their source tag or score.
- **Media (Tested, one test strengthened).** The log-leak check in `media-endpoint` now proves the capture can see log lines (a valid call logs, and its line is clean) and that no parser reason text appears in any line. See `docs/SECURITY.md`: structural validity only, never decoding. A heavyweight decoder is not justified and would not suit a Netlify function.


## Phase G.3: detector-output attribution in `conflictsOf`
- **Root cause.** `conflictsOf(f, r)` decided "was there detector output?" from `r.detector.det`, the agent report's summary (`{source, boxes: <count>}`), instead of the frame's own result `f.det`. The report copy is built from `f.det` so the values agreed in normal use, but the check depended on a derived summary, and a doctored or stale report could change what the operator was told. The benign "person, no rule" sentence likewise read `r.detector.counts` rather than the boxes.
- **A second defect found while testing it.** The "a rule fired, but the description names nothing in view" sentence also fired for the battery rule, which needs nothing in view (it is telemetry). Every low-battery frame showed a false "Verifier vs Detector" disagreement. Battery is now excluded; every other rule behaves as before.
- **Fix.** The sentences now read `f.det`: no `f.det` = "(there is no detector output on this frame)"; `f.det.boxes` empty = "and the detector boxed nothing"; boxes of things that are not a person, vehicle or animal = says so instead of "nothing"; a person box = the sentence is not said and the box-based sentences apply. Evidence hierarchy, `observe()` and critical-alert locking are unchanged.
- **Tests.** `tests/evidence-hierarchy.test.mjs` asserts the exact operator-facing sentences for: no detector output, detector with an empty boxes array, person boxes, description names a person with no boxes, description says clear with a person box, a doctored report not changing the text, and battery not being contested. `tests/e2e/phase-g.py` checks the Agent Activity page shows the description-only wording.
- Results on this tree: `npm test` **459 of 459**; `flow.py` 47/47; `phase-g.py` 40/40.

## Phase G.4: final polish
- **Pluralization.** The "the detector's N box(es) show nothing that counts" sentence used the shared `plural()` helper, which only appends "s" for "box" ("2 boxs"). It now says "1 box shows" / "2 boxes show" / "3 boxes show". The shared helper is unchanged (its other callers are people, vehicles and animals). The evidence table in the alert drawer had the same "1 boxes" slip and was fixed the same way.
- **Incomplete detector results.** A frame whose `f.det` was present but had no usable `boxes` (missing, null, a string, an object, a null or label-less entry, or `det` itself not an object) made `build()` throw: the Detector agent, trace, explain and the corroboration code all read `f.det.boxes` unchecked. No path in the app produces such a frame today (the room `frame` op whitelists its fields, in-browser detection and stored footage always write boxes), so this was a robustness gap, not a seen failure. `detState(f)` in `evidence.js` now separates four states: absent (no detector output), empty (ran, boxed nothing), boxes, and invalid (attached but unusable). Invalid is read as neither a measurement nor an absence: no boxes are used, it never marks the words "disputed", it is not a contradiction by the detector, and the operator is told the result is incomplete rather than that there was no detector output or that it boxed nothing. The Master's severity and lifecycle logic was not touched.
- Results on this tree: `npm test` **466 of 466**; `flow.py` 47/47; `phase-g.py` 40/40.

## Phase G.5: box geometry
- **Root cause.** `detState` (G.4) accepted any entry with a string `label`, so `{ label: 'Person' }` with no geometry counted as a measured person box: it could confirm a party, count toward a group alert and corroborate another drone.
- **Rule.** A box is usable only with a string `label` and `box` = `[x, y, w, h]`: an array of exactly four finite numbers with `w > 0` and `h > 0`. If any entry fails, the whole detector result is *invalid* (incomplete): none of it, including its well-formed entries, is read as a detection or as an absence, and operators are told the result is incomplete. No coordinate range is imposed and no score is required.
- **Why no range.** Checked against every source: live and uploaded YOLOX emit `[x, y, w, h]` fractions with a measured score and already drop non-positive sizes; stored clip boxes and HIT-UAV annotations are fractions with `score: null`, and reach 1.006 at the far edge (373 raw track points, 703 interpolated boxes at 1/16 s, 34 stills, all accepted). Other test fixtures use pixels (`[10, 10, 40, 80]`).
- **Valid data unchanged.** A hash of every alert, frame assessment and detector report for the watch and all 10 shipped scenarios is identical before and after the rule.
- Results on this tree: `npm test` **496 of 496**; `flow.py` 47/47; `phase-g.py` 40/40.

## Phase G.6: absent vs malformed, and blank labels
- **Root cause.** `detState` used `if (!d)`, so `false`, `0` and `''` were classed as "no detector output" instead of malformed. `validBox` accepted `label: ''` and whitespace-only labels because they are still strings.
- **Fix.** Only `undefined` and `null` mean absent (`null` is already how the engine records "no detector" in its own reports, and `attach()` treats it as absent). Anything else that is not a plain object with a usable `boxes` array is invalid, including arrays (even one carrying a `boxes` property). A label must have `label.trim().length > 0`. Labels are still matched to classes exactly: `" Person "` is a structurally valid box of an unknown class and is not a person; nothing is trimmed or guessed. No coordinate range, no required score.
- **Compatibility.** Every label in the 30 stored clips and stills and in live/uploaded YOLOX output is a non-blank, unpadded, known class. Valid-data output (alerts, frame assessments, detector reports of the watch and all 10 shipped scenarios) hashes identically before and after.
- **Left for G.7.** `attach()` still filled any falsy `f.det`; fixed in G.7 below.
- Results on this tree: `npm test` **522 of 522**; `flow.py` 47/47; `phase-g.py` 40/40.

## Phase G.7: attach() consistent with detState()
- **Root cause.** `attach()` skipped a footage frame only when `f.det` was truthy, so `false`, `0` and `''` were silently replaced by the stored detections, while `detState()` calls those values malformed. The frame therefore never showed as invalid.
- **Fix.** `attach()` now fills a frame only when `f.det` is `undefined` or `null` (and the frame has no image and its media is known). Every other value, malformed or valid, is left as it is, by identity.
- **Compatibility.** Normal flow still attaches stored detections to the watch and the scenarios; the output hash for the watch and all 10 shipped scenarios is identical before and after. Uploaded images (which have `image`), live and uploaded YOLOX results and frames with no media or unknown media are untouched.
- Results on this tree: `npm test` **561 of 561**; `flow.py` 47/47; `phase-g.py` 40/40.


## Phase N: internal navigation and button behaviour
- **Audit.** Static: no `<a href>` anchors in the app, no `window.location`, `location.assign`, `window.open`, `history.back/go` or `target=`; every `data-act` has a handler; the only buttons without `data-act` are dialog form submits whose forms call `preventDefault()`. Runtime: every visible control on all 9 pages and inside every dialog was clicked at 1440 px (575 controls) and 390 px (557 controls); none left the origin, reloaded the page, or raised a console error.
- **Root cause 1: no history entries.** `showView()` used `history.replaceState`, so Overview > Live > Fleet > Alerts produced one entry and Back left the app or jumped to an older document. It now uses `pushState` only when the hash differs, and `hashchange` and `popstate` drive Back and Forward. Clicking the page you are on adds no entry.
- **Root cause 2: unknown or empty hash.** An unknown hash was shown as Overview but left in the address bar. `js/route.js` now parses it; an empty or unknown hash is replaced in place with `#/overview` (so Back does not land on it) and unknown ones show "There is no page called ... Showing Overview". Nothing in the hash can name another origin.
- **Root cause 3: silent no-ops.** Ask with an empty question, Run again with no AI provider, Hear report and Voice without speech support, and a read-only link trying to change an alert did nothing visible. Each now says why (a popover message, which also shows above an open dialog).
- **Undo (new).** There was no Undo. `js/undo.js` adds one for the operator's own alert actions that have an exact inverse among the existing ops: acknowledge, resolve, false positive, reopen, take/drop, trust/untrust. It is a 20-entry in-memory stack, shown in the top bar only while there is something to undo, and it refuses with a message if someone else changed that alert since. Not undoable and not offered: notes, rule changes, adding or removing drones, removing people, taking an alert over from someone else. A false-positive dismissal that also trusts visitors takes one Undo per recorded change (trust first, then the status).
- **Netlify paths.** `/overview`, `/live` ... `/settings` redirect (302) to `/#/<page>`. This is in `netlify.toml`, covered by a unit test of the file, and has **not** been exercised on Netlify.
- **Tests.** `tests/route.test.mjs`, `tests/undo.test.mjs`, and `tests/e2e/navigation.py` (109 browser checks: every page, logo, Back/Forward, direct routes, refresh, invalid hashes, named buttons, dialogs, forms, Undo, mobile drawer, and the click-every-control sweeps).
- Results on this tree: `npm test` **576 of 576**; `flow.py` 47/47; `phase-g.py` 40/40; `navigation.py` 109/109.
