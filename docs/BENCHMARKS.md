# Scale benchmark

`DETAIL=1 node --expose-gc scripts/bench.mjs`. Synthetic frames (the recorded watch replayed over more days and drones). One Node process, 2-core container, nothing else running. All six agents plus index, alerts, heat map. Machine variance is large (builds at 100k ranged 2.5 to 4.6 s across runs in this phase), so read the numbers as orders of magnitude.

## Phase F re-run (lazy trace, new search; one run, nothing else running)

| Frames | Build all | Per frame | Add 1 frame | Heat map | Alerts | Entities | Search (first call) | Answer | Heap |
|---|---|---|---|---|---|---|---|---|---|
| 1,000 | 53 ms | 53 µs | 97 µs | 4 ms | 195 | 172 | 6.7 ms | 2.6 ms | 14 MB |
| 10,000 | 440 ms | 44 µs | 10 µs | 8 ms | 1,896 | 1,630 | 15.4 ms | 4.2 ms | 68 MB |
| 40,000 | 1.27 s | 32 µs | 36 µs | 59 ms | 7,573 | 6,496 | 64.6 ms | 17.4 ms | 227 MB |
| 100,000 | 3.96 s | 40 µs | 16 µs | 101 ms | 18,923 | 16,225 | 102 ms | 32.5 ms | 598 MB |

- **Same output as Phase E**: identical alert and entity counts at every size; `tests/trace-lazy.test.mjs` also checks that lazily built traces equal eagerly built ones.
- **Memory is the real change.** Traces are no longer stored per frame; each frame keeps a small snapshot and the trace is rebuilt when the explanation drawer (or anything else) reads it. Heap per frame went from about 5.3 KB to about 4.0 KB (about 25% less) in an A/B run of the two modes on the same machine; the table above shows the same direction against the Phase E run (100k: 797 MB to 598 MB; 40k: 293 MB to 227 MB). Reading a trace costs a few microseconds (100 reads took 2 to 7 ms). The drawer shows the same content.
- **Build time did not improve and should not be claimed to.** 100k is 3.96 s here against 3.11 s in the Phase E table; in a direct A/B the two modes built in about the same time. This machine has 2 shared cores and repeated runs of the same code differ by 30 to 100%, so any difference under about 1.5x between two tables is noise, including the "Add 1 frame" column.
- **Search** now supports OR, negation, several zones/drones and "together". Per-query timings, index / full scan in ms (frames matched at 100k in brackets):

| Query | 10k | 40k | 100k |
|---|---|---|---|
| white car at the gate (8,109) | 3.2 / 5.2 | 16.6 / 24.6 | 27.7 / 42.2 |
| person at the fence after midnight (16,213) | 2.3 / 2.2 | 21.4 / 21.6 | 37.2 / 34.8 |
| drone 2 at the dock (7,567) | 0.7 / 0.9 | 6.3 / 7.7 | 14.0 / 13.2 |
| suspicious (45,940) | 1.1 / 1.0 | 9.8 / 9.7 | 21.2 / 20.4 |
| person between 11 PM and 1 AM (9) | 0.0 / 1.4 | 0.0 / 19.5 | 0.0 / 41.2 |
| dog (0) | 0.0 / 1.0 | 0.0 / 17.9 | 0.0 / 36.4 |

Only time-window and rare-term queries gain from the index; dense queries equal the scan within noise (the 1.5x gaps on the first two rows are not reliable either). The first call of a session also builds the word list, which is the "Search (first call)" column.

## Phase E re-run (final code, one quiet run)

| Frames | Build all | Per frame | Add 1 frame | Heat map | Alerts | Entities | Search (first call) | Answer | Heap |
|---|---|---|---|---|---|---|---|---|---|
| 1,000 | 50 ms | 50 µs | 83 µs | 3 ms | 195 | 172 | 4.6 ms | 2.5 ms | 17 MB |
| 10,000 | 534 ms | 53 µs | 14 µs | 36 ms | 1,896 | 1,630 | 16.8 ms | 6.2 ms | 74 MB |
| 40,000 | 1.18 s | 30 µs | 51 µs | 96 ms | 7,573 | 6,496 | 360 ms | 34 ms | 293 MB |
| 100,000 | 3.11 s | 31 µs | 45 µs | 53 ms | 18,923 | 16,225 | 103 ms | 37 ms | 797 MB |

Output is unchanged from the Phase D numbers (alert, entity and frame counts are the same).

**Honest comparison with the Phase D table below.** The Phase D table was a quieter single run (100k: 2.47 s, 558 MB). Run side by side on the same machine in this phase, old and new engines built 100k frames in 3.3 s (old) and 4.1 s (new), and 558 MB vs 587 MB. **Phase E did not make the build faster, and it is probably a few percent slower and a few percent larger**, within run-to-run noise. The 797 MB heap in the table above is one run and I did not find out why it is higher than the 587 MB measured earlier; per-frame memory measured on its own is 5.2 to 5.5 KB (about 520 to 550 MB at 100k). The "Search (first call)" column includes building the spelling vocabulary on first use (about 45 to 250 ms at 40k to 100k, later calls are cheap); the 360 ms at 40k is that plus a garbage-collection pause, and an earlier run gave 162 ms.

## Does the search index help? Only for selective queries

Per-query timings, indexed against the reference full scan (`DETAIL=1`; both return the same frames):

| Query | 10k frames: index / scan | 100k frames: index / scan |
|---|---|---|
| white car at the gate (8,109 frames match at 100k) | 1.8 / 2.6 ms | 33 / 40 ms |
| person at the fence after midnight | 1.8 / 1.7 ms | 41 / 36 ms |
| drone 2 at the dock | 0.5 / 0.6 ms | 7.4 / 4.1 ms |
| suspicious | 1.9 / 1.9 ms | 24 / 22 ms |
| person between 11 PM and 1 AM (9 frames) | 0.0 / 1.2 ms | 0.0 / 16 ms |
| dog (0 frames) | 0.0 / 1.1 ms | 0.0 / 19 ms |

The index is a clear win only when a time window or a rare term narrows the candidates (16 to 19 ms down to about 0.0 ms). For common terms it is equal to the scan, within noise, because the candidate list is a large share of all frames; the code therefore uses the index only when its list is under 25% of frames and otherwise scans. The index adds a little memory and a little build time. Whether it was worth it at property scale is doubtful; it is kept because it is tested equal to the scan (`tests/perf.test.mjs`: every zone x drone x object x time combination, out-of-order frames, 20,000 frames) and does no harm. Output consistency against the Phase D engine was also checked on a 3,000-frame synthetic watch (alerts, entities, per-frame traces, 20 search queries, answer text: identical).

## Memory, measured and a failed attempt
5.2 to 5.5 KB per frame: trace about 2.7 KB, agent reports about 1.7 KB, the frame about 1.1 KB. A compact JSON-string trace was tried to cut this. It saved **nothing** (5.47 vs 5.5 KB per frame) and slowed the build, so it was reverted. A real saving needs the trace derived on demand; not done.

## Phase D table (earlier, quieter run, kept for the record)

| Frames | Build all | Per frame | Add 1 frame | Heat map | Alerts | Entities | Search | Answer | Heap |
|---|---|---|---|---|---|---|---|---|---|
| 1,000 | 45 ms | 45 µs | 58 µs | 1 ms | 195 | 172 | 5.8 ms | 2.4 ms | 11 MB |
| 10,000 | 480 ms | 48 µs | 10 µs | 10 ms | 1,896 | 1,630 | 21 ms | 3.5 ms | 61 MB |
| 40,000 | 1.04 s | 26 µs | 30 µs | 70 ms | 7,573 | 6,496 | 162 ms | 36 ms | 226 MB |
| 100,000 | 2.47 s | 25 µs | 15 µs | 36 ms | 18,923 | 16,225 | 97 ms | 24 ms | 558 MB |

Before the indexed Identifier (same machine, from the earlier audit): 10k about 0.7 s, 40k about 15 s, 100k about 79 to 90 s. The output is identical: old and new builds were compared on 37, 500 and 5,000 frames (alerts, entities, per-frame severity and heat), and chunked `sync()` equals a batch build (tests `index: ...`).

## What changed
- `createBuilder().push(frame)` handles one frame. Appending a frame costs microseconds, independent of history.
- `sync(prev, frames, n, rules, trusted)` extends the previous builder when only frames were appended, and rebuilds when rules or trusted entities changed or the prefix differs (seeking backward).
- `public/engine/entity-index.js`: plate map (exact), and per-group active-entity windows (24 h, queue-based expiry), so a sighting is compared with entities seen lately, not all of history.
- Memoised heat map (cached by version).

## What it still is not
- Search is index-assisted only for selective queries; common-term queries still touch a large share of frames (tens of ms at 100k). Fine for a console, not for many concurrent users.
- Heap is about 5.5 KB per frame because every frame keeps its six-agent trace for the explanation drawer. At 100k that is 560 to 800 MB depending on the run. Past that, traces would need to be computed on demand.
- The 24 h identity window means a visitor returning after more than a day is a new entity unless the plate matches. That is a design choice for the staged-property case.
- Entities and frames live in the browser's memory. No Redis, Kafka or database was added: the measurements above do not show a need at property scale. At fleet scale (many sites) you would partition by site and move the builder to a server; that is not built.
- Timings are synthetic, repeated text. Real footage would add detector inference time (47 to 55 ms per image for tiny in Node, slower in browser), which dwarfs everything above.
