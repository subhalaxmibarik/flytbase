// Does the shipped input format matter? Four ways of feeding the same pictures to the same model, on a fixed sample of val pictures that contain people.
//   shipped: BGR order, values 0..255, pad value 114      (the official YOLOX demo preprocessing)
//   RGB order | values divided by 255 (pad 114/255) | both
// On a grey picture R = G = B, so channel order cannot matter; it is tested on a colour-palette rendering as well.
// Usage: node scripts/eval-input-format.mjs <manifest-dir> <model.onnx> [n=60]     -> prints a table, writes public/models/input-format-ablation.json
import * as ort from 'onnxruntime-node'; import sharp from 'sharp'; import { readFileSync, writeFileSync } from 'node:fs';
import { decode, nms, INPUT } from '../public/engine/yolox.js';
const [DIR, MODEL, N = '60'] = process.argv.slice(2); if (!DIR || !MODEL) { console.error('usage: node scripts/eval-input-format.mjs <manifest-dir> <model.onnx> [n]'); process.exit(1); }
const val = JSON.parse(readFileSync(`${DIR}/val.json`, 'utf8')).filter(i => i.boxes.some(b => b.c === 'person')), step = Math.max(1, Math.floor(val.length / +N)), items = val.filter((_, i) => i % step === 0).slice(0, +N);
const sess = await ort.InferenceSession.create(MODEL), S = INPUT * INPUT;
const feed = (px, rw, rh, { rgb, unit }) => { const o = new Float32Array(3 * S).fill(unit ? 114 / 255 : 114), k = unit ? 1 / 255 : 1; for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const i = (y * rw + x) * 4, p = y * INPUT + x, a = rgb ? 0 : 2, c = rgb ? 2 : 0; o[p] = px[i + a] * k; o[S + p] = px[i + 1] * k; o[2 * S + p] = px[i + c] * k; } return o; };
const iou = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0] + a[2], b[0] + b[2]), y1 = Math.min(a[1] + a[3], b[1] + b[3]), i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a[2] * a[3] + b[2] * b[3] - i); };
const rainbow = [[0, 0, 128], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0]], lerp = v => { const t = v / 255 * 5, i = Math.min(4, Math.floor(t)), f = t - i; return rainbow[i].map((c, k) => c + (rainbow[i + 1][k] - c) * f); };
const rows = [];
for (const [picture, prep] of [['grey, inverted (shipped rule)', (b, i) => { for (let j = 0; j < b.length; j += 4) { b[j] = b[j + 1] = b[j + 2] = 255 - b[j]; } }], ['rainbow-palette rendering, no inversion', b => { for (let j = 0; j < b.length; j += 4) { const [r, g, bl] = lerp(b[j]); b[j] = r; b[j + 1] = g; b[j + 2] = bl; } }]])
  for (const [name, opt] of [['BGR, 0-255 (shipped)', { rgb: false, unit: false }], ['RGB, 0-255', { rgb: true, unit: false }], ['BGR, /255', { rgb: false, unit: true }], ['RGB, /255', { rgb: true, unit: true }]]) {
    let tp = 0, fp = 0, gt = 0;
    for (const it of items) { const { data, info } = await sharp(it.file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), w = info.width, h = info.height, r = Math.min(INPUT / w, INPUT / h), rw = Math.floor(w * r), rh = Math.floor(h * r);
      const px = await sharp(Buffer.from(data), { raw: { width: w, height: h, channels: 4 } }).resize(rw, rh, { fit: 'fill' }).raw().toBuffer(); prep(px);
      const dets = nms(decode((await sess.run({ images: new ort.Tensor('float32', feed(px, rw, rh, opt), [1, 3, INPUT, INPUT]) })).output.data, { size: INPUT, score: .3 }), .45).filter(d => d.cls === 0).map(d => [d.x0 / r, d.y0 / r, (d.x1 - d.x0) / r, (d.y1 - d.y0) / r]), g = it.boxes.filter(b => b.c === 'person'), used = new Set(); gt += g.length;
      for (const d of dets) { let best = -1, bv = 0; g.forEach((b, k) => { if (!used.has(k)) { const v = iou(d, b.b); if (v > bv) { bv = v; best = k; } } }); if (best >= 0 && bv >= .5) { used.add(best); tp++; } else fp++; } }
    rows.push({ picture, input: name, pictures: items.length, people: gt, tp, fp, recall: +(tp / gt).toFixed(3), precision: tp + fp ? +(tp / (tp + fp)).toFixed(3) : null }); console.log(`${picture.padEnd(42)} ${name.padEnd(22)} tp ${String(tp).padStart(4)} fp ${String(fp).padStart(4)} recall ${(tp / gt).toFixed(3)}`);
  }
writeFileSync(new URL('../public/models/input-format-ablation.json', import.meta.url).pathname, JSON.stringify({ model: MODEL.split('/').pop(), note: 'Person class, score 0.3, IoU 0.5, a fixed sample of HIT-UAV val pictures that contain people. A sample, not the test split.', rows }, null, 1));
