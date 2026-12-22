// Regression tests for defects found in the audit. Each one failed before the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenario } from '../public/engine/scenario.js';
import { build, DEFAULTS } from '../public/engine/engine.js';
import { answer, search, summarize } from '../public/engine/analyst.js';
import { attach } from '../public/engine/evidence.js';
import { FOOTAGE } from '../public/js/footage.js';

const watch = (rules = {}) => build(attach(scenario(), FOOTAGE), { ...DEFAULTS, ...rules });
const one = (t, zone, text, x = {}) => ({ id: 'T' + t + (x.id || ''), t, zone, alt: 30, battery: 80, dock: 'airborne', text, origin: 'scenario_text', ...x });

/* ---- query engine ---- */
test('query: "suspicious activities after midnight" means alerts after midnight', () => { const s = watch(), a = answer(s, 'Show suspicious activities after midnight.'); assert.ok(a.frames.length > 0); assert.ok(a.frames.every(id => s.byId[id].t >= 1440)); assert.match(a.text, /alerts?/); });
test('query: "which vehicle entered the property twice" finds the hatchback', () => { const a = answer(watch(), 'Which vehicle entered the property twice?'); assert.match(a.text, /White hatchback: 2 visits/); assert.equal(a.frames.length, 2); });
test('query: a vehicle seen once is not a repeat', () => assert.doesNotMatch(answer(watch(), 'Which vehicle came back?').text, /Red sedan/));
test('query: "how many times did a person visit the main gate" counts gate visits only', () => { const a = answer(watch(), 'How many times did a person visit the main gate?'); assert.match(a.text, /Person: 1 visit to the main gate/); assert.doesNotMatch(a.text, /fence|garage/); });
test('query: visit counts are zone-aware (a person at the fence is not a gate visit)', () => { const a = answer(watch(), 'How many times did a person visit the perimeter fence?'); assert.match(a.text, /visit to the perimeter fence/); });
test('query: a time window summarises only that window', () => { const a = answer(watch(), 'What happened between 11 PM and 1 AM?'); assert.match(a.text, /^Between 23:00 and 01:00/); assert.match(a.text, /main gate at 00:01/); assert.doesNotMatch(a.text, /hatchback/); });
test('query: an empty window says so instead of inventing', () => assert.match(answer(watch(), 'What happened between 13:00 and 14:00?').text, /Nothing in the index|quiet/));
test('query: a miss names what was asked and what the index holds', () => { const a = answer(watch(), 'Show all truck events.'); assert.match(a.text, /^Nothing in the index matches "truck"/); assert.match(a.text, /vehicles/); assert.deepEqual(a.frames, []); });
test('query: trailing punctuation is not part of the search', () => assert.deepEqual(search(watch(), 'show all car events.').map(f => f.id), search(watch(), 'show all car events').map(f => f.id)));
test('summary: lists every loitering place, in time order', () => { const s = summarize(watch()); assert.ok(s.indexOf('main gate at 00:01') < s.indexOf('perimeter fence at 00:14')); });

/* ---- battery ---- */
test('battery: already returning to dock is only a low alert, with a different action', () => { const a = watch().alerts.find(x => x.rule === 'battery'); assert.equal(a.sev, 'low'); assert.match(a.action, /Watch the return/); assert.ok(a.reasons.includes('already returning to dock')); });
test('battery: low and still airborne is medium, return to dock', () => { const a = build([one(600, 'gate', 'Main gate clear', { battery: 15 })]).alerts[0]; assert.equal(a.sev, 'medium'); assert.equal(a.action, 'Return to dock'); });
test('battery: at 10% it is critical even when returning', () => assert.equal(build([one(600, 'dock', 'Docking pad clear', { battery: 9, dock: 'returning' })]).alerts[0].sev, 'critical'));
test('battery: docked and charging never alerts', () => assert.equal(build([one(600, 'dock', 'Docking pad clear', { battery: 12, dock: 'docked' })]).alerts.length, 0));

/* ---- detector evidence ---- */
test('detector: text and boxes that disagree are reported, not hidden', () => { const r = watch().byId.F20.reports.detector; assert.equal(r.counts.boxes.person, 2); assert.equal(r.counts.text.person, 1); assert.match(r.conflicts[0], /names 1 person, detector boxed 2/); assert.match(r.say, /boxed 2/); });
test('detector: every object says where it came from', () => watch().frames.forEach(f => f.reports.detector.objects.forEach(o => assert.equal(o.source, 'scenario_text'))));
test('detector: stored boxes carry no invented score', () => { const f = watch().byId.F20; assert.equal(f.det.source, 'dataset_label'); assert.ok(f.det.boxes.every(b => b.score === null)); assert.equal(f.reports.detector.confidence, null); });
test('detector: clip boxes are labelled precomputed, not live', () => assert.equal(watch().byId.F03.det.source, 'precomputed_yolox'));
test('detector: a measured score is carried through', () => { const f = one(1500, 'gate', 'Person at main gate', { det: { source: 'live_yolox', boxes: [{ label: 'Person', box: [.4, .4, .1, .2], score: .8 }, { label: 'Person', box: [.6, .4, .1, .2], score: .6 }] } }); assert.equal(build([f]).frames[0].reports.detector.confidence, .7); });
test('group: three people boxed at night raise a group alert even if the text says nothing', () => { const boxes = [0, 1, 2].map(i => ({ label: 'Person', box: [.1 + i * .2, .4, .05, .1], score: .7 })); const s = build([one(1500, 'fence', 'People near perimeter fence', { det: { source: 'live_yolox', boxes } })]); const g = s.alerts.find(a => a.rule === 'group'); assert.ok(g); assert.ok(g.reasons[0].includes('3 people boxed')); });
test('group: three people boxed in daylight raise nothing', () => { const boxes = [0, 1, 2].map(i => ({ label: 'Person', box: [.1 + i * .2, .4, .05, .1], score: .7 })); assert.ok(!build([one(780, 'fence', 'People near perimeter fence', { det: { source: 'live_yolox', boxes } })]).alerts.some(a => a.rule === 'group')); });

/* ---- structured agent output ---- */
test('trace: every frame has JSON-safe output for all six agents', () => watch().frames.forEach(f => { const j = JSON.parse(JSON.stringify(f.trace)); assert.deepEqual(Object.keys(j), ['detector', 'identifier', 'movement', 'verifier', 'master', 'output']); }));
test('trace: master decision and finding agree with the alert', () => { const f = watch().byId.F20; assert.equal(f.trace.master.decision, 'raise'); assert.ok(f.trace.verifier.findings.some(x => x.rule === 'loiter')); });

/* ---- explainable alerts ---- */
import { explain, reason } from '../public/engine/explain.js';
import { applyOp, emptyRoom } from '../public/engine/room.js';
import { incidentId } from '../public/engine/core.js';
const loiter = s => s.alerts.find(a => a.rule === 'loiter' && a.zone === 'gate');
test('explain: answers all eight questions for the 00:01 gate loiterer', () => {
  const s = watch(), x = explain(s, loiter(s), DEFAULTS);
  assert.match(x.what.summary, /Person loitering at main gate/); assert.equal(x.where.zone, 'main gate'); assert.equal(x.when.from, '00:01'); assert.ok(x.when.afterHours);
  assert.ok(x.evidence.length >= 1 && x.evidence.every(e => e.frame && e.clock)); assert.ok(x.history.length >= 1);
  assert.ok(x.why.length >= 2); assert.equal(x.agents.length, 6); assert.ok(x.next.length >= 3);
});
test('explain: thresholds are quoted from the live rules, not hard-coded', () => { const s = watch({ loiterMin: 2 }); const x = explain(s, loiter(s), { ...DEFAULTS, loiterMin: 2 }); assert.ok(x.why.some(w => /limit is 2 min/.test(w))); });
test('explain: the score is labelled as a rule score, never as accuracy', () => { const s = watch(), x = explain(s, loiter(s)); assert.match(x.score.basis, /not a measured accuracy/); });
test('explain: scripted evidence is called scripted', () => { const s = watch(), x = explain(s, loiter(s)); assert.ok(x.limits.some(l => /Scripted description/.test(l))); });
test('explain: stored boxes are called stored, not live', () => { const s = watch(), x = explain(s, loiter(s)); assert.ok(x.limits.some(l => /Dataset annotation/.test(l))); });
test('explain: a repeat vehicle lists its earlier visit as history', () => { const s = watch(), a = s.alerts.find(x => x.rule === 'repeat'), h = explain(s, a).history.join(' '); assert.match(h, /seen before at main gate 12:00/); assert.match(h, /2 visits/); });
test('explain: a corroborated alert says which drones agreed', () => { const s = watch(), a = s.alerts.find(x => x.rule === 'group'), x = explain(s, a); assert.deepEqual([...x.where.drones].sort(), ['d1', 'd2']); assert.match(x.verification.label, /2 drones/); assert.ok(x.why.some(w => /2 drones reported/.test(w))); });
test('explain: output is JSON-safe', () => { const s = watch(); for (const a of s.alerts) JSON.parse(JSON.stringify(explain(s, a))); });
test('explain: every rule has a plain-language why and next steps', () => { for (const [k, r] of Object.entries(RULES_())) assert.ok(r.why && r.steps.length >= 2 && r.cat, k); });
import { RULES } from '../public/engine/core.js';
const RULES_ = () => RULES;
test('explain: unknown reason codes still read as a sentence', () => assert.equal(reason('something odd'), 'Something odd.'));

/* ---- verification and incident ids ---- */
test('verification: one frame, one drone needs more evidence and says what to do', () => { const s = build([one(1500, 'gate', 'Person at main gate')]); const a = s.alerts[0]; assert.equal(a.verify.level, 'single-frame'); assert.match(a.verify.need, /another pass over the main gate/); });
test('verification: persisting across frames upgrades it', () => { const s = build([one(1500, 'gate', 'Person at main gate', { id: 'a' }), one(1503, 'gate', 'Person at main gate', { id: 'b' })]); assert.equal(s.alerts.find(a => a.rule === 'loiter').verify.level, 'multi-frame'); });
test('verification: telemetry alerts are confirmed by telemetry', () => assert.equal(build([one(600, 'gate', 'Main gate clear', { battery: 15 })]).alerts[0].verify.level, 'telemetry'));
test('incident ids are stable and distinct', () => { const s = watch(); const ids = s.alerts.map(a => incidentId(a.id)); assert.equal(new Set(ids).size, ids.length); assert.deepEqual(ids, watch().alerts.map(a => incidentId(a.id))); assert.match(ids[0], /^INC-[0-9A-Z]{3}$/); });

/* ---- alert lifecycle ---- */
const A = { id: 'a', name: 'Asha' };
test('lifecycle: false positive keeps who, when and why', () => { const d = applyOp(emptyRoom(), { op: 'status', id: 'x', s: 'fp', reason: 'Staff member on a break', label: 'loitering at main gate' }, A, 5); assert.deepEqual(d.status.x, { s: 'fp', by: 'Asha', at: 5, reason: 'Staff member on a break' }); assert.match(d.feed[0].text, /dismissed as a false positive: loitering/); });
test('lifecycle: acknowledge, resolve and reopen all work', () => { let d = applyOp(emptyRoom(), { op: 'status', id: 'x', s: 'ack' }, A); assert.equal(d.status.x.s, 'ack'); d = applyOp(d, { op: 'status', id: 'x', s: 'res' }, A); assert.equal(d.status.x.s, 'res'); d = applyOp(d, { op: 'status', id: 'x', s: '' }, A); assert.equal(d.status.x, undefined); });
test('lifecycle: an unknown status is refused', () => assert.throws(() => applyOp(emptyRoom(), { op: 'status', id: 'x', s: 'deleted' }, A)));
test('lifecycle: a reason is only kept for false positives and is length-limited', () => { let d = applyOp(emptyRoom(), { op: 'status', id: 'x', s: 'res', reason: 'nope' }, A); assert.equal(d.status.x.reason, undefined); d = applyOp(emptyRoom(), { op: 'status', id: 'y', s: 'fp', reason: 'x'.repeat(500) }, A); assert.equal(d.status.y.reason.length, 120); });
test('lifecycle: trusting the visitor clears the alert on the next run (false-positive feedback)', () => { const s = watch(), a = loiter(s), who = a.entities[0]; const t = build(attach(scenario(), FOOTAGE), DEFAULTS, new Set([who])); assert.ok(!t.alerts.some(x => x.rule === 'loiter' && x.entities.includes(who))); });

import { textFromBoxes } from '../public/engine/evidence.js';
import { detector } from '../public/engine/agents/detector.js';
const bxs = (...l) => l.map(label => ({ label, box: [.1, .1, .1, .1], score: .8 }));
test('upload text: nothing boxed means no invented description', () => assert.equal(textFromBoxes([]), ''));
test('upload text: boxes become words the rules can read, and the Detector counts the boxes', () => {
  for (const [labels, want] of [[['Person'], 1], [['Person', 'Person'], 2], [['Person', 'Person', 'Person', 'Person'], 4]]) {
    const b = bxs(...labels), f = { id: 'u', t: 0, zone: 'gate', text: textFromBoxes(b), origin: 'yolox_upload', det: { source: 'yolox_upload', boxes: b } }, r = detector(f);
    assert.equal(r.counts.boxes.person, want); assert.match(r.say, new RegExp(`^${want} (person|people)`)); assert.deepEqual(r.conflicts, []);
  }
});
test('upload text: a car and a person are both said', () => { const t = textFromBoxes(bxs('Person', 'Car')); assert.match(t, /Person/); assert.match(t, /Car/); });
test('extract knows a bus', async () => { const { extract } = await import('../public/engine/extract.js'); assert.equal(extract('Bus detected')[0].group, 'vehicle'); });
test('detector: an animal box the description does not mention is reported, and an animal the detector names is read', () => {
  const b = [{ label: 'Dog', box: [.1, .1, .1, .1], score: .7 }];
  assert.ok(detector({ id: 'a', t: 0, zone: 'gate', text: 'Empty gate', det: { source: 'live_yolox', boxes: b } }).conflicts.some(c => /animal/.test(c)));
  assert.equal(detector({ id: 'b', t: 0, zone: 'gate', text: textFromBoxes(bxs('Sheep')), origin: 'yolox_upload', det: { source: 'yolox_upload', boxes: bxs('Sheep') } }).objects[0].group, 'animal');
});

// ---- second audit: things that were wrong and are now pinned ----
import { grounded, answer as ans, parseQuery as pq } from '../public/engine/analyst.js';
import { applyOp as ap, emptyRoom as er } from '../public/engine/room.js';
import { scenario as scn } from '../public/engine/scenario.js';
import { build as bld } from '../public/engine/engine.js';
const S2 = bld(scn());
test('answer grounding: invented times and vehicles are rejected, real ones pass', () => {
  const base = ans(S2, 'what happened between 11 PM and 1 AM');
  assert.equal(grounded('A red truck entered at 02:00.', S2, 'what happened between 11 PM and 1 AM', base.text), false);
  assert.equal(grounded('A person loitered at the main gate at 00:01.', S2, 'what happened between 11 PM and 1 AM', base.text), true);
  assert.equal(grounded('Nothing unusual.', S2, '', ''), true);
  assert.equal(grounded('A blue truck at the gate', S2, 'blue truck?', ''), true, 'a subject the user named is theirs, not invented');
});
test('"which drone saw X" is answered from sightings, not the battery', () => {
  const t = ans(S2, 'which drone saw the white car').text;
  assert.doesNotMatch(t, /battery/i); assert.match(t, /drone/i);
  assert.match(ans(S2, 'which drone saw the van').text, /Nothing in the index/);
  assert.match(ans(S2, 'what is the drone battery').text, /battery/i);
});
test('impossible times are refused, not guessed', () => {
  assert.equal(pq('between 25:00 and 99:00').badTime, true);
  assert.equal(pq('at 13 pm').badTime, true);
  assert.match(ans(S2, 'between 25:00 and 99:00').text, /could not read that time/);
  assert.equal(pq('between 11 PM and 1 AM').badTime, undefined);
});
test('a room cannot be grown without limit', () => {
  let d = er(), n = 0;
  for (let i = 0; i < 400; i++) { try { d = ap(d, { op: 'status', id: 'k' + i, s: 'ack', label: 'x' }, { id: 'u', name: 'A' }); n++; } catch { break; } }
  assert.ok(n >= 299 && n <= 301, 'stopped at the ceiling, got ' + n);
  assert.ok(JSON.stringify(d).length < 150000);
});
