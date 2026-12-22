// The stored held-out thermal results must be internally consistent and must not claim more than they measured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const J = JSON.parse(readFileSync(new URL('../public/models/heldout-eval.json', import.meta.url), 'utf8')), A = JSON.parse(readFileSync(new URL('../public/models/input-format-ablation.json', import.meta.url), 'utf8'));
const rows = (m, sp = 'test') => J.models[m].splits[sp].rows;
const get = (m, sub, pn, th = .3, iou = .5) => rows(m).find(r => r.subset === sub && r.pipeline.startsWith(pn) && r.th === th && r.iou === iou);

test('held-out: the official splits are used and sized as the dataset states', () => { for (const m of Object.values(J.models)) { assert.equal(m.splits.val.images, 290); assert.equal(m.splits.test.images, 579); } assert.match(J.dataset, /HIT-UAV/); });
test('held-out: tp + fn equals the ground-truth count for every row, class and pipeline (no box lost or invented)', () => {
  for (const [name, m] of Object.entries(J.models)) for (const r of m.splits.test.rows.filter(r => r.subset === 'all')) for (const c of ['person', 'car', 'bike']) assert.equal(r[c].tp + r[c].fn, m.splits.test.gt[c], `${name} ${r.pipeline} ${c}`);
});
test('held-out: precision, recall and F1 follow from tp, fp, fn', () => {
  for (const m of Object.values(J.models)) for (const r of m.splits.test.rows) for (const c of ['person', 'car', 'bike']) { const { tp, fp, fn, precision, recall, f1 } = r[c];
    if (tp + fp) assert.ok(Math.abs(precision - tp / (tp + fp)) < .002); if (tp + fn) assert.ok(Math.abs(recall - tp / (tp + fn)) < .002); if (precision && recall) assert.ok(Math.abs(f1 - 2 * precision * recall / (precision + recall)) < .003); }
});
test('held-out: the polarity strata add up, and real black-hot pictures are too few to support a claim', () => {
  const pc = J.models.yolox_tiny.splits.test.polarity_counts; assert.equal(Object.values(pc).reduce((a, b) => a + b, 0), 579); assert.ok(pc['black-hot'] < 30, 'black-hot people are rare in this dataset'); const sub = get('yolox_tiny', 'darker-than-ground people', 'as is'); assert.equal(sub.images, pc['black-hot']);
});
test('held-out: inverting grey pictures beats leaving them alone on the white-hot stratum, for both models', () => {
  for (const m of Object.keys(J.models)) assert.ok(get(m, 'brighter-than-ground people', 'shipped').person.f1 > 3 * get(m, 'brighter-than-ground people', 'as is').person.f1, m);
});
test('held-out: the fixed invert rule fails on a black-hot rendering and reading both ways repairs it (the reason for the default)', () => {
  for (const m of Object.keys(J.models)) { const bad = get(m, 'all', 'synthetic black-hot camera, shipped').person.f1, ok = get(m, 'all', 'synthetic black-hot camera, BOTH').person.f1; assert.ok(ok > 3 * bad, `${m} ${bad} -> ${ok}`); }
});
test('held-out: the headline recall stays low, and the doc does not claim otherwise', () => {
  const r = get('yolox_tiny', 'all', 'BOTH'); assert.ok(r.person.recall < .15, 'person recall of the shipped default'); assert.ok(r.car.recall < .2);
  const doc = readFileSync(new URL('../docs/EVALUATION.md', import.meta.url), 'utf8'); assert.match(doc, /No claim of general thermal detection accuracy/); assert.match(doc, /experimental/i);
});
test('held-out: colour-palette renderings are reported as failing, not hidden', () => { for (const m of Object.keys(J.models)) for (const p of ['synthetic iron', 'synthetic rainbow']) assert.ok(get(m, 'all', p).person.f1 < .05, `${m} ${p}`); });
test('input format: 0-255 input is required (dividing by 255 finds nothing) and channel order does not matter on grey pictures', () => {
  const g = A.rows.filter(r => r.picture.startsWith('grey')), by = n => g.find(r => r.input.startsWith(n));
  assert.ok(by('BGR, 0-255').tp > 0); assert.equal(by('RGB, 0-255').tp, by('BGR, 0-255').tp, 'R = G = B on grey'); assert.equal(by('BGR, /255').tp, 0); assert.equal(by('RGB, /255').tp, 0);
});
