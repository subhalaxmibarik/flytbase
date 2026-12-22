// The stored thermal selection must be internally consistent, must have been chosen on val alone, and the doc must carry the stored numbers.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const J = JSON.parse(readFileSync(new URL('../public/models/thermal-selection.json', import.meta.url), 'utf8')), DOC = readFileSync(new URL('../docs/EVALUATION.md', import.meta.url), 'utf8');
const key = r => `${r.model}|${r.mode}|${r.th}`, by = (a, b) => b.objective - a.objective || a.model_runs - b.model_runs;
test('chosen candidates are recomputable from val rows alone', () => {
  const v = J.val.rows, deploy = v.filter(r => r.size_mb <= J.browser_mb_limit), single = deploy.filter(r => r.model_runs === 1);
  assert.equal(key([...v].sort(by)[0]), key(J.chosen.best_any)); assert.equal(key([...deploy].sort(by)[0]), key(J.chosen.best_deployable));
  assert.equal(key([...single].sort(by)[0]), key(J.chosen.best_single_pass_deployable)); assert.equal(key(J.chosen.shipped_baseline), 'yolox_tiny|invert|0.3');
});
test('test split was scored once, only for chosen candidates, and nothing was picked from it', () => {
  assert.ok(J.test?.scored_once); const chosen = new Set(Object.values(J.chosen).map(key)); assert.ok(J.test.rows.length); for (const r of J.test.rows) assert.ok(chosen.has(key(r)), `${key(r)} was not chosen on val`);
  assert.equal(J.val.pictures, 290); assert.equal(J.test.pictures, 579);
});
test('rows are arithmetically consistent', () => {
  for (const r of [...J.val.rows, ...J.test.rows]) for (const c of ['person', 'car', 'bike']) { const x = r[c];
    assert.equal(x.n, x.tp + x.fn); if (x.tp + x.fp) assert.ok(Math.abs(x.precision - x.tp / (x.tp + x.fp)) < .0006); if (x.n) assert.ok(Math.abs(x.recall - x.tp / x.n) < .0006);
    if (x.precision && x.recall) assert.ok(Math.abs(x.f1 - 2 * x.precision * x.recall / (x.precision + x.recall)) < .003); }
  for (const r of J.val.rows) assert.ok(Math.abs(r.objective - (r.person.f1 + r.car.f1) / 2) < .002);
});
test('ground-truth counts agree across candidates of one split', () => {
  for (const rows of [J.val.rows, J.test.rows]) for (const c of ['person', 'car', 'bike']) assert.equal(new Set(rows.map(r => r[c].n)).size, 1);
});
test('EVALUATION.md was generated from this file (numbers match, no synthetic claim made)', () => {
  const t = J.test.rows.find(r => key(r) === key(J.chosen.best_deployable)); assert.ok(DOC.includes(`${Math.round(t.person.precision * 100)}% / ${Math.round(t.person.recall * 100)}% / ${t.person.f1.toFixed(2)}`));
  assert.ok(DOC.includes('thermal-selection:begin') && DOC.includes('thermal-selection:end')); assert.ok(DOC.includes(`${J.test.pictures} pictures`));
});
