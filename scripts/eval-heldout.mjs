// Held-out thermal evaluation on the HIT-UAV official splits (CC BY 4.0, Suo et al. 2023).
//   Select on val, report on test. No model is trained here, so the train split is not used; only the preprocessing rule is chosen (on val).
//   Ground truth is the dataset's own human boxes. Nothing in this file produces a label.
// Usage:  node scripts/eval-heldout.mjs <manifest-dir> <model.onnx> [more.onnx]
//   <manifest-dir> holds val.json and test.json: [{file, name, alt, boxes:[{c:'person'|'car'|'bike'|'dontcare', b:[x,y,w,h]}], polarity, contrast}]
//   (made by scripts/make-heldout-manifest.mjs from a local clone of the dataset's normal_json annotations)
//   Optional: TILES=1 also runs 2x2 and 3x3 tiling on the inverted picture (4 and 9 extra model runs per picture; saved, then always reported).
// Writes public/models/heldout-eval.json. Needs the dev dependencies (onnxruntime-node, sharp).
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { ort, sharp, LOW, CLS, dclass, IRON, RAINBOW, palette, invert, meanLum, detect, detectTiles, iouXYWH, score } from './lib/thermal-lib.mjs';
const [DIR, ...MODELS] = process.argv.slice(2); if (!DIR || !MODELS.length) { console.error('usage: node scripts/eval-heldout.mjs <manifest-dir> <model.onnx>...'); process.exit(1); }
const out = new URL('../public/models/heldout-eval.json', import.meta.url).pathname;
const SPLITS = ['val', 'test'], THS = [.3, .2, .15], IOUS = [.5, .3];
const pick = (a, b, useB) => a.map((d, i) => useB[i] ? b[i] : d);

const result = { dataset: 'HIT-UAV, official splits (normal_json)', iou: IOUS, thresholds: THS, models: {}, note: 'Rows are generated; nothing is hand-entered. Synthetic palettes are renderings of the real grey images, not camera data.' };
for (const path of MODELS) {
  const name = path.split('/').pop().replace('.onnx', ''), size = /tiny|nano/.test(name) ? 416 : 640, sess = await ort.InferenceSession.create(path), M = result.models[name] = { size_mb: +(statSync(path).size / 1e6).toFixed(1), input: size, splits: {} };
  for (const split of SPLITS) {
    const cache = `${DIR}/dets-${name}-${split}.json`; const items = JSON.parse(readFileSync(`${DIR}/${split}.json`, 'utf8')); let D;
    if (existsSync(cache) && !process.env.REDO) D = JSON.parse(readFileSync(cache, 'utf8'));
    else {
      D = { none: [], invert: [], iron: [], rainbow: [], lum: [], ms: 0 }; const t0 = performance.now();
      for (const it of items) {
        const { data, info } = await sharp(it.file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); D.lum.push(+meanLum(data).toFixed(1));
        D.none.push(await detect(sess, size, data, info.width, info.height)); D.invert.push(await detect(sess, size, invert(data), info.width, info.height));
        D.iron.push(await detect(sess, size, palette(data, IRON), info.width, info.height)); D.rainbow.push(await detect(sess, size, palette(data, RAINBOW), info.width, info.height));
      }
      D.ms = (performance.now() - t0) / items.length / 4; writeFileSync(cache, JSON.stringify(D)); console.error(`${name} ${split}: ${items.length} images, ${D.ms.toFixed(0)} ms per detection`);
    }
    if (process.env.TILES || existsSync(`${DIR}/dets-tiles-${name}-${split}.json`)) { // tiling is computed only when asked for (TILES=1), but a saved result is always reported // optional: tiling on the inverted picture. Costs 4 or 9 model runs per picture.
      const tc = `${DIR}/dets-tiles-${name}-${split}.json`; let T;
      if (existsSync(tc) && !process.env.REDO) T = JSON.parse(readFileSync(tc, 'utf8')); else {
        T = { tile2: [], tile3: [] }; for (const it of items) { const { data, info } = await sharp(it.file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), inv = invert(data);
          T.tile2.push(await detectTiles(sess, size, inv, info.width, info.height, 2, .6)); T.tile3.push(await detectTiles(sess, size, inv, info.width, info.height, 3, .4)); } writeFileSync(tc, JSON.stringify(T)); console.error(`${name} ${split}: tiles done`); }
      D.tile2 = T.tile2; D.tile3 = T.tile3;
    }
    M.splits[split] = { items, D };
  }
  // ---- choose the brightness threshold on VAL: invert a grey picture when its mean luminance is below T (dark night scene, people brighter than ground) ----
  const val = M.splits.val, cands = [...new Set(val.D.lum.map(v => Math.round(v / 5) * 5))].sort((a, b) => a - b), f1Of = (items, D, T) => { const dets = pick(D.none, D.invert, D.lum.map(v => v < T)); const s = score(items, dets, .3, .5); return (s.person.f1 + s.car.f1) / 2; };
  let bestT = 0, bestF = -1; for (const T of [0, ...cands, 256]) { const f = f1Of(val.items, val.D, T); if (f > bestF) { bestF = f; bestT = T; } }
  M.brightness_threshold = { T: bestT, chosen_on: 'val', val_f1_mean_person_car: +bestF.toFixed(3) };
  for (const split of SPLITS) {
    const { items, D } = M.splits[split], white = items.map(i => i.polarity === 'white-hot'), conf = ds => ds.reduce((n, d) => n + (d.s >= .3 ? d.s : 0), 0), both = D.none.map((d, i) => conf(D.invert[i]) >= conf(d)), pipes = {
      'BOTH WAYS: run grey pictures native and inverted, keep the one with more confident detections (2x cost, needs no labels)': pick(D.none, D.invert, both),
      'as is (no polarity change)': D.none, 'shipped rule: invert every grey picture': D.invert,
      'brightness rule (invert if mean luminance < T), T chosen on val': pick(D.none, D.invert, D.lum.map(v => v < bestT)),
      'ORACLE: invert only where the labels show brighter-than-ground people (not deployable)': pick(D.none, D.invert, white),
      ...(D.tile2 ? { 'tiling 2x2 (60% crops), grey inverted': D.tile2, 'tiling 3x3 (40% crops), grey inverted': D.tile3 } : {}),
    }, synth = {
      'synthetic black-hot camera, BOTH WAYS (2x cost)': pick(D.invert, D.none, both.map((v, i) => conf(D.none[i]) >= conf(D.invert[i]))),
      'synthetic black-hot camera (native image inverted), no rule': D.invert, 'synthetic black-hot camera, shipped rule (re-inverts)': D.none,
      'synthetic iron palette, no rule': D.iron, 'synthetic rainbow palette, no rule': D.rainbow,
    }, subsets = { all: items.map(() => true), 'brighter-than-ground people': white, 'darker-than-ground people': items.map(i => i.polarity === 'black-hot') };
    const rows = []; for (const [sub, mask] of Object.entries(subsets)) { const idx = mask.map((m, i) => m ? i : -1).filter(i => i >= 0), its = idx.map(i => items[i]); if (!its.length) continue;
      for (const [pn, dets] of Object.entries({ ...pipes, ...synth })) for (const th of THS) for (const iou of IOUS) rows.push({ subset: sub, images: its.length, pipeline: pn, synthetic: pn in synth, th, iou, ...score(its, idx.map(i => dets[i]), th, iou) }); }
    M.splits[split] = { images: items.length, gt: Object.fromEntries(CLS.map(c => [c, items.reduce((n, i) => n + i.boxes.filter(b => b.c === c).length, 0)])), polarity_counts: items.reduce((o, i) => (o[i.polarity] = (o[i.polarity] || 0) + 1, o), {}), ms_per_detection: +D.ms.toFixed(0), rows };
  }
}
writeFileSync(out, JSON.stringify(result)); console.error('wrote', out);
