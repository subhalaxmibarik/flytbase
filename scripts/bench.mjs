// How does the pipeline scale? Synthetic frames made by replaying the recorded watch on more days and more drones.
// Run: node --expose-gc scripts/bench.mjs [sizes...]
// Columns: build = all six agents + index + alerts over N frames in one go. +1 frame = cost of appending one frame to a finished watch (what the page pays per step).
// heat = the per-zone memory curve, computed on first use. search / answer = one query on the result.
import { scenario } from '../public/engine/scenario.js';
import { createBuilder, build } from '../public/engine/engine.js';
import { search, searchWith, answer, parseQuery } from '../public/engine/analyst.js';
const base = scenario(), sizes = process.argv.slice(2).map(Number).filter(Boolean), SIZES = sizes.length ? sizes : [1000, 10000, 40000, 100000];
const make = n => { const out = []; for (let i = 0; out.length < n; i++) for (const f of base) { if (out.length >= n) break; out.push({ ...f, id: `${f.id}_${i}`, t: f.t + i * 1440, drone: i % 5 ? `d${(i % 2) + 1}` : 'd1' }); } return out; };
const ms = f => { const t = performance.now(); const r = f(); return [performance.now() - t, r]; };
console.log('frames   build(ms)  per-frame(us)  +1 frame(us)  heat(ms)  alerts  entities  search(ms)  answer(ms)  heap(MB)');
for (const n of SIZES) {
  const fr = make(n + 1); global.gc?.();
  const b = createBuilder(); const [t] = ms(() => { for (let i = 0; i < n; i++) b.push(fr[i]); });
  const [one] = ms(() => b.push(fr[n])), [h] = ms(() => b.state.heat), st = b.state;
  const [s] = ms(() => search(st, 'white car at the gate')), [a] = ms(() => answer(st, 'what happened between 11 PM and 1 AM')); global.gc?.();
  // the same questions, answered by the indexes and by the plain scan; both must return the same frames
  const QS = ['white car at the gate', 'person at the fence after midnight', 'drone 2 at the dock', 'suspicious', 'person between 11 PM and 1 AM', 'dog'], rows = [];
  for (const q of QS) { const p = parseQuery(q, st.frames[0].t, { end: st.frames.at(-1).t }); let ti, ts, a1, a2; for (let k = 0; k < 3; k++) { const [x, r1] = ms(() => search(st, p)); const [y, r2] = ms(() => searchWith(st, p, st.frames)); ti = Math.min(ti ?? 1e9, x); ts = Math.min(ts ?? 1e9, y); a1 = r1; a2 = r2; } rows.push(`${q}: index ${ti.toFixed(1)} ms, scan ${ts.toFixed(1)} ms, ${a1.length} frames${a1.length === a2.length && a1.every((f, i) => f === a2[i]) ? '' : ' MISMATCH'}`); }
  if (process.env.DETAIL) console.log('   ' + rows.join('\n   '));
  console.log(`${String(n).padEnd(8)} ${t.toFixed(0).padStart(9)}  ${(t / n * 1000).toFixed(0).padStart(13)}  ${(one * 1000).toFixed(0).padStart(12)}  ${h.toFixed(0).padStart(8)}  ${String(st.alerts.length).padStart(6)}  ${String(st.entities.length).padStart(8)}  ${s.toFixed(1).padStart(10)}  ${a.toFixed(1).padStart(10)}  ${(process.memoryUsage().heapUsed / 1e6).toFixed(0).padStart(8)}`);
}
