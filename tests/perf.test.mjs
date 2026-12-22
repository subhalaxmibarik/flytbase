// Performance work must not change answers: the indexed search equals the plain scan, the compact trace equals the object trace, incremental equals one-shot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenario } from '../public/engine/scenario.js';
import { build, createBuilder } from '../public/engine/engine.js';
import { search, searchWith, parseQuery } from '../public/engine/analyst.js';

const base = scenario(), make = n => { const out = []; for (let i = 0; out.length < n; i++) for (const f of base) { if (out.length >= n) break; out.push({ ...f, id: `${f.id}_${i}`, t: f.t + i * 1440, drone: i % 5 ? `d${(i % 2) + 1}` : f.drone }); } return out; };
const QUERIES = ['white car at the gate', 'person at the fence', 'after midnight', 'vehicle at the garage', 'dog', 'what happened near the perimeter fence', 'drone 2 at the gate', 'suspicious', 'loitering', 'person after 11 PM', 'between 11 PM and 1 AM', 'truck at the garage in the last 3 hours', 'smoke', 'red car', 'van', 'person at the gate after midnight', 'drone 1 person', 'fire at the garage', 'cyclist', 'car or person at the dock', 'before 06:00', 'blue', 'group at the fence'];
const s = build(make(4000));

test('perf: indexed search returns exactly the frames the full scan returns, in the same order', () => {
  for (const q of QUERIES) { const p = parseQuery(q, s.frames[0].t, { end: s.frames.at(-1).t }); assert.deepEqual(search(s, p).map(f => f.id), searchWith(s, p, s.frames).map(f => f.id), q); }
});
test('perf: the same holds for every zone x drone x object combination', () => {
  for (const zone of [null, 'gate', 'fence']) for (const drone of [null, 'd1', 'd2']) for (const objects of [[], ['person'], ['vehicle', 'person'], ['car']]) for (const [from, to] of [[null, null], [1440, null], [null, 700], [3000, 5000]]) {
    const p = { objects, zone, drone, from, to, alertOnly: false, rules: [], color: null, words: [] };
    assert.deepEqual(search(s, p).map(f => f.id), searchWith(s, p, s.frames).map(f => f.id), JSON.stringify(p));
  }
});
test('perf: search stays correct when frames arrive out of time order (binary search switches off)', () => {
  const f = make(60).map(x => ({ ...x })); [f[10], f[40]] = [f[40], f[10]]; const o = build(f); assert.equal(o.index.sorted, false);
  const p = { objects: [], zone: null, drone: null, from: 800, to: 1500, alertOnly: false, rules: [], color: null, words: [] };
  assert.deepEqual(search(o, p).map(x => x.id), searchWith(o, p, o.frames).map(x => x.id));
});
test('perf: every frame keeps a JSON-safe six-agent trace that agrees with its reports', () => {
  for (const f of s.frames.slice(0, 200)) { assert.deepEqual(JSON.parse(JSON.stringify(f.trace)), f.trace); assert.equal(f.trace.master.decision, f.reports.master.decision); assert.deepEqual(f.trace.detector.objects.map(o => o.label), f.reports.detector.objects.map(o => o.label)); }
});
test('perf: incremental build equals one-shot build (alerts, entities, per-frame trace)', () => {
  const fr = make(1500), a = build(fr.map(f => ({ ...f }))), b = createBuilder(); for (const f of fr) b.push({ ...f });
  assert.deepEqual(a.alerts.map(x => [x.id, x.sev, x.frames.length]), b.state.alerts.map(x => [x.id, x.sev, x.frames.length]));
  assert.deepEqual(a.entities.map(x => [x.id, x.visits]), b.state.entities.map(x => [x.id, x.visits]));
  assert.ok(a.frames.every((f, i) => JSON.stringify(f.trace) === JSON.stringify(b.state.frames[i].trace)));
});
test('perf: the index lists agree with the frames', () => {
  const ix = s.index; assert.equal(ix.zone.gate.length, s.frames.filter(f => f.zone === 'gate').length);
  assert.deepEqual(ix.alerted, s.frames.filter(f => f.alerts.length).map(f => f.id)); assert.ok(s.frames.every((f, i) => f.n === i));
});
test('perf: a large collection (20,000 frames) builds, searches and answers within a generous bound', () => {
  const t0 = performance.now(), big = build(make(20000)), tb = performance.now() - t0, t1 = performance.now(); for (const q of QUERIES) search(big, q); const tq = (performance.now() - t1) / QUERIES.length;
  assert.ok(big.frames.length === 20000 && big.alerts.length > 1000); assert.ok(tb < 20000, `build ${tb | 0} ms`); assert.ok(tq < 400, `search ${tq | 0} ms per query`);
});
