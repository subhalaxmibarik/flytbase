import test from 'node:test';
import assert from 'node:assert/strict';
import { INPUT, ANCHORS, NC, scaleFor, letterbox, decode, nms, postprocess } from '../public/engine/yolox.js';
import { iou, compare, meanScore } from '../public/engine/evidence.js';

/** A fake network output: everything is background, then place objects at chosen anchors. */
const blank = () => { const o = new Float32Array(ANCHORS * (5 + NC)); for (let i = 0; i < ANCHORS; i++) o[i * 85 + 4] = 0; return o; };
const put = (o, anchor, { dx = 0, dy = 0, lw = 0, lh = 0, obj = .9, cls = 0, p = .9 }) => { const k = anchor * 85; o[k] = dx; o[k + 1] = dy; o[k + 2] = lw; o[k + 3] = lh; o[k + 4] = obj; o[k + 5 + cls] = p; };
const anchorAt = (stride, gx, gy) => { let i = 0; for (const s of [8, 16, 32]) { const n = INPUT / s; if (s === stride) return i + gy * n + gx; i += n * n; } };

test('yolox: the model has 3549 anchors at 416 px', () => assert.equal(ANCHORS, 3549));
test('yolox: letterbox scale keeps aspect ratio', () => { assert.deepEqual(scaleFor(640, 384), { r: .65, rw: 416, rh: 249 }); assert.deepEqual(scaleFor(300, 600), { r: 416 / 600, rw: 208, rh: 416 }); });
test('yolox: letterbox is BGR, 0..255, padded with 114', () => { const rgba = new Uint8Array([255, 10, 20, 255]); const t = letterbox(rgba, 1, 1, 4); const S = 16; assert.deepEqual([t[0], t[S], t[2 * S]], [20, 10, 255]); assert.equal(t[1], 114); assert.equal(t[S + 5], 114); });
test('yolox: decode places a person box from the grid and stride', () => {
  const o = blank(); put(o, anchorAt(8, 10, 20), { dx: .5, dy: .25, lw: Math.log(2), lh: Math.log(4), cls: 0 });
  const [c] = decode(o); assert.equal(c.cls, 0); assert.ok(Math.abs(c.score - .81) < 1e-6);
  assert.deepEqual([c.x0, c.y0, c.x1, c.y1].map(v => +v.toFixed(2)), [(10.5 * 8 - 8), (20.25 * 8 - 16), (10.5 * 8 + 8), (20.25 * 8 + 16)]);
});
test('yolox: score is objectness times class probability', () => { const o = blank(); put(o, 100, { obj: .5, p: .5 }); assert.equal(decode(o, { score: .3 }).length, 0); put(o, 100, { obj: .8, p: .8 }); assert.equal(decode(o, { score: .3 }).length, 1); });
test('yolox: classes the watch does not care about are dropped', () => { const o = blank(); put(o, 100, { cls: 56 }); assert.equal(decode(o).length, 0); put(o, 101, { cls: 2 }); assert.equal(decode(o)[0].cls, 2); });
test('yolox: NMS keeps the stronger of two overlapping boxes and both of two apart', () => {
  const a = { score: .9, x0: 0, y0: 0, x1: 10, y1: 10 }, b = { score: .6, x0: 1, y0: 1, x1: 11, y1: 11 }, c = { score: .7, x0: 50, y0: 50, x1: 60, y1: 60 };
  assert.deepEqual(nms([b, a, c]).map(x => x.score), [.9, .7]);
});
test('yolox: postprocess returns fractions of the ORIGINAL picture with the measured score', () => {
  const o = blank(); put(o, anchorAt(16, 13, 6), { dx: 0, dy: 0, lw: Math.log(40 / 16), lh: Math.log(80 / 16), cls: 2, obj: .9, p: .8 });
  const [d] = postprocess(o, 640, 384); const r = .65; assert.equal(d.label, 'Car'); assert.equal(d.score, .72);
  assert.ok(Math.abs(d.box[0] - (13 * 16 - 20) / r / 640) < 1e-3); assert.ok(Math.abs(d.box[2] - 40 / r / 640) < 1e-3);
});
test('yolox: nothing in view gives no boxes (no invented objects)', () => assert.deepEqual(postprocess(blank(), 640, 384), []));
test('yolox: boxes are clamped inside the picture', () => { const o = blank(); put(o, anchorAt(8, 0, 0), { lw: Math.log(10), lh: Math.log(10) }); const [d] = postprocess(o, 416, 416); assert.ok(d.box[0] >= 0 && d.box[1] >= 0); });

/* ---- comparing detectors ---- */
test('compare: IoU of identical and disjoint boxes', () => { assert.equal(iou([0, 0, .5, .5], [0, 0, .5, .5]), 1); assert.equal(iou([0, 0, .1, .1], [.5, .5, .1, .1]), 0); });
test('compare: one-to-one matching, and a class mismatch never matches', () => {
  const live = [{ label: 'Person', box: [.1, .1, .1, .2] }, { label: 'Car', box: [.5, .5, .2, .2] }], stored = [{ label: 'Person', box: [.11, .1, .1, .2] }, { label: 'Person', box: [.5, .5, .2, .2] }];
  const r = compare(live, stored); assert.equal(r.pairs.length, 1); assert.equal(r.onlyLive.length, 1); assert.equal(r.onlyStored.length, 1);
});
test('compare: mean score is null when nothing was measured', () => { assert.equal(meanScore([{ score: null }]), null); assert.equal(meanScore([{ score: .5 }, { score: .7 }]), .6); });
