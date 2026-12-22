// Measures the in-browser detector (YOLOX) on the footage that ships with the app.
//   day clips:    video frames at the timestamps where stored boxes exist. Stored boxes = YOLOX-s run offline (a larger model),
//                 so this measures AGREEMENT with a bigger model, not accuracy.
//   night stills: stored boxes = human annotations from HIT-UAV, so this is real recall and precision.
// Usage: node scripts/eval-detector.mjs [path/to/other.onnx ...]   Needs dev dependencies (onnxruntime-node, sharp) and ffmpeg.
import * as ort from 'onnxruntime-node'; import sharp from 'sharp'; import { writeFileSync, mkdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
import { scaleFor, letterbox, postprocess, applyPolarity, INPUT } from '../public/engine/yolox.js';
import { boxesAt, compare, GROUP } from '../public/engine/evidence.js';
import { FOOTAGE } from '../public/js/footage.js';
const root = new URL('../public/', import.meta.url).pathname, MODELS = process.argv.length > 2 ? process.argv.slice(2) : [root + 'models/yolox_tiny.onnx'];
const THRESH = [.3, .15], IOU = .3; mkdirSync('/tmp/frames', { recursive: true });

// the shots: [key, time in seconds or null for a still]
const shots = [];
for (const [key, m] of Object.entries(FOOTAGE)) {
  if (!m.v) { shots.push({ key, t: null, kind: 'night thermal still (vs human labels)' }); continue; }
  const ts = m.tr.flatMap(x => x.p.map(q => q[0])), lo = Math.min(...ts), hi = Math.max(...ts);
  for (let t = Math.ceil(lo * 2) / 2; t <= hi; t += .5) if (boxesAt(m, t).length) shots.push({ key, t: +t.toFixed(1), kind: 'day clip frame (vs YOLOX-s)' });
}
async function load(s) { // raw RGBA at full size
  if (s.t == null) return sharp(`${root}media/${s.key}.webp`);
  const f = `/tmp/frames/${s.key}_${s.t}.png`; execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(s.t), '-i', `${root}media/${s.key}.mp4`, '-frames:v', '1', f]); return sharp(f);
}
// the picture exactly as the app prepares it: resized, then grey pictures flipped (POLARITY=off reproduces the old numbers)
const prepared = async (img, rw, rh) => { const px = await img.resize(rw, rh, { fit: 'fill' }).ensureAlpha().raw().toBuffer(); applyPolarity(px, process.env.POLARITY || 'auto'); return px; };
const frames = [];
for (const s of shots) { const img = await load(s), { width: w, height: h } = await img.metadata(), { rw, rh } = scaleFor(w, h); frames.push({ ...s, w, h, tensor: letterbox(await prepared(img, rw, rh), rw, rh), stored: boxesAt(FOOTAGE[s.key], s.t ?? 0).map(({ k, b }) => ({ label: k, box: b })).filter(b => GROUP[b.label]) }); }

const results = [];
for (const path of MODELS) {
  const sess = await ort.InferenceSession.create(path), name = path.split('/').pop().replace('.onnx', ''), ms = [];
  const outs = []; for (const f of frames) { const t0 = performance.now(); outs.push((await sess.run({ images: new ort.Tensor('float32', f.tensor, [1, 3, INPUT, INPUT]) })).output.data); ms.push(performance.now() - t0); }
  for (const kind of [...new Set(frames.map(f => f.kind))]) for (const th of THRESH) for (const people of [false, true]) {
    let tp = 0, live = 0, stored = 0, n = 0;
    frames.forEach((f, i) => { if (f.kind !== kind) return; n++; const pick = l => people ? l.filter(b => b.label === 'Person') : l, d = pick(postprocess(outs[i], f.w, f.h, { score: th })), st = pick(f.stored); const c = compare(d, st, IOU); tp += c.pairs.length; live += d.length; stored += st.length; });
    results.push({ model: name, kind, classes: people ? 'people only' : 'people + vehicles', score_threshold: th, frames: n, stored_boxes: stored, detected: live, matched: tp, recall: stored ? +(tp / stored).toFixed(2) : null, precision: live ? +(tp / live).toFixed(2) : null });
  }
  results.push({ model: name, mean_ms: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(0), size_mb: +(((await import('node:fs')).statSync(path).size) / 1e6).toFixed(1) });
}
const rows = results.filter(r => r.kind), meta = results.filter(r => r.mean_ms);
writeFileSync(root + 'models/eval.json', JSON.stringify({ iou_threshold: IOU, note: 'Node CPU, same ONNX graph as the browser build. Stored day boxes come from YOLOX-s, so day numbers are agreement with a larger model, not accuracy. Night numbers are against human labels.', models: meta, results: rows }, null, 1));
console.table(rows); console.table(meta);
