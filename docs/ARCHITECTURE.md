# Architecture

```
frame -> Detector -> Identifier -> Movement -> Verifier -> Master -> Output
                         |            |           |          |
                   entity-index    sightings    rules     assess.js
```

`public/engine/engine.js` `createBuilder(rules, trusted).push(frame)` runs the six agents on one frame and appends to shared memory (`entities`, `alerts`, `logs`, indexes). `build()` loops `push`. `sync(prev, frames, n, rules, trusted)` reuses the previous builder when only frames were appended and rebuilds when rules, trusted entities or the frame prefix changed.

## Agent contract
Every agent entry in `frame.trace` has: `agent`, `task`, `input`, `findings`, `confidence`, `confidence_basis`, `frames` (evidence frame ids), `reasoning`, `action`. `confidence` is a number only where something computed it. The Detector's is the model score when there is one; the Master's is the rule score (0 to 1) and `confidence_basis` says it is "not a measured accuracy". Legacy keys are kept so older code and the download still work. Tests assert the fields and that every cited frame exists.

## Master and disagreement (`assess.js`)
- Levels: `nothing_detected`, `object_detected`, `insufficient_evidence`, `suspicious_behaviour`, `threat_confirmed`. A detected person with no rule broken is `object_detected`, not a threat.
- `conflictsOf` lists where agents disagree (description vs boxes, detector vs verifier, repeat vehicle vs new plate). "Detector found a person, verifier found no rule broken" is marked benign.
- Contested non-critical finding: `insufficient_evidence`. High severity with strong evidence (several drones, frames or a measured source): `threat_confirmed`. Critical rules (fence breach, fire, and the rest marked critical in `core.js`): `threat_confirmed`, `locked`.
- `reconcile(alert, modelOpinion)` records what a language model said. A "dismiss" is never applied; for a critical alert the note says why it was refused. Closing an alert is an operator action.
- Every label says what produced it: rules, or a model.

## Identity (`agents/identifier.js`, `entity-index.js`)
Strongest clue first: plate (normalised so O/0 and B/8 match), then appearance traits, then place and time. Candidates come from a plate map and per-group windows of entities seen in the last 24 h. Within one frame an entity can be claimed once, so two people cannot collapse into one. An entity last seen in another zone less than a minute ago cannot be the same one. Same plate on a visibly different car marks a `twin`. Bare "person" or "car" only matches something seen in the last 12 minutes.

## Search (`query.js`, `analyst.js`)
`understand()` lowercases, removes filler, corrects spelling against a vocabulary built from the footage plus fixed words (Damerau-Levenshtein, reports what it changed), maps synonyms and event words to rules, reads "drone 2", "second drone", and relative time anchored to the **end of the footage** (not the wall clock). Structured filters run first (object, zone, colour, drone, rule, time), then the free words. `answer()` always returns the frames it used, their times, a `notes` list of corrections, and `insufficient: true` when nothing supports an answer. "Yesterday" and invalid clock times are refused, not guessed.

## Shared watch (`netlify/functions/room.mjs`, `netlify/auth.mjs`, `engine/room.js`)
See `docs/SECURITY.md`. The reducer `applyOp(doc, op, me)` is shared by browser and server; `me` is `{id, name, role}` taken from the signed token on the server.

## Incident-level reasoning (`assess.js`, Phase E)
`incidentContext(state, alert)` reads three things from the engine's own records, and invents none of them:
- **history**: earlier visits and earlier alerts of the same person or vehicle.
- **corroboration**: frames from *another* drone, in the same zone, within 10 minutes. That is a second look, and it lifts weak evidence and is named on the decision.
- **incident**: alerts that share a person or vehicle, or the same zone within 15 minutes, form one chain. A chain is "escalating" only when the *same party* was raised earlier at a lower severity. An unrelated alert in the same zone does not escalate anything (tested).
The Master's rules are unchanged otherwise: critical stays locked; a contested finding stays `insufficient_evidence`; a detected person with no rule broken stays `object_detected`.

## Grounding of model output (`grounding.js`, Phase E)
The model must return **claims**, each tied to one frame: `{frame, object?, drone?, time?, zone?, entity?, rule?, action?}`. The page checks every field against the state:

| Check | Fails when |
|---|---|
| frame exists | the frame id is not in the watch (`unknown_frame`) |
| time | not that frame's HH:MM, or not a valid time (`time_mismatch`, `bad_time`) |
| drone | not the drone that took the frame (`wrong_drone`) |
| zone | not the frame's zone (`zone_mismatch`) |
| object | the detector found nothing like it in that frame (`object_not_in_frame`) |
| entity | unknown, or not seen in that frame (`unknown_entity`, `entity_not_in_frame`) |
| event | that rule did not fire on that frame (`rule_not_supported`) |
| action | no incident covers the frame, or the action is an escalation the category does not warrant, e.g. "call the police" for a low battery (`action_not_supported`) |

Then the **prose** is checked against the claims: every time, drone, frame id and vehicle, animal or colour word in it must be backed by a claim (`uncovered_*`). Anything over 800 characters, with no claims, or with one failed check is **rejected whole**: the page shows the rule answer and a plain-language reason. Agent narration and triage opinions go through the same checks. The whole-watch summary has no frames to cite, so it gets the word-level check only (times, vehicles, colours).

What this proves: the answer matches the engine's own records. What it does not prove: that those records match the real world, or that a true-but-unhelpful answer is a good one.

## Search, indexed (Phase E)
`search()` picks the shortest of: the object list, the zone list, the drone list, the alerted-frame list, or a binary-searched time slice (only while frames arrived in time order), then applies **every** condition to just those frames. The result is identical to the full scan (`searchWith(state, p, state.frames)`), which tests compare on every zone x drone x object x time combination and on 23 questions. Free-text-only queries still scan everything. **The index only helps selective queries** (a time window or a rare term); for common terms it is equal to the scan within noise, so it is used only when its list is under 25% of frames (see `docs/BENCHMARKS.md`).

## Frame traces and memory (Phase F: on demand)
Phase E measured about 5.5 KB per frame, of which the trace was about 2.7 KB, and found that compressing it did not help. Phase F stops storing it. `createBuilder(rules, trusted, {eagerTrace})` now defines `frame.trace` as a non-enumerable getter that rebuilds the trace from the frame's reports and a small snapshot taken at push time (the found entities' id, label and last drone; their visit counts; the top confidence and action), so what the drawer shows later is what the agents saw then, not the final state. `eagerTrace:true` keeps the old behaviour and `tests/trace-lazy.test.mjs` asserts the two give deep-equal traces on a scenario, the two-drone fixture and 3,000 synthetic frames. Measured: about 5.3 to 4.0 KB per frame (-25%); a trace read costs a few microseconds. Build time is unchanged within noise.

## Contradiction versus corroboration (`assess.js`, Phase F)
`incidentContext` now separates three things about other drones that covered the alert's zone. **Corroboration**: a frame whose id is in the alert entities' own sightings, within 10 min, i.e. the same party seen again by another drone. **Contradiction**: another drone's frame within 3 min (the whole window if the entity is still) that has no object of the alert's entity groups. **Neither**: a different party present. Before this, any other-drone frame, even "gate clear" or a different person, counted as corroboration and could lift an alert to threat confirmed. A contradiction becomes a non-benign conflict and, for non-critical, non-strong alerts, sets the level to insufficient evidence; critical alerts stay locked at threat confirmed, with the conflict shown. It is stated in the drawer as "not confirmed by Drone N ... does not prove nobody was there", because an empty frame is weak evidence (angle, altitude, timing).

**Phase G refinements.** (1) A frame from another drone that shows nothing is a *contradiction* only if that drone could have seen: a frame with no detector output, a docked drone, an empty description or an obscured-view description (fog, glare, blocked camera) goes to `uncertain` instead and counts neither for nor against. Detector boxes win over text: a frame whose text says "clear" but whose boxes show a person is not a contradiction. (2) `identityBasis(entity)` is `plate`, `description` or `position`. Two drones agreeing on an entity matched only on place and time ("Person", "White car") are *moderate*, never strong, and the text says two different people or vehicles cannot be ruled out. (3) The wording says a contradicting frame "does not prove nobody was there". The drawer lists contradicting and unreadable frames by drone name and frame link.

**Evidence hierarchy (Phase G.1, corrected in G.2; `observe()` in `assess.js`).** What another drone's frame says about a kind of party, strongest source first:
1. **Detector boxes** (`f.det.boxes`): the only measured evidence. For uploads and live detection they are a model's boxes; for the stored footage they are stored or annotated boxes (`f.det.source` says which). Result: `confirmed`.
2. **A detector that ran and has no box of that kind** (`f.det` exists, nothing matching). This is a structured result but only a miss, never proof of absence: it can mark the words `disputed`, it cannot remove them.
3. **Description-derived objects** (`reports.detector.objects`). Despite the field name this is **not detector output**: the Detector agent runs `extract()`, a deterministic regex parser, over the frame's *text* and tags each object with where the text came from (`f.origin`: typed, scripted, a vision-model caption, or text written from boxes). It is never upgraded to a measurement, whatever its source tag says (tested with a doctored report). Result: `text_only`.
4. **Unreadable**: no words and no boxes, an obscured view, a docked drone. Counts neither for nor against.
A frame that is readable and shows none of that kind is `none`, with a `basis` of 'detector+text', 'detector' or 'text'. Consequences: a description-only second look stays corroboration but is labelled "description only"; if the other drone's own detector found none, corroboration is capped at moderate; a boxed party that the other drone's words do not match is listed as "counts neither for nor against"; a contradiction from words alone says it rests on the description and that there is no detector to have missed anything; conflicts that came from the description parse say "the description names…", not "the detector found…". A different person or vehicle is a different entity, not support and not an empty frame. Critical alerts are never lowered by any of this.

## Search semantics (Phase F)
`parseQuery` yields lists, not single values: `objects`, `zones`, `drones`, `colors`. Several objects mean ANY (union) unless the question says "together", "same frame", "with a ..." etc., which means all in one frame. "not / except / without / other than X" excludes objects, zones or colours; a negation it cannot apply is reported as `unclear` and said out loud rather than ignored. "or", "nor" and "plus" are stop words (they used to match inside "Ford"). Word matching is by word start, colours outside the car/clothes vocabulary (purple) are never spell-corrected into other words, and time defaults come from the true first and last frame times, so out-of-order frames parse correctly. `tests/search-semantics.test.mjs` checks hand-derived answers plus 300 random queries against an oracle computed from generator metadata, in a full build, appended at three checkpoints, and with the earliest frame arriving last; the indexed result equals the full scan on every object x zone x drone x colour combination.

## Where the language model sits
Optional, through `/api/ai`, and only narrates. Alerts come from rules. Its answers are accepted only if every claim in them passes `grounding.js`; otherwise the rule answer is shown. The endpoint is quota-limited and size-limited (see `docs/SECURITY.md`).
