// Thermal night-still evaluation: which detector, and which way of running it, finds people and vehicles in 80 m thermal pictures?
// Ground truth: human boxes from HIT-UAV, the 20 night stills that ship with the app (public/media/n-*.webp, d-*.webp). Nothing here is a model output.
// Usage: node scripts/eval-thermal.mjs path/to/yolox_tiny.onnx path/to/yolox_s.onnx ...   (input size: 416 for tiny and nano exports, 640 for the others, as the official ONNX files are built)
// Needs the dev dependencies (onnxruntime-node, sharp). Writes public/models/thermal-eval.json and prints the tables.
import * as ort from 'onnxruntime-node'; import sharp from 'sharp'; import { writeFileSync, statSync } from 'node:fs';
import { letterbox, decode, nms, KEEP, applyPolarity } from '../public/engine/yolox.js';
import { iou, GROUP } from '../public/engine/evidence.js';
import { FOOTAGE } from '../public/js/footage.js';
const root = new URL('../public/', import.meta.url).pathname, MODELS = process.argv.slice(2);
if (!MODELS.length) { console.error('give at least one .onnx path'); process.exit(1); }
const IOU = .3, THRESH = [.3, .15, .1], CLASSES = ['person', 'vehicle'];

// ---- ground truth: every still (no video) that has human boxes ----
const stills = []; for (const [key, m] of Object.entries(FOOTAGE)) if (!m.v) stills.push({ key, gt: (m.b || []).map(b => ({ label: b.k, box: b.b })) });
const raw = async key => { const { data, info } = await sharp(`${root}media/${key}.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height }; };

// ---- picture preparation, applied before the model sees it ----
const PREP = {
  none: img => img,
  stretch: img => { // percentile contrast stretch on luminance, so a dim thermal frame uses the whole 0..255 range
    const { data, w, h } = img, lum = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) lum[i] = (data[i * 4] * .3 + data[i * 4 + 1] * .59 + data[i * 4 + 2] * .11) | 0;
    const hist = new Uint32Array(256); lum.forEach(v => hist[v]++); let c = 0, lo = 0, hi = 255; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= w * h * .01) { lo = v; break; } } c = 0; for (let v = 255; v >= 0; v--) { c += hist[v]; if (c >= w * h * .01) { hi = v; break; } }
    const out = Buffer.alloc(data.length); for (let i = 0; i < w * h; i++) { const v = Math.max(0, Math.min(255, ((lum[i] - lo) / Math.max(1, hi - lo)) * 255)); out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = 255; } return { data: out, w, h };
  },
  shipped: img => { const out = Buffer.from(img.data); applyPolarity(out, 'auto'); return { data: out, w: img.w, h: img.h }; }, // the rule the app uses: grey picture -> invert
  invert: img => { const out = Buffer.from(img.data); for (let i = 0; i < out.length; i += 4) { out[i] = 255 - out[i]; out[i + 1] = 255 - out[i + 1]; out[i + 2] = 255 - out[i + 2]; } return { data: out, w: img.w, h: img.h }; },
};

/** Crop (x, y, cw, ch in pixels) of an RGBA image, resized to fit `size`, run through the model; returns candidates in ORIGINAL image pixels. */
async function runRegion(sess, img, x, y, cw, ch, size, th) {
  const r = Math.min(size / cw, size / ch), rw = Math.floor(cw * r), rh = Math.floor(ch * r);
  const rgba = await sharp(img.data, { raw: { width: img.w, height: img.h, channels: 4 } }).extract({ left: x, top: y, width: cw, height: ch }).resize(rw, rh, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  const out = (await sess.run({ images: new ort.Tensor('float32', letterbox(rgba, rw, rh, size), [1, 3, size, size]) })).output.data;
  return decode(out, { size, score: th }).map(b => ({ ...b, x0: x + b.x0 / r, y0: y + b.y0 / r, x1: x + b.x1 / r, y1: y + b.y1 / r }));
}
/** grid 1 = the whole picture. grid n = an n x n set of overlapping tiles, each frac of the picture wide (and the whole picture as well when `full`). */
async function detect(sess, size, img, { grid = 1, frac = 1, full = false }, th) {
  const { w, h } = img, cands = [];
  if (grid === 1 || full) cands.push(...await runRegion(sess, img, 0, 0, w, h, size, th));
  if (grid > 1) { const cw = Math.round(w * frac), ch = Math.round(h * frac); for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) cands.push(...await runRegion(sess, img, Math.round((w - cw) * i / (grid - 1)), Math.round((h - ch) * j / (grid - 1)), cw, ch, size, th)); }
  return nms(cands, .45).map(b => { const x0 = Math.max(0, b.x0), y0 = Math.max(0, b.y0), x1 = Math.min(w, b.x1), y1 = Math.min(h, b.y1); return { label: KEEP[b.cls], score: +b.score.toFixed(3), box: [x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h] }; }).filter(d => d.box[2] > 0 && d.box[3] > 0);
}

/** Greedy one-to-one match by IoU, ignoring class, so a wrong-class hit shows up in the confusion matrix instead of as two errors. */
function match(det, gt) {
  const used = new Set(), pairs = [];
  for (const d of [...det].sort((a, b) => b.score - a.score)) { let best = -1, bi = 0; gt.forEach((g, i) => { if (used.has(i)) return; const v = iou(d.box, g.box); if (v > bi) { bi = v; best = i; } }); if (best >= 0 && bi >= IOU) { used.add(best); pairs.push({ d, g: gt[best] }); } }
  const hit = new Set(pairs.map(p => p.d)); return { pairs, extra: det.filter(d => !hit.has(d)), missed: gt.filter((_, i) => !used.has(i)) };
}
const VARIANTS = [
  ['whole picture', {}, 'none'], ['whole picture, contrast stretch', {}, 'stretch'], ['whole picture, inverted', {}, 'invert'], ['whole picture, shipped rule (grey -> invert)', {}, 'shipped'],
  ['2x2 tiles (60%)', { grid: 2, frac: .6 }, 'none'], ['3x3 tiles (40%)', { grid: 3, frac: .4 }, 'none'], ['3x3 tiles (40%) + whole', { grid: 3, frac: .4, full: true }, 'none'], ['3x3 tiles (40%), contrast stretch', { grid: 3, frac: .4 }, 'stretch'],
];
const imgs = []; for (const s of stills) imgs.push({ ...s, img: await raw(s.key) });
const rows = [], detail = {};
for (const path of MODELS) {
  const sess = await ort.InferenceSession.create(path), name = path.split('/').pop().replace('.onnx', ''), size = /tiny|nano/.test(name) ? 416 : 640, mb = +(statSync(path).size / 1e6).toFixed(1);
  for (const [vname, opt, prep] of process.env.QUICK ? VARIANTS.filter((_, i) => i <= 3 && i !== 1) : VARIANTS) {
    const t0 = performance.now(), runs = {};
    for (const th of THRESH) { runs[th] = []; }
    // detect once at the lowest threshold, then filter, so each variant costs one pass
    const lowest = Math.min(...THRESH), all = []; for (const s of imgs) all.push(await detect(sess, size, PREP[prep](s.img), opt, lowest));
    const ms = (performance.now() - t0) / imgs.length;
    for (const th of THRESH) {
      const perImage = {}; const tot = { tp: { person: 0, vehicle: 0 }, fp: { person: 0, vehicle: 0 }, fn: { person: 0, vehicle: 0 } }, conf = { person: { person: 0, vehicle: 0, none: 0 }, vehicle: { person: 0, vehicle: 0, none: 0 }, none: { person: 0, vehicle: 0 } }, fps = [], fns = [];
      imgs.forEach((s, i) => {
        const det = all[i].filter(d => d.score >= th), { pairs, extra, missed } = match(det, s.gt);
        perImage[s.key] = { gt: s.gt.filter(g => CLASSES.includes(GROUP[g.label])).length, tp: pairs.filter(p => GROUP[p.d.label] === GROUP[p.g.label]).length, extra: extra.length };
        for (const { d, g } of pairs) { const gd = GROUP[d.label] === 'person' ? 'person' : GROUP[d.label] === 'vehicle' ? 'vehicle' : 'none', gg = GROUP[g.label]; if (!CLASSES.includes(gg)) continue; if (gd === 'none') { conf[gg].none++; tot.fn[gg]++; tot.fp.person += 0; continue; } conf[gg][gd]++; if (gg === gd) tot.tp[gg]++; else { tot.fn[gg]++; tot.fp[gd]++; } }
        for (const d of extra) { const c = GROUP[d.label]; if (CLASSES.includes(c)) { conf.none[c]++; tot.fp[c]++; fps.push(`${s.key}:${d.label}@${d.score}`); } }
        for (const g of missed) { const c = GROUP[g.label]; if (CLASSES.includes(c)) { conf[c].none++; tot.fn[c]++; fns.push(`${s.key}:${g.label}`); } }
      });
      const m = c => { const tp = tot.tp[c], fp = tot.fp[c], fn = tot.fn[c], p = tp + fp ? tp / (tp + fp) : null, r = tp + fn ? tp / (tp + fn) : null; return { tp, fp, fn, precision: p == null ? null : +p.toFixed(2), recall: r == null ? null : +r.toFixed(2), f1: p && r ? +(2 * p * r / (p + r)).toFixed(2) : 0 }; };
      const row = { model: name, input: size, size_mb: mb, variant: vname, score_threshold: th, ms_per_image: +ms.toFixed(0), person: m('person'), vehicle: m('vehicle') };
      rows.push(row); detail[`${name} | ${vname} | ${th}`] = { per_image: perImage, confusion: conf, false_positives: fps, false_negatives: fns };
    }
  }
}
const gtCount = { person: 0, vehicle: 0 }; for (const s of stills) for (const g of s.gt) if (gtCount[GROUP[g.label]] != null) gtCount[GROUP[g.label]]++;
writeFileSync(root + 'models/thermal-eval.json', JSON.stringify({ iou_threshold: IOU, images: stills.length, ground_truth_boxes: gtCount, source: 'HIT-UAV human annotations, the 20 stills shipped in public/media', note: 'Node CPU. ms_per_image is for the whole variant including tiles. Small sample: indicative, not a benchmark.', rows, detail }, null, 1));
console.log('ground truth', gtCount);
console.table(rows.map(r => ({ model: r.model, variant: r.variant, th: r.score_threshold, ms: r.ms_per_image, 'P person': r.person.precision, 'R person': r.person.recall, 'F1 person': r.person.f1, 'P veh': r.vehicle.precision, 'R veh': r.vehicle.recall, 'F1 veh': r.vehicle.f1 })));
