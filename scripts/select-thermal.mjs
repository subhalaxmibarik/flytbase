// Thermal pipeline selection on VAL, then one run on TEST. Nothing here trains a model; it chooses between existing ONNX detectors and input rules.
//   node scripts/select-thermal.mjs val    -> scores every candidate on val, writes the choice to public/models/thermal-selection.json (test is not opened)
//   node scripts/select-thermal.mjs test   -> reads that file, scores ONLY the chosen candidates (+ the shipped baseline) on test once, appends to the same file; refuses to run twice
// Candidate = model x input mode x score threshold, scored at IoU 0.5 against the dataset's own boxes (DontCare regions ignored).
// Objective (fixed here, before any number was seen for the new models): mean of person F1 and car F1 on val. Bike is reported but not used: HIT-UAV has few and tiny ones.
// Inputs: cached detections from scripts/eval-heldout.mjs (dets-<model>-<split>.json, dets-tiles-<model>-<split>.json) and scripts/infer-cache.mjs (x-<model>-<split>.json).
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { score, CLS } from './lib/thermal-lib.mjs';
const [STAGE, DIR = '/tmp/heldout'] = process.argv.slice(2), OUT = new URL('../public/models/thermal-selection.json', import.meta.url).pathname;
const MODELS = { yolox_nano: 416, yolox_tiny: 416, yolox_s: 640, yolox_m: 640 }, MB = { yolox_nano: 3.7, yolox_tiny: 20.2, yolox_s: 35.9, yolox_m: 101.3 };
const MODES = ['native', 'invert', 'tile2', 'tile3'], THS = [.3, .2, .15], COST = { native: 1, invert: 1, tile2: 4, tile3: 9 }; // model runs per picture
const BROWSER_MB = 40; // anything bigger than this is not a sane in-browser download for a static site; stated, not measured
const rd = f => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
function load(model, split) { // -> {mode: dets[], ms: {mode: ms}}
  const a = rd(`${DIR}/dets-${model}-${split}.json`), t = rd(`${DIR}/dets-tiles-${model}-${split}.json`), x = rd(`${DIR}/x-${model}-${split}.json`), o = {}, ms = {};
  if (a) { o.native = a.none; o.invert = a.invert; ms.native = ms.invert = a.ms; }
  if (t) { o.tile2 = t.tile2; o.tile3 = t.tile3; }
  if (x) for (const m of MODES) if (x[m]) { o[m] = x[m]; ms[m] = x.ms?.[m]; }
  return { o, ms };
}
const f1 = r => r.precision == null || r.recall == null || r.precision + r.recall === 0 ? 0 : 2 * r.precision * r.recall / (r.precision + r.recall);
const row = (items, dets, th) => { const s = score(items, dets, th, .5); return { ...Object.fromEntries(CLS.map(c => [c, { tp: s[c].tp, fp: s[c].fp, fn: s[c].fn, n: s[c].n, precision: s[c].precision, recall: s[c].recall, f1: +f1(s[c]).toFixed(3) }])), objective: +((f1(s.person) + f1(s.car)) / 2).toFixed(3), fn_by_size: s.fn_by_size }; };
function evaluate(split, only) {
  const items = JSON.parse(readFileSync(`${DIR}/${split}.json`, 'utf8')), rows = [];
  for (const model of Object.keys(MODELS)) { const { o, ms } = load(model, split);
    for (const mode of MODES) if (o[mode]) for (const th of THS) { if (only && !only.some(c => c.model === model && c.mode === mode && c.th === th)) continue;
      const base = ms.invert ?? ms.native, measured = ms[mode] != null; rows.push({ model, mode, th, size_mb: MB[model], ms_per_picture: measured ? +ms[mode].toFixed(0) : base != null ? +(base * COST[mode]).toFixed(0) : null, ms_estimated: !measured, model_runs: COST[mode], ...row(items, o[mode], th) }); } }
  return { items: items.length, rows };
}
if (STAGE === 'val') {
  const v = evaluate('val'), by = (a, b) => b.objective - a.objective || a.model_runs - b.model_runs;
  const best = [...v.rows].sort(by)[0], deployable = v.rows.filter(r => r.size_mb <= BROWSER_MB), bestDeployable = [...deployable].sort(by)[0], single = deployable.filter(r => r.model_runs === 1), bestSingle = [...single].sort(by)[0];
  const baseline = v.rows.find(r => r.model === 'yolox_tiny' && r.mode === 'invert' && r.th === .3); // what the app ships today
  const sel = { dataset: 'HIT-UAV official splits', objective: 'mean of person F1 and car F1 at IoU 0.5, chosen on val only', browser_mb_limit: BROWSER_MB, val: { pictures: v.items, rows: v.rows },
    chosen: { best_any: pick(best), best_deployable: pick(bestDeployable), best_single_pass_deployable: pick(bestSingle), shipped_baseline: pick(baseline) }, test: null,
    note: 'Val rows are generated. The test split is scored once, by "test", for the four chosen candidates only.' };
  writeFileSync(OUT, JSON.stringify(sel)); console.log(JSON.stringify(sel.chosen, null, 1)); console.log(v.rows.length, 'candidates scored on val');
} else if (STAGE === 'test') {
  const sel = JSON.parse(readFileSync(OUT, 'utf8')), cs = Object.values(sel.chosen), want = new Set(cs.map(c => `${c.model}|${c.mode}|${c.th}`));
  if (sel.test && sel.test.rows.length >= want.size) { console.error('test was already scored for every chosen candidate; refusing to run again'); process.exit(2); }
  const t = evaluate('test', cs), have = new Set(t.rows.map(r => `${r.model}|${r.mode}|${r.th}`)), missing = [...want].filter(k => !have.has(k));
  if (missing.length) { console.error('missing cached test detections for', missing.join(', '), '; the selection is frozen, run scripts/infer-cache.mjs for them (inference only) and retry'); process.exit(3); }
  sel.test = { pictures: t.items, rows: t.rows, scored_once: true }; writeFileSync(OUT, JSON.stringify(sel)); console.log('test rows', t.rows.length);
  for (const r of t.rows) console.log(r.model, r.mode, r.th, 'person', r.person.precision, r.person.recall, r.person.f1, 'car', r.car.precision, r.car.recall, r.car.f1, 'bike', r.bike.recall);
} else { console.error('usage: node scripts/select-thermal.mjs <val|test> [manifest-dir]'); process.exit(1); }
function pick(r) { return { model: r.model, mode: r.mode, th: r.th, size_mb: r.size_mb, model_runs: r.model_runs, val_objective: r.objective }; }
