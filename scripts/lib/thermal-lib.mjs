// Shared by the thermal evaluation scripts: running a model on a picture (whole or tiled), polarity and palette helpers, and the scorer.
import * as ort from 'onnxruntime-node'; import sharp from 'sharp';
import { letterbox, decode, nms } from '../../public/engine/yolox.js';
export { ort, sharp };
export const LOW = .1, CLS = ['person', 'car', 'bike'];
export const dclass = k => k === 0 ? 'person' : [2, 5, 7].includes(k) ? 'car' : [1, 3].includes(k) ? 'bike' : null; // COCO ids: 0 person; 2 car, 5 bus, 7 truck; 1 bicycle, 3 motorcycle

// ---- synthetic palettes, applied to the real grey image. Labelled synthetic everywhere they are reported. ----
const lerp = (stops, v) => { const t = v / 255 * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(t)), f = t - i; return stops[i].map((c, k) => c + (stops[i + 1][k] - c) * f); };
export const IRON = [[0, 0, 0], [40, 0, 90], [160, 20, 90], [230, 80, 20], [250, 190, 40], [255, 255, 200]];        // black, purple, red, orange, yellow, white: a typical "ironbow"
export const RAINBOW = [[0, 0, 128], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0]];           // jet-like
export const palette = (img, stops) => { const o = Buffer.from(img); for (let i = 0; i < o.length; i += 4) { const [r, g, b] = lerp(stops, o[i]); o[i] = r; o[i + 1] = g; o[i + 2] = b; } return o; };
export const invert = img => { const o = Buffer.from(img); for (let i = 0; i < o.length; i += 4) { o[i] = 255 - o[i]; o[i + 1] = 255 - o[i + 1]; o[i + 2] = 255 - o[i + 2]; } return o; };
export const meanLum = img => { let s = 0, n = 0; for (let i = 0; i < img.length; i += 16) { s += img[i]; n++; } return s / n; };

export async function detect(sess, size, rgba, w, h) {
  const r = Math.min(size / w, size / h), rw = Math.floor(w * r), rh = Math.floor(h * r);
  const px = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).resize(rw, rh, { fit: 'fill' }).raw().toBuffer();
  const o = (await sess.run({ images: new ort.Tensor('float32', letterbox(px, rw, rh, size), [1, 3, size, size]) })).output.data;
  return nms(decode(o, { size, score: LOW }), .45).map(b => ({ c: dclass(b.cls), s: +b.score.toFixed(3), b: [b.x0 / r, b.y0 / r, (b.x1 - b.x0) / r, (b.y1 - b.y0) / r] })).filter(d => d.c);
}
/** Overlapping square-ish tiles, each frac of the picture wide, each run at full model size and merged: objects are seen larger, at several times the cost. */
export async function detectTiles(sess, size, rgba, w, h, grid, frac) {
  const cw = Math.round(w * frac), ch = Math.round(h * frac), all = [];
  for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
    const x = Math.round((w - cw) * i / (grid - 1)), y = Math.round((h - ch) * j / (grid - 1)), r = Math.min(size / cw, size / ch), rw = Math.floor(cw * r), rh = Math.floor(ch * r);
    const px = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).extract({ left: x, top: y, width: cw, height: ch }).resize(rw, rh, { fit: 'fill' }).raw().toBuffer();
    const o = (await sess.run({ images: new ort.Tensor('float32', letterbox(px, rw, rh, size), [1, 3, size, size]) })).output.data;
    for (const b of decode(o, { size, score: LOW })) all.push({ ...b, x0: x + b.x0 / r, y0: y + b.y0 / r, x1: x + b.x1 / r, y1: y + b.y1 / r });
  }
  return nms(all, .45).map(b => ({ c: dclass(b.cls), s: +b.score.toFixed(3), b: [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0] })).filter(d => d.c);
}
export const iouXYWH = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0] + a[2], b[0] + b[2]), y1 = Math.min(a[1] + a[3], b[1] + b[3]), i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a[2] * a[3] + b[2] * b[3] - i || 1); };

/** Class-aware greedy matching. Detections that sit on a DontCare region are ignored, not counted as false positives. */
export function score(items, dets, th, iou) {
  const tot = Object.fromEntries(CLS.map(c => [c, { tp: 0, fp: 0, fn: 0 }])), fps = [], fns = [], fnSize = { small: 0, medium: 0, large: 0 };
  items.forEach((it, i) => {
    const gt = it.boxes.filter(g => CLS.includes(g.c)), dc = it.boxes.filter(g => g.c === 'dontcare'), used = new Set();
    for (const d of dets[i].filter(d => d.s >= th).sort((a, b) => b.s - a.s)) {
      let best = -1, bv = 0; gt.forEach((g, k) => { if (used.has(k) || g.c !== d.c) return; const v = iouXYWH(d.b, g.b); if (v > bv) { bv = v; best = k; } });
      if (best >= 0 && bv >= iou) { used.add(best); tot[d.c].tp++; } else if (!dc.some(g => iouXYWH(d.b, g.b) >= .3)) { tot[d.c].fp++; if (fps.length < 400) fps.push(`${it.name}:${d.c}@${d.s}`); }
    }
    gt.forEach((g, k) => { if (used.has(k)) return; tot[g.c].fn++; const side = Math.sqrt(g.b[2] * g.b[3]); fnSize[side < 16 ? 'small' : side < 32 ? 'medium' : 'large']++; if (fns.length < 400) fns.push(`${it.name}:${g.c}:${Math.round(side)}px`); });
  });
  const res = {}; for (const c of CLS) { const { tp, fp, fn } = tot[c], p = tp + fp ? tp / (tp + fp) : null, r = tp + fn ? tp / (tp + fn) : null; res[c] = { tp, fp, fn, n: tp + fn, precision: p == null ? null : +p.toFixed(3), recall: r == null ? null : +r.toFixed(3), f1: p && r ? +(2 * p * r / (p + r)).toFixed(3) : 0 }; }
  return { ...res, fp_examples: fps.slice(0, 15), fn_examples: fns.slice(0, 15), fn_by_size: fnSize };
}
