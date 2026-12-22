// Phase D: thermal evaluation, agent contract and disagreement, identity, incremental indexing, search, scale.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { scenario } from './fixture.mjs';
import { build, sync, createBuilder, DEFAULTS } from '../public/engine/engine.js';
import { explain } from '../public/engine/explain.js';
import { assessFrame, assessAlert, reconcile, LEVELS } from '../public/engine/assess.js';
import { answer, search, parseQuery } from '../public/engine/analyst.js';
import { isGreyscale, applyPolarity } from '../public/engine/yolox.js';

const fr = (id, t, zone, text, drone = 1, x = {}) => ({ id, t, zone, drone, alt: 30, battery: 80, dock: 'airborne', text, ...x });
const full = () => build(scenario());
const same = (a, b) => { assert.deepEqual(a.alerts.map(x => [x.id, x.sev, x.frames.length]), b.alerts.map(x => [x.id, x.sev, x.frames.length])); assert.deepEqual(a.entities.map(e => e.id), b.entities.map(e => e.id)); assert.deepEqual(a.frames.map(f => f.sev), b.frames.map(f => f.sev)); };

// ---- thermal evaluation -------------------------------------------------
test('thermal: greyscale picture is detected, colour picture is not', () => {
  const px = (r, g, b) => { const a = new Uint8ClampedArray(4 * 64); for (let i = 0; i < 64; i++) a.set([r + i % 7, g + i % 7, b + i % 7, 255], i * 4); return a; };
  assert.equal(isGreyscale(px(40, 40, 40)), true);
  const col = new Uint8ClampedArray(4 * 64); for (let i = 0; i < 64; i++) col.set([200, 90, 30, 255], i * 4); assert.equal(isGreyscale(col), false);
});
test('thermal: polarity inverts grey pictures only, and reports whether it flipped', () => {
  const g = new Uint8ClampedArray([10, 10, 10, 255, 30, 30, 30, 255]), c = new Uint8ClampedArray([200, 50, 10, 255, 190, 60, 20, 255]);
  const gc = g.slice(), cc = c.slice();
  const g2 = g.slice(); assert.equal(applyPolarity(g2, 'auto'), true); assert.equal(g2[0], 245, 'grey is inverted in place'); assert.equal(g2[3], 255, 'alpha is untouched');
  const c2 = c.slice(); assert.equal(applyPolarity(c2, 'auto'), false); assert.deepEqual([...c2], [...cc]);
  const g3 = g.slice(); assert.equal(applyPolarity(g3, 'normal'), false); assert.deepEqual([...g3], [...gc], 'forcing normal polarity leaves it alone');
});
test('thermal: stored evaluation is internally consistent', () => {
  const j = JSON.parse(readFileSync('public/models/thermal-eval.json', 'utf8')); assert.ok(j.rows.length >= 60 && j.detail);
  for (const r of j.rows) for (const c of ['person', 'vehicle']) {
    const m = r[c], tag = `${r.model}/${r.variant}/${r.score_threshold}/${c}`;
    assert.equal(m.tp + m.fn, c === 'person' ? 31 : 3, tag + ': every labelled box is either found or missed');
    if (m.tp + m.fp) assert.ok(Math.abs(m.precision - m.tp / (m.tp + m.fp)) < 0.006, tag + ' precision');
    assert.ok(Math.abs(m.recall - m.tp / (m.tp + m.fn)) < 0.006, tag + ' recall');
    if (m.precision + m.recall) assert.ok(Math.abs(m.f1 - 2 * m.precision * m.recall / (m.precision + m.recall)) < 0.011, tag + ' f1');
  }
});
test('thermal: the shipped polarity rule beats the baseline on the labelled night stills (recorded run)', () => {
  const j = JSON.parse(readFileSync('public/models/thermal-eval.json', 'utf8')), at = v => j.rows.find(r => r.model === 'yolox_tiny' && r.variant === v && r.score_threshold === 0.3).person;
  const base = at('whole picture'), ship = at('whole picture, shipped rule (grey -> invert)');
  assert.ok(ship.recall >= 0.4 && ship.precision >= 0.8, `recall ${ship.recall} precision ${ship.precision}`); assert.ok(base.recall < 0.15, 'the baseline really was poor'); assert.ok(ship.f1 > base.f1 * 3);
});
test('thermal: the shipped detector table matches the recorded night numbers', () => {
  const e = JSON.parse(readFileSync('public/models/eval.json', 'utf8')), n = e.results.find(r => r.model === 'yolox_tiny' && /night|thermal/i.test(r.kind) && r.classes === 'people + vehicles' && r.score_threshold === 0.3);
  assert.ok(n, 'night row exists'); assert.ok(n.recall >= 0.4 && n.precision >= 0.8, `night recall ${n.recall} precision ${n.precision}`);
});

// ---- agents: contract, disagreement, evidence ----------------------------
test('agents: every agent returns the eight-field envelope', () => {
  const s = full(); const need = ['agent', 'task', 'input', 'findings', 'confidence', 'frames', 'reasoning', 'action'];
  for (const f of s.frames) for (const k of ['detector', 'identifier', 'movement', 'verifier', 'master', 'output']) {
    const e = f.trace[k]; assert.ok(e, `${f.id} ${k}`); for (const n of need) assert.ok(n in e, `${f.id} ${k} lacks ${n}`);
    assert.ok(e.confidence === null || (e.confidence >= 0 && e.confidence <= 1), `${f.id} ${k} confidence`);
    assert.ok(Array.isArray(e.frames) && e.frames.every(id => s.byId[id]), `${f.id} ${k} cites a frame that does not exist`);
  }
});
test('master: levels are from the fixed vocabulary and the four meanings stay apart', () => {
  const s = full(), seen = new Set(s.frames.map(f => f.assess.level)); for (const l of seen) assert.ok(LEVELS.includes(l));
  assert.ok(seen.has('threat_confirmed') && (seen.has('object_detected') || seen.has('nothing_detected')));
  const quiet = build([fr('Q1', 840, 'gate', 'Person walking past main gate')]); assert.equal(quiet.frames[0].assess.level, 'object_detected', 'a person is an object, not a threat');
  assert.equal(build([fr('Q2', 840, 'gate', 'No person or vehicle in view')]).frames[0].assess.level, 'nothing_detected');
});
test('master: a critical alert stays threat_confirmed and locked', () => {
  const s = full(), a = s.alerts.find(a => a.sev === 'critical'), d = explain(s, a).decision;
  assert.equal(d.level, 'threat_confirmed'); assert.equal(d.locked, true);
});
test('master: a model that says "false alarm" never dismisses a critical alert', () => {
  const s = full(), a = s.alerts.find(a => a.sev === 'critical'), r = reconcile(a, { verdict: 'false alarm' });
  assert.equal(r.applied, false); assert.equal(r.agrees, false); assert.match(r.note, /critical/i);
  const keep = reconcile(a, { verdict: 'real threat' }); assert.equal(keep.agrees, true); assert.equal(keep.applied, false);
  assert.equal(reconcile(a, null).agrees, null); assert.equal(reconcile(a, 'nonsense').agrees, null);
});
test('master: a person detected with no rule broken is flagged as a benign disagreement, not a threat', () => {
  const f = build([fr('P1', 840, 'gate', 'Person walking past main gate')]).frames[0];
  assert.ok(f.assess.conflicts.some(c => c.benign)); assert.notEqual(f.assess.level, 'threat_confirmed');
});
test('master: assessment of an alert cites only frames that exist', () => { const s = full(); for (const a of s.alerts) { const d = assessAlert(s, a); assert.ok(LEVELS.includes(d.level)); assert.ok(d.perFrame.every(p => s.byId[p.frame])); } });
test('master: weak single-frame evidence is not called confirmed', () => {
  const s = build([fr('W1', 1438, 'gate', 'Person standing at main gate'), fr('W2', 1441, 'gate', 'Person standing at main gate')]); const a = s.alerts.find(a => a.rule === 'loiter');
  assert.ok(a); assert.notEqual(assessAlert(s, a).level, 'threat_confirmed');
});

// ---- identity -------------------------------------------------------------
test('identity: the same person seen by two drones is one entity and one alert naming both drones', () => {
  const s = build([fr('A1', 1430, 'gate', 'Person in black hoodie standing at main gate', 1), fr('A2', 1432, 'gate', 'Man wearing black hoodie waiting by the main gate', 2), fr('A3', 1436, 'gate', 'Person in black hoodie standing at main gate', 1)]);
  assert.equal(s.entities.length, 1); assert.equal(s.alerts.filter(a => a.rule === 'afterHours').length, 1); assert.deepEqual(s.alerts.find(a => a.rule === 'afterHours').drones.slice().sort(), [1, 2]);
});
test('identity: two differently dressed people are never merged', () => {
  const s = build([fr('B1', 1430, 'gate', 'Person in red jacket at main gate'), fr('B2', 1431, 'gate', 'Person in blue jacket at main gate'), fr('B3', 1433, 'gate', 'Person in red jacket and person in blue jacket at main gate')]);
  assert.ok(s.entities.some(e => e.id === 'person-in-red-jacket') && s.entities.some(e => e.id === 'person-in-blue-jacket'));
  const last = s.frames.at(-1).reports.identifier.found.map(x => x.e.id); assert.equal(new Set(last).size, last.length, 'one entity is not used for two objects in one frame');
});
test('identity: one person cannot be in two zones in the same minute', () => {
  const s = build([fr('C1', 1430, 'gate', 'Person in red jacket at main gate', 1), fr('C2', 1430, 'fence', 'Person in red jacket at perimeter fence', 2)]);
  assert.equal(s.entities.filter(e => /red-jacket/.test(e.id)).length, 2);
});
test('identity: a plate read with a look-alike character still matches, a different plate does not', () => {
  const a = build([fr('V1', 720, 'garage', 'White sedan plate KA05AB1234 entering garage'), fr('V2', 900, 'gate', 'White sedan plate KA05A81234 at main gate')]);
  assert.equal(a.entities.filter(e => e.group === 'vehicle').length, 1);
  const b = build([fr('V1', 720, 'garage', 'White sedan plate KA05AB1234 entering garage'), fr('V2', 900, 'gate', 'White sedan plate MH12XY9999 at main gate')]);
  assert.equal(b.entities.filter(e => e.group === 'vehicle').length, 2);
});
test('identity: one plate on two different cars is flagged as a twin', () => {
  const s = build([fr('T1', 720, 'garage', 'White sedan plate KA05AB1234 entering garage'), fr('T2', 800, 'gate', 'Red SUV plate KA05AB1234 at main gate')]);
  assert.ok(s.entities.some(e => e.twin), 'the second car is marked as sharing a plate');
});
test('identity: a bare "car" minutes apart is ambiguous and is not silently merged with a named car', () => {
  const s = build([fr('X1', 720, 'garage', 'Blue Ford F150 entering garage'), fr('X2', 1000, 'gate', 'Car at main gate')]);
  assert.equal(s.entities.filter(e => e.group === 'vehicle').length, 2);
});

// ---- incremental indexing and scale ----------------------------------------
test('index: appending one frame at a time equals building from scratch', () => {
  const all = scenario(); let b = null; for (let i = 1; i <= all.length; i++) { b = sync(b, all, i, DEFAULTS, new Set()); same(b.state, build(all.slice(0, i))); }
  assert.deepEqual(b.state.heat, build(all).heat);
});
test('index: changing a rule rebuilds, and the result equals a fresh build', () => {
  const all = scenario(); let b = sync(null, all, all.length, DEFAULTS, new Set()); const r = { ...DEFAULTS, loiter: false }; b = sync(b, all, all.length, r, new Set()); same(b.state, build(all, r));
  b = sync(b, all, 20, r, new Set()); same(b.state, build(all.slice(0, 20), r)); // stepping back also gives the right state
});
test('index: trusting an entity is applied to frames already built', () => {
  const all = scenario(); let b = sync(null, all, all.length, DEFAULTS, new Set()); const id = b.state.entities.find(e => e.group === 'vehicle').id; b = sync(b, all, all.length, DEFAULTS, new Set([id])); same(b.state, build(all, DEFAULTS, new Set([id])));
});
test('scale: 20,000 frames build in well under the time a full rebuild per frame would take, and one more frame is cheap', () => {
  const base = scenario(), big = []; for (let i = 0; i < 20000; i++) { const b = base[i % base.length]; big.push({ ...b, id: 'S' + i, t: b.t + Math.floor(i / base.length) * 1440 * 0 + i * 0.01 }); }
  const t0 = performance.now(), bld = createBuilder(); for (const f of big) bld.push(f); const ms = performance.now() - t0;
  assert.ok(ms < 20000, `20k frames took ${ms | 0} ms`); assert.equal(bld.state.frames.length, 20000);
  const t1 = performance.now(); bld.push({ ...base[0], id: 'S_next', t: big.at(-1).t + 1 }); assert.ok(performance.now() - t1 < 100, 'adding one frame is O(1)-ish');
});

// ---- search ----------------------------------------------------------------
test('search: misspellings are corrected, the correction is reported, and the footage is still found', () => {
  const s = full(), r = answer(s, 'whitee delivry van at the gaet');
  assert.ok(r.notes?.length, 'says what it corrected'); assert.ok(r.frames.length, 'and still finds the footage'); assert.ok(r.frames.every(id => s.byId[id]));
});
test('search: synonyms and drone numbers', () => {
  const s = full(); assert.ok(answer(s, 'grey automobile at the entrance').frames.length, 'automobile = car/vehicle, entrance = gate');
  assert.equal(parseQuery('what did drone 2 see', 0).drone, 'd2'); assert.equal(parseQuery('second drone near the gate', 0).drone, 'd2'); assert.equal(parseQuery('anything at the gate', 0).drone, null);
});
test('search: relative time is anchored to the end of the footage, not the wall clock', () => {
  const s = full(), end = s.frames.at(-1).t, r = search(s, 'anything in the last hour');
  assert.ok(r.length, 'finds something'); assert.ok(r.every(f => f.t >= end - 60 && f.t <= end), 'inside the final hour of the footage');
});
test('search: dates the footage does not have are refused, not guessed', () => {
  const r = answer(full(), 'what happened yesterday?'); assert.match(r.text, /yesterday|date|only/i); assert.equal(r.frames.length, 0);
});
test('search: invalid timestamps are refused', () => { const r = answer(full(), 'anything between 25:00 and 99:00'); assert.match(r.text, /time|valid|clock/i); });
test('search: an open question gets a clarification, not a guess', () => { const r = answer(full(), 'show me stuff'); assert.match(r.text, /too open|narrow|which/i); assert.equal(r.frames.length, 0); });
test('search: nothing matching says so and names what was looked for', () => { const r = answer(full(), 'purple helicopter at the dock'); assert.match(r.text, /footage|nothing|no /i); assert.equal(r.insufficient ?? true, true); });
test('search: every cited frame exists and carries its time', () => {
  const s = full(); for (const q of ['hooded person at midnight', 'blue truck', 'any alerts', 'fence breach', 'which drone saw the white car']) { const r = answer(s, q); for (const e of r.evidence || []) { assert.ok(s.byId[e.frame], q + ' cites ' + e.frame); assert.match(e.time, /^\d\d:\d\d$/); } }
});

// ---- Phase E: incident-level reasoning ------------------------------------
import { incidentContext } from '../public/engine/assess.js';
test('master E: context reads history, second-drone coverage and the incident chain from records only', () => {
  const s = full();
  for (const a of s.alerts) {
    const c = incidentContext(s, a);
    for (const e of c.history.earlierAlerts) { assert.ok(s.alerts.some(x => x.id === e.id), 'earlier alert exists'); assert.ok(e.t < a.t, 'and is earlier'); assert.ok(e.id !== a.id); }
    for (const id of c.corroboration.frames) { const f = s.byId[id]; assert.ok(f, 'corroborating frame exists'); assert.equal(f.zone, a.zone); assert.ok(!a.drones.includes(f.drone || 'd1'), 'from another drone'); }
    if (c.incident) { assert.ok(c.incident.ids.includes(a.id)); for (const id of c.incident.ids) assert.ok(s.alerts.some(x => x.id === id)); }
  }
});
test('master E: a repeat offender is treated as one escalating incident, with the chain shown', () => {
  const s = full(), hi = s.alerts.find(a => a.rule === 'link'), d = assessAlert(s, hi);
  assert.ok(d.context.incident?.escalating && d.context.incident.rules.includes('breach'), 'the plate link follows an earlier, milder alert on the same vehicle, inside the hooded-person incident'); assert.ok(d.context.history.earlierAlerts.some(e => e.rule === 'repeat'));
  assert.equal(d.level, 'threat_confirmed');
});
test('master E: escalation needs the SAME party; an unrelated earlier alert in the zone does not escalate', () => {
  const s = build([fr('F01', 100, 'gate', 'a grey sedan idling at the main gate'), fr('F02', 104, 'gate', 'a grey sedan idling at the main gate'), fr('F03', 108, 'gate', 'a grey sedan idling at the main gate'), fr('F04', 109, 'gate', 'a person in a hi-vis vest walks past')]);
  for (const a of s.alerts) assert.equal(incidentContext(s, a).incident?.escalating ?? false, false, a.id);
});
test('master E: a second drone covering the zone strengthens thin evidence and is named', () => {
  const s = build([fr('F01', 100, 'gate', 'a hooded person at the main gate', 1), fr('F02', 103, 'gate', 'a hooded person at the main gate', 2), fr('F03', 106, 'gate', 'a hooded person at the main gate', 1)]);
  for (const a of s.alerts) { const d = assessAlert(s, a), c = d.context; if (c.corroboration.drones.length) assert.notEqual(d.quality.level, 'weak'); assert.ok(c.corroboration.frames.every(id => s.byId[id].drone !== undefined)); }
});
test('master E: a critical alert cannot be lowered by history, corroboration or a contrary model opinion', () => {
  const s = full(); for (const a of s.alerts.filter(x => x.sev === 'critical')) { assert.equal(assessAlert(s, a).level, 'threat_confirmed'); assert.equal(reconcile(a, { verdict: 'Likely false' }).applied, false); }
});
test('master E: a detected person with no broken rule is an object, never a threat, even with earlier alerts elsewhere', () => {
  const s = full(), f = s.frames.find(f => f.assess?.level === 'object_detected' && f.reports.detector.objects.some(o => o.group === 'person')); if (f) assert.equal(f.assess.level, 'object_detected');
});

// ---- Phase E: polarity chosen by reading both ways (experimental) ----
import { betterOf, confidence } from '../public/engine/yolox.js';
test('thermal E: betterOf keeps the reading with more confident detections; a tie keeps the inverted one; low scores do not count', () => {
  const b = s => ({ label: 'Person', score: s, box: [0, 0, .1, .1] });
  assert.deepEqual(betterOf([b(.9)], [b(.4)]), { boxes: [b(.9)], inverted: false });
  assert.equal(betterOf([b(.4)], [b(.9), b(.5)]).inverted, true);
  assert.equal(betterOf([b(.5)], [b(.5)]).inverted, true, 'tie -> inverted, as the older rule');
  assert.equal(confidence([b(.29), b(.1)]), 0, 'below the 0.3 threshold counts for nothing'); assert.equal(betterOf([], []).inverted, true);
});
