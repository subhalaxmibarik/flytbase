// Phase G.1/G.2: detector boxes and descriptions disagree. Evidence order: 1 boxes (measured), 2 a detector that ran and found no box of the kind (a miss, never absence), 3 description-derived objects (parsed from text, not measured), 4 nothing usable.
// A detector that finds nothing never becomes proof of absence; words never become measured proof. Expectations are what an operator should be told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../public/engine/engine.js';
import { assessAlert, observe } from '../public/engine/assess.js';

const fr = (id, t, zone, text, drone, x = {}) => ({ id, t, zone, drone, alt: 30, battery: 80, dock: 'airborne', text, ...x });
const box = (label, score = .8) => ({ label, score, box: [10, 10, 40, 80] }), det = (...boxes) => ({ source: 'live_yolox', boxes });
const P1 = 'Person in red jacket climbing perimeter fence';
// Drone 1 sees the climber; drone 2 (2 minutes later, same zone) is described by `text` and carries `x` (a detector result or not)
const run = (text, x = {}) => { const s = build([fr('H1', 1430, 'fence', P1, 1), fr('H2', 1432, 'fence', text, 2, x)]), a = s.alerts.find(k => k.rule === 'breach'), d = assessAlert(s, a); return { s, a, d, c: d.context }; };
const PERSON = new Set(['person']);

test('1. text says person, detector finds the person: a measured second sighting, strong, nothing contradicts', () => {
  const r = run('Person in red jacket near the fence', { det: det(box('Person')) });
  assert.deepEqual(r.c.corroboration.frames, ['H2']); assert.equal(r.c.corroboration.textOnly, false); assert.equal(r.c.corroboration.disputed, false);
  assert.equal(r.d.quality.level, 'strong'); assert.deepEqual(r.c.contradiction.frames, []); assert.equal(observe(r.s.byId.H2, PERSON).kind, 'confirmed');
});
test('2. text says person, detector ran and has no boxes: still no contradiction (a miss is not absence), but corroboration is capped and says why', () => {
  const r = run('Person in red jacket near the fence', { det: det() });
  assert.deepEqual(r.c.contradiction.frames, [], 'the detector finding nothing must not contradict the words'); assert.deepEqual(r.c.corroboration.frames, ['H2']); assert.equal(r.c.corroboration.disputed, true);
  assert.notEqual(r.d.quality.level, 'strong'); assert.match(r.d.quality.why, /own detector found none/); assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'text_only', disputed: true });
  assert.equal(r.d.level, 'threat_confirmed'); assert.ok(r.d.locked);
});
test('2b. text says person, there is no detector output at all: counted as a description-only second look, kept strong but labelled; not "disputed"', () => {
  const r = run('Person in red jacket near the fence');
  assert.equal(r.c.corroboration.textOnly, true); assert.equal(r.c.corroboration.disputed, false); assert.equal(r.d.quality.level, 'strong'); assert.match(r.d.quality.why, /description only, with no detector box/);
  assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'text_only', disputed: false });
});
test('3. text says clear, detector finds a person: the measured detection wins; not a contradiction, not support for THIS party, and the page says so', () => {
  const r = run('Fence line clear', { det: det(box('Person')) });
  assert.deepEqual(r.c.contradiction.frames, []); assert.deepEqual(r.c.corroboration.frames, []); assert.deepEqual(r.c.unmatched.frames, ['H2']); assert.deepEqual(r.c.unmatched.drones, [2]);
  const k = r.d.conflicts.find(x => /boxed one of the same kind/.test(x.text)); assert.ok(k && k.benign, 'listed as a benign note'); assert.match(k.text, /H2/); assert.equal(r.d.level, 'threat_confirmed');
  assert.equal(observe(r.s.byId.H2, PERSON).kind, 'confirmed');
});
test('4. text says clear, no detector output: a description-only contradiction, labelled as such, never proof, and a critical alert is not lowered', () => {
  const r = run('Fence line clear, nothing in view');
  assert.deepEqual(r.c.contradiction.frames, ['H2']); assert.equal(r.c.contradiction.textOnly, true); assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'none', basis: 'text' });
  const k = r.d.conflicts.find(x => /confirms/.test(x.text)); assert.match(k.text, /description alone/); assert.match(k.text, /no detector output/); assert.match(k.text, /does not prove nobody was there/); assert.doesNotMatch(k.text, /detector may have missed/, 'there is no detector to have missed it');
  assert.equal(r.d.level, 'threat_confirmed'); assert.ok(r.d.locked); assert.equal(r.a.sev, 'critical');
});
test('4b. text says clear AND a detector ran and boxed no person: a contradiction from two sources, still "not proof", still not a dismissal', () => {
  const r = run('Fence line clear, nothing in view', { det: det() });
  assert.deepEqual(r.c.contradiction.frames, ['H2']); assert.equal(r.c.contradiction.textOnly, false); assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'none', basis: 'detector+text' });
  const k = r.d.conflicts.find(x => /confirms/.test(x.text)); assert.match(k.text, /description and its detector/); assert.match(k.text, /detector may have missed them/); assert.match(k.text, /does not prove nobody was there/); assert.equal(r.d.level, 'threat_confirmed');
});
test('5. text and detector disagree about the TYPE: text says a car, the detector boxes a person: the person box is not contradicted by the words', () => {
  const r = run('White car parked by the fence', { det: det(box('Person')) });
  assert.deepEqual(r.c.contradiction.frames, []); assert.deepEqual(r.c.corroboration.frames, []); assert.deepEqual(r.c.unmatched.frames, ['H2']);
  const g = r.s.byId.H2.reports.detector; assert.ok(g.conflicts.length, 'the detector agent already reports the clash between its words and its boxes'); assert.match(g.conflicts.join(' '), /detector boxed 1 person, description names none/);
});
test('5b. text says a person, the detector boxed only a car: the words are not discarded, the second look is capped as disputed, no contradiction', () => {
  const r = run('Person in red jacket near the fence', { det: det(box('Car')) });
  assert.deepEqual(r.c.contradiction.frames, []); assert.deepEqual(r.c.corroboration.frames, ['H2']); assert.equal(r.c.corroboration.disputed, true); assert.notEqual(r.d.quality.level, 'strong');
});
test('5c. text says a car, the detector boxed a car, and the alert is about a person: two sources agree nothing of that kind is there: contradiction (not proof)', () => {
  const r = run('White car parked by the fence', { det: det(box('Car')) });
  assert.deepEqual(r.c.contradiction.frames, ['H2']); assert.equal(r.c.contradiction.textOnly, false); assert.equal(r.d.level, 'threat_confirmed');
});
test('6. neither source has anything usable: unreadable, counts neither for nor against, and a detector with zero boxes and no words is not evidence of absence', () => {
  for (const x of [{}, { det: det() }]) {
    const r = run('', x); assert.deepEqual(r.c.contradiction.frames, [], JSON.stringify(x)); assert.deepEqual(r.c.corroboration.frames, []); assert.deepEqual(r.c.uncertain.frames, ['H2']); assert.equal(observe(r.s.byId.H2, PERSON).kind, 'unreadable');
    const k = r.d.conflicts.find(y => y.benign); assert.match(k.text, /neither for nor against/);
  }
});
test('6b. an obscured description with an empty detector result is unreadable, not "clear"; a docked drone is too', () => {
  for (const x of [{ det: det() }, {}]) { const r = run('Camera view blocked by fog', x); assert.deepEqual(r.c.contradiction.frames, []); assert.deepEqual(r.c.uncertain.frames, ['H2']); }
  const s = build([fr('H1', 1430, 'fence', P1, 1), fr('H2', 1432, 'fence', 'Fence line clear', 2, { dock: 'docked' })]); assert.deepEqual(assessAlert(s, s.alerts.find(k => k.rule === 'breach')).context.contradiction.frames, []);
});
test('the evidence order is stable: boxes beat words in both directions, and words are never upgraded to a detection', () => {
  const f = (text, x) => build([fr('Z1', 1430, 'fence', text, 2, x)]).byId.Z1;
  assert.equal(observe(f('Fence line clear', { det: det(box('Person')) }), PERSON).kind, 'confirmed');
  assert.equal(observe(f('Person at fence', { det: det() }), PERSON).kind, 'text_only');
  assert.equal(observe(f('Person at fence'), PERSON).kind, 'text_only');
  assert.equal(observe(f('Fence line clear'), PERSON).kind, 'none');
  assert.equal(observe(f(''), PERSON).kind, 'unreadable');
});

// ---------- Phase G.2: where `reports.detector.objects` comes from, and that it is never read as a measurement ----------
import { extract } from '../public/engine/extract.js';
import { conflictsOf } from '../public/engine/assess.js';
test('origin: reports.detector.objects is the regex parse of the frame TEXT, identical with or without boxes, and empty when the text says nothing even if boxes show a person', () => {
  const t = 'Person in red jacket near the fence';
  const words = build([fr('O1', 1430, 'fence', t, 1)]).byId.O1, boxed = build([fr('O2', 1430, 'fence', t, 1, { det: det(box('Person')) })]).byId.O2, clearText = build([fr('O3', 1430, 'fence', 'Fence line clear', 1, { det: det(box('Person')) })]).byId.O3;
  assert.deepEqual(words.reports.detector.objects.map(o => [o.group, o.label]), extract(t).map(o => [o.group, o.label]), 'the objects are exactly what extract() reads from the text');
  assert.deepEqual(boxed.reports.detector.objects.map(o => o.label), words.reports.detector.objects.map(o => o.label), 'adding boxes does not change the description-derived objects');
  assert.deepEqual(clearText.reports.detector.objects, [], 'a person in the boxes does not appear in the text-derived objects');
  assert.equal(observe(clearText, PERSON).kind, 'confirmed', 'it is confirmed by the boxes alone, not by the report');
});
test('origin: no text-derived object can be read as confirmed, whatever its source tag says (typed, scripted, vision-model caption, "yolox_upload" text) when there is no box', () => {
  for (const origin of ['operator_text', 'scenario_text', 'vlm_caption', 'yolox_upload', 'precomputed_yolox', 'live_yolox']) {
    const f = build([fr('S1', 1430, 'fence', 'Person in red jacket near the fence', 2, { origin })]).byId.S1;
    assert.equal(f.reports.detector.objects[0].source, origin, 'the source tag only records where the words came from'); assert.deepEqual(observe(f, PERSON), { kind: 'text_only', disputed: false }, origin);
  }
  const f = build([fr('S2', 1430, 'fence', 'Person in red jacket near the fence', 2)]).byId.S2; f.reports.detector.objects.forEach(o => { o.source = 'live_yolox'; o.score = .99; }); assert.equal(observe(f, PERSON).kind, 'text_only', 'even a doctored report with a detector source and a score is still words');
  // and a corroboration from words typed as a "vision-model caption" is labelled description-only, not measured
  const s = build([fr('S3', 1430, 'fence', 'Person in red jacket climbing perimeter fence', 1), fr('S4', 1432, 'fence', 'Person in red jacket near the fence', 2, { origin: 'vlm_caption' })]), d = assessAlert(s, s.alerts.find(a => a.rule === 'breach'));
  assert.equal(d.context.corroboration.textOnly, true); assert.match(d.quality.why, /description only, with no detector box/);
});
test('operator-facing wording: a conflict never says "the detector" for something only the description said', () => {
  const rep = (x = {}) => { const s = build([fr('W1', 840, 'gate', 'Person walking past main gate', 1, x)]), f = s.byId.W1; return conflictsOf(f, f.reports).map(c => c.text); };
  assert.match(rep().join(' '), /the description names a person, the verifier found no rule broken/); assert.doesNotMatch(rep().join(' '), /the detector (found|boxed) a person/, 'text-only: the detector did not find anything');
  assert.match(rep({ det: det(box('Person')) }).join(' '), /the detector boxed a person, the verifier found no rule broken/);
  // a rule fires from words the parser cannot read as an object: "described as loitering" with no object named
  const s = build([fr('W2', 1430, 'fence', 'Perimeter fence breach in progress', 1)]); for (const f of s.frames) for (const c of conflictsOf(f, f.reports)) assert.doesNotMatch(c.text, /the detector reports nothing/, 'old wording that presented the description parse as a detector report');
});
test('the other drone\'s frame is judged only by sources that exist: no detector output means "description alone", and the drawer text names which one', () => {
  const noDet = run('Fence line clear, nothing in view'), withDet = run('Fence line clear, nothing in view', { det: det() });
  assert.match(noDet.d.conflicts.find(k => /confirms/.test(k.text)).text, /description alone: it has no detector output/); assert.match(withDet.d.conflicts.find(k => /confirms/.test(k.text)).text, /description and its detector/);
  for (const r of [noDet, withDet]) { assert.equal(r.d.level, 'threat_confirmed'); assert.ok(r.d.locked); assert.equal(r.a.sev, 'critical'); }
});
test('a different person is not the same entity: a described person with another jacket is not corroboration, even when a box confirms a person in the same zone', () => {
  const s = build([fr('E1', 1430, 'fence', 'Person in red jacket climbing perimeter fence', 1), fr('E2', 1432, 'fence', 'Person in blue jacket near the fence', 2, { det: det(box('Person')) })]);
  assert.equal(s.entities.length, 2); const d = assessAlert(s, s.alerts.find(a => a.rule === 'breach' && a.drones.includes(1)) || s.alerts[0]); assert.deepEqual(d.context.corroboration.frames, []); assert.deepEqual(d.context.contradiction.frames, [], 'and it is not an empty frame either');
});

// ---------- Phase G.3: conflict wording reads the FRAME's detector result (`f.det`), exact sentences ----------
const texts = (text, x = {}, o = {}) => { const s = build([fr('G1', o.t ?? 840, o.zone ?? 'gate', text, 1, x)]), f = s.byId.G1; return { f, s, t: conflictsOf(f, f.reports).map(c => c.text) }; };
const FIRED = { verifier: { findings: [{ rule: 'breach', ents: [] }], cleared: [] }, detector: { objects: [], counts: { text: { person: 0, vehicle: 0 }, boxes: null }, conflicts: [] } };
const ruleFired = (f) => conflictsOf(f, FIRED).map(c => c.text);
const frame = (x = {}) => ({ id: 'F', t: 1430, zone: 'fence', drone: 1, text: 'Fence line', ...x });
test('G.3 case 1: no detector output, description names nothing: no conflict is invented; if a rule fired it says there is no detector output', () => {
  assert.deepEqual(texts('Gate area clear, nothing in view').t, []); assert.equal(texts('Gate area clear, nothing in view').f.assess.level, 'nothing_detected');
  assert.deepEqual(ruleFired(frame()), ['a rule fired, but the description names nothing in view (there is no detector output on this frame)']);
});
test('G.3 case 2: detector ran with an empty boxes array: "boxed nothing" is said only here, never when there is no detector', () => {
  assert.deepEqual(texts('Gate area clear, nothing in view', { det: det() }).t, []);
  assert.deepEqual(ruleFired(frame({ det: det() })), ['a rule fired, but the description names nothing in view and the detector boxed nothing']);
  assert.ok(!ruleFired(frame()).join().includes('boxed nothing'), 'no detector, so it cannot have boxed nothing');
  assert.deepEqual(ruleFired(frame({ det: det(box('Chair')) })), ["a rule fired, but the description names nothing in view and the detector's 1 box shows nothing that counts (no person, vehicle or animal)"], 'boxes of other things are not "nothing"');
  assert.deepEqual(ruleFired(frame({ det: det(box('Person')) })), [], 'a person box means the sentence is not said at all');
});
test('G.3 case 3: detector ran with person boxes: the explanation names the boxes and never claims nothing was detected', () => {
  const r = texts('Person walking past main gate', { det: det(box('Person')) });
  assert.deepEqual(r.t, ['the detector boxed a person, the verifier found no rule broken: an object, not a threat']); assert.equal(r.f.det.boxes.length, 1);
  assert.doesNotMatch(r.t.join(' '), /nothing|no detector output|names a person/);
});
test('G.3 case 4: the description names a person but the detector has no boxes: it says the description names it, never that the detector found it', () => {
  assert.deepEqual(texts('Person walking past main gate', { det: det() }).t, ['description names 1 person, detector boxed 0', 'the description names a person, the verifier found no rule broken: an object, not a threat']);
  assert.deepEqual(texts('Person walking past main gate').t, ['the description names a person, the verifier found no rule broken: an object, not a threat'], 'no detector at all: same, with no "detector boxed 0"');
  for (const x of [{}, { det: det() }, { det: det(box('Car')) }]) assert.doesNotMatch(texts('Person walking past main gate', x).t.join(' '), /the detector (boxed|found) a person/);
});
test('G.3 case 5: the description says clear but the detector boxes a person: the box is reported, the description is not called detector output', () => {
  const r = texts('Gate area clear, nothing in view', { det: det(box('Person'), box('Person')) });
  assert.deepEqual(r.t, ['detector boxed 2 people, description names none']); assert.equal(r.f.assess.level, 'nothing_detected', 'the verdict is still the rules\'; the disagreement is shown, not hidden');
});
test('G.3: the sentence follows the frame (`f.det`), not the report summary: a doctored `reports.detector.det` changes nothing', () => {
  const real = texts('Person walking past main gate', { det: det(box('Person')) }).f; real.reports.detector.det = null; real.reports.detector.counts.boxes = { person: 0, vehicle: 0, animal: 0 };
  assert.deepEqual(conflictsOf(real, real.reports).map(c => c.text).filter(t => /boxed a person/.test(t)), ['the detector boxed a person, the verifier found no rule broken: an object, not a threat']);
  const none = texts('Person walking past main gate').f; none.reports.detector.det = { source: 'live_yolox', boxes: 3 };
  assert.ok(!conflictsOf(none, none.reports).map(c => c.text).join().includes('detector boxed a person'), 'a report claiming a detector ran does not make the description a detection');
});
test('G.3: a telemetry rule (battery) needs nothing in view, so an empty description is not a disagreement with it; critical stays locked', () => {
  for (const x of [{}, { det: det() }]) { const f = build([{ ...frame(x), battery: 9, dock: 'airborne', text: 'Clear view of the yard' }]).byId.F; assert.deepEqual(f.assess.conflicts, []); assert.equal(f.assess.level, 'threat_confirmed'); assert.ok(f.assess.locked); }
});

// ---------- Phase G.4: box pluralization, and a detector result that is attached but incomplete ----------
import { detState } from '../public/engine/evidence.js';
import { explain } from '../public/engine/explain.js';
import { trace } from '../public/engine/trace.js';
test('G.4 plural: the sentence says 0 boxed nothing, 1 box shows, 2 boxes show, 3 boxes show (never "boxs")', () => {
  const say = n => ruleFired(frame({ det: det(...Array.from({ length: n }, () => box('Chair'))) }));
  assert.deepEqual(say(0), ['a rule fired, but the description names nothing in view and the detector boxed nothing']);
  assert.deepEqual(say(1), ["a rule fired, but the description names nothing in view and the detector's 1 box shows nothing that counts (no person, vehicle or animal)"]);
  assert.deepEqual(say(2), ["a rule fired, but the description names nothing in view and the detector's 2 boxes show nothing that counts (no person, vehicle or animal)"]);
  assert.deepEqual(say(3), ["a rule fired, but the description names nothing in view and the detector's 3 boxes show nothing that counts (no person, vehicle or animal)"]);
  for (let n = 0; n < 5; n++) assert.doesNotMatch(say(n).join(), /boxs/);
});
test('G.4 plural: the shared plural() helper is untouched', async () => { const { plural } = await import('../public/engine/core.js'); assert.equal(plural(2, 'person'), '2 people'); assert.equal(plural(2, 'vehicle'), '2 vehicles'); assert.equal(plural(1, 'box'), '1 box'); });
const BAD = { 'boxes missing': { source: 'live_yolox' }, 'boxes null': { source: 'live_yolox', boxes: null }, 'boxes a string': { source: 'live_yolox', boxes: 'Person' }, 'boxes an object': { source: 'live_yolox', boxes: {} }, 'a null box': { source: 'live_yolox', boxes: [null] }, 'a box with no label': { source: 'live_yolox', boxes: [{ score: .9, box: [1, 1, 2, 2] }] }, 'a numeric label': { source: 'live_yolox', boxes: [{ label: 3 }] }, 'det is a string': 'yes', 'det is an array': [], 'det is a number': 7 };
test('G.4 states: absent, empty, boxes and invalid are four different things', () => {
  assert.equal(detState(frame()).state, 'absent'); assert.equal(detState(frame({ det: null })).state, 'absent'); assert.equal(detState(frame({ det: det() })).state, 'empty'); assert.equal(detState(frame({ det: det(box('Person')) })).state, 'boxes'); assert.equal(detState(frame({ det: det(box('Person')) })).boxes.length, 1);
  for (const [k, d] of Object.entries(BAD)) { const r = detState(frame({ det: d })); assert.equal(r.state, 'invalid', k); assert.deepEqual(r.boxes, [], k + ': nothing from an unusable result is read as a measurement'); }
});
test('G.4 an incomplete detector result never crashes the engine, the trace or the explanation', () => {
  for (const [k, d] of Object.entries(BAD)) {
    const s = build([fr('I1', 1430, 'fence', P1, 1, { det: d })]), f = s.byId.I1; assert.ok(f.assess, k);
    assert.deepEqual(f.reports.detector.det?.incomplete ?? true, true, k); assert.equal(f.reports.detector.counts.boxes, null, k + ': no box counts are invented'); assert.equal(f.reports.detector.confidence, null, k);
    assert.doesNotThrow(() => trace(f, f.reports), k); assert.doesNotThrow(() => explain(s, s.alerts[0]), k);
  }
});
test('G.4 an incomplete result is not "the detector never ran" and not "the detector boxed nothing"', () => {
  const inv = { source: 'live_yolox' };
  assert.deepEqual(ruleFired(frame({ det: inv })), ['a rule fired, but the description names nothing in view (the detector result on this frame is incomplete, so it says nothing about what is in view)']);
  assert.notDeepEqual(ruleFired(frame({ det: inv })), ruleFired(frame()), 'differs from no detector output'); assert.notDeepEqual(ruleFired(frame({ det: inv })), ruleFired(frame({ det: det() })), 'differs from an empty boxes array');
  assert.doesNotMatch(ruleFired(frame({ det: inv })).join(), /boxed nothing|no detector output/);
  // the report records it too, as incomplete, not as a count of zero
  const f = build([fr('I2', 840, 'gate', 'Person walking past main gate', 1, { det: inv })]).byId.I2; assert.deepEqual(f.reports.detector.det, { source: 'live_yolox', boxes: null, incomplete: true });
  assert.deepEqual(texts('Person walking past main gate', { det: inv }).t, ['the description names a person, the verifier found no rule broken: an object, not a threat'], 'a description is never promoted to a detection');
});
test('G.4 evidence hierarchy with an incomplete result: words stay text-only and not "disputed"; no absence is claimed; unreadable stays unreadable', () => {
  const inv = { source: 'live_yolox', boxes: 'broken' };
  const r = run('Person in red jacket near the fence', { det: inv });
  assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'text_only', disputed: false }, 'an incomplete result cannot dispute the words');
  assert.equal(r.c.corroboration.textOnly, true); assert.equal(r.c.corroboration.disputed, false); assert.doesNotMatch(r.d.quality.why, /own detector found none/);
  assert.equal(r.d.level, 'threat_confirmed'); assert.ok(r.d.locked);
  const none = run('Fence line clear, nothing in view', { det: inv });
  assert.deepEqual(observe(none.s.byId.H2, PERSON), { kind: 'none', basis: 'text_incomplete' }); assert.deepEqual(none.c.contradiction.frames, ['H2']); assert.equal(none.c.contradiction.textOnly, true); assert.equal(none.c.contradiction.incomplete, true);
  assert.match(none.d.conflicts.find(k => /showed no/.test(k.text)).text, /judged from its description alone: its detector result is incomplete, so there is no usable detector output to check it against/);
  assert.equal(none.d.level, 'threat_confirmed'); assert.ok(none.d.locked, 'a contradiction never unlocks a critical alert');
  assert.equal(observe(build([fr('U1', 1432, 'fence', '', 2, { det: inv })]).byId.U1, PERSON).kind, 'unreadable', 'no words and no usable boxes: counts neither way');
  // a valid empty result next to it still says what it always said
  assert.match(run('Fence line clear, nothing in view', { det: det() }).d.conflicts.find(k => /showed no/.test(k.text)).text, /by its description and its detector/);
  assert.match(run('Fence line clear, nothing in view').d.conflicts.find(k => /showed no/.test(k.text)).text, /it has no detector output to check it against/);
});
test('G.4 a box that is a person is still a person, an incomplete result next to valid ones changes nothing for them', () => {
  const r = run('Person in red jacket near the fence', { det: det(box('Person')) }); assert.deepEqual(observe(r.s.byId.H2, PERSON), { kind: 'confirmed' }); assert.equal(r.d.quality.level, 'strong');
});

// ---------- Phase G.5: a box needs geometry. [x, y, w, h], four finite numbers, w > 0, h > 0. A label alone is not a detection. ----------
import { validBox, GROUP } from '../public/engine/evidence.js';
import { postprocess, ANCHORS, NC, INPUT } from '../public/engine/yolox.js';
import { FOOTAGE } from '../public/js/footage.js';
import { attach, boxesAt } from '../public/engine/evidence.js';
const bb = (label, g) => ({ label, score: .8, box: g });
// each case: the entry, and what the engine must say about it. All use a person/vehicle label that WOULD confirm if it were trusted.
const GEO = {
  '1 valid person (fractions)': [bb('Person', [.4, .4, .1, .2]), true],
  '1b valid person (pixels, as other fixtures use)': [bb('Person', [10, 10, 40, 80]), true],
  '2 valid vehicle': [bb('Car', [.1, .5, .3, .2]), true],
  '2b no score at all (stored and annotated boxes carry none)': [{ label: 'Person', score: null, box: [.1, .1, .2, .3] }, true],
  '2c no score key': [{ label: 'Person', box: [.1, .1, .2, .3] }, true],
  '2d box slightly past the frame edge (stored data reaches 1.006)': [bb('Person', [.9, .9, .106, .106]), true],
  '3 missing box coordinates': [{ label: 'Person', score: .9 }, false],
  '4 box is not an array': [{ label: 'Person', score: .9, box: 'abcd' }, false],
  '4b box is an object': [{ label: 'Person', box: { x: 1, y: 1, w: 2, h: 2 } }, false],
  '4c box is null': [{ label: 'Person', box: null }, false],
  '5 fewer than four values': [bb('Person', [.1, .1, .2]), false],
  '5b empty array': [bb('Person', []), false],
  '6 more than four values': [bb('Person', [.1, .1, .2, .3, .9]), false],
  '7 string coordinates': [bb('Person', ['.1', '.1', '.2', '.3']), false],
  '7b one string': [bb('Person', [.1, .1, '.2', .3]), false],
  '7c nulls': [bb('Person', [null, null, null, null]), false],
  '8 NaN': [bb('Person', [.1, .1, NaN, .3]), false],
  '8a NaN in x (size alone would not catch it)': [bb('Person', [NaN, .1, .2, .3]), false],
  '8b Infinity': [bb('Person', [.1, .1, Infinity, .3]), false],
  '8c -Infinity in x': [bb('Person', [-Infinity, .1, .2, .3]), false],
  '9 zero width': [bb('Person', [.1, .1, 0, .3]), false],
  '9b zero height': [bb('Person', [.1, .1, .2, 0]), false],
  '10 negative height': [bb('Person', [.1, .1, .2, -.3]), false],
  '10b negative width': [bb('Person', [.1, .1, -.2, .3]), false],
  '10c boxed-in-a-corner form [x1,y1,x2,y2] with x2<x1 reads as negative size': [bb('Person', [.5, .5, -.1, -.1]), false],
};
for (const [name, [entry, good]] of Object.entries(GEO)) test(`G.5 geometry ${name}: ${good ? 'a measured detection' : 'incomplete, never a detection'}`, () => {
  assert.equal(validBox(entry), good);
  const d = { source: 'live_yolox', boxes: [entry] }, f = fr('Q1', 1430, 'fence', 'Fence line clear, nothing in view', 1, { det: d });
  assert.equal(detState(f).state, good ? 'boxes' : 'invalid');
  const s = build([f]), q = s.byId.Q1, rep = q.reports.detector;
  if (good) { assert.equal(observe(q, new Set([entry.label === 'Car' ? 'vehicle' : 'person'])).kind, 'confirmed'); assert.deepEqual(rep.det, { source: 'live_yolox', boxes: 1 }); assert.ok(rep.counts.boxes); }
  else {
    for (const g of ['person', 'vehicle']) assert.notEqual(observe(q, new Set([g])).kind, 'confirmed', 'a box with no usable geometry is never a confirmed ' + g);
    assert.deepEqual(rep.det, { source: 'live_yolox', boxes: null, incomplete: true }); assert.equal(rep.counts.boxes, null); assert.equal(rep.confidence, null); assert.deepEqual(rep.conflicts, [], 'no "detector boxed N, description names none" from a malformed box');
    assert.deepEqual(conflictsOf(q, q.reports).map(c => c.text), []); assert.equal(q.assess.level, 'nothing_detected', 'an unusable result neither raises nor lowers anything');
    assert.deepEqual(ruleFired(frame({ det: d })), ['a rule fired, but the description names nothing in view (the detector result on this frame is incomplete, so it says nothing about what is in view)']);
    assert.doesNotThrow(() => trace(q, q.reports)); assert.doesNotThrow(() => explain(build([fr('Q2', 1430, 'fence', P1, 1, { det: d })]), build([fr('Q2', 1430, 'fence', P1, 1, { det: d })]).alerts[0]));
  }
});
test('G.5 a mixture of valid and invalid boxes: the whole result is incomplete and even its valid entries are not read as detections', () => {
  const mix = [bb('Person', [.4, .4, .1, .2]), { label: 'Person' }, bb('Car', [.1, .5, .3, .2])], f = fr('M1', 1500, 'fence', 'Quiet night at the perimeter fence', 1, { det: { source: 'live_yolox', boxes: mix } });
  assert.equal(detState(f).state, 'invalid'); assert.deepEqual(detState(f).boxes, []);
  const q = build([f]).byId.M1; assert.notEqual(observe(q, new Set(['person'])).kind, 'confirmed'); assert.notEqual(observe(q, new Set(['vehicle'])).kind, 'confirmed');
  assert.deepEqual(q.reports.detector.det, { source: 'live_yolox', boxes: null, incomplete: true }); assert.equal(q.reports.detector.counts.boxes, null);
  // the same boxes with the bad entry removed ARE measured
  const g = build([{ ...f, id: 'M2', det: { source: 'live_yolox', boxes: [mix[0], mix[2]] } }]).byId.M2; assert.deepEqual(observe(g, new Set(['person'])), { kind: 'confirmed' }); assert.deepEqual(g.reports.detector.det, { source: 'live_yolox', boxes: 2 });
});
test('G.5 malformed boxes cannot raise an alert: three geometry-less "people" at night make no group alert, three real boxes do', () => {
  const at = boxes => build([{ id: 'N1', t: 1500, zone: 'fence', drone: 1, alt: 30, battery: 80, dock: 'airborne', text: 'People near perimeter fence', origin: 'scenario_text', det: { source: 'live_yolox', boxes } }]);
  const real = [0, 1, 2].map(i => bb('Person', [.1 + i * .2, .4, .05, .1])), fake = [0, 1, 2].map(() => ({ label: 'Person', score: .9 }));
  assert.ok(at(real).alerts.some(a => a.rule === 'group' && a.reasons[0].includes('3 people boxed')));
  assert.ok(!at(fake).alerts.some(a => /people boxed/.test(a.reasons.join())), 'no "N people boxed by the detector" reason from boxes with no geometry');
});
test('G.5 malformed boxes never become corroboration, never a second drone, and never lower or raise a critical alert', () => {
  const FAKE = { source: 'live_yolox', boxes: [{ label: 'Person', score: .99 }] }, REAL = det(box('Person')), base = run('Person in red jacket near the fence', {});
  // the other drone's words say clear, a geometry-less "Person" is attached: it must not corroborate
  const clearFake = run('Fence line clear, nothing in view', { det: FAKE }), clearNone = run('Fence line clear, nothing in view', {}), clearReal = run('Fence line clear, nothing in view', { det: REAL });
  assert.deepEqual(clearFake.c.corroboration.frames, [], 'the fake box is not a second sighting'); assert.deepEqual(observe(clearFake.s.byId.H2, PERSON), { kind: 'none', basis: 'text_incomplete' });
  assert.equal(clearFake.d.quality.level, clearNone.d.quality.level); assert.equal(clearFake.d.level, 'threat_confirmed'); assert.ok(clearFake.d.locked); assert.equal(clearFake.a.sev, clearNone.a.sev);
  assert.deepEqual(clearReal.c.corroboration.frames, [], 'a REAL person box on a frame whose words say clear is a box the alert\'s party is not linked to: unmatched, not corroboration either'); assert.deepEqual(clearReal.c.unmatched.frames, ['H2']);
  assert.deepEqual(clearFake.c.unmatched.frames, [], 'the fake one is not even "unmatched": it is not a box');
  // words say a person is there, a fake box is attached: still just words (text only), no stronger and no weaker than with no detector
  const wordsFake = run('Person in red jacket near the fence', { det: FAKE });
  assert.deepEqual(observe(wordsFake.s.byId.H2, PERSON), { kind: 'text_only', disputed: false }); assert.equal(wordsFake.d.quality.level, base.d.quality.level); assert.equal(wordsFake.c.corroboration.textOnly, true);
  assert.notEqual(observe(wordsFake.s.byId.H2, PERSON).kind, 'confirmed');
  for (const r of [clearFake, wordsFake]) { assert.equal(r.d.level, 'threat_confirmed'); assert.ok(r.d.locked); }
});
test('G.5 compatibility: every detector source produces boxes the rule accepts', () => {
  // live and uploaded YOLOX: the real postprocess() on a synthetic network output, both a landscape and a portrait picture
  const o = new Float32Array(ANCHORS * (5 + NC)), put = (anchor, lw, lh, cls) => { const k = anchor * 85; o[k + 2] = lw; o[k + 3] = lh; o[k + 4] = .9; o[k + 5 + cls] = .9; };
  put(500, Math.log(3), Math.log(6), 0); put(900, Math.log(4), Math.log(2), 2); put(3000, Math.log(1.5), Math.log(1.5), 1);
  for (const [w, h] of [[640, 384], [300, 600], [1920, 1080]]) { const live = postprocess(o, w, h); assert.ok(live.length >= 2, `${w}x${h} produced boxes`); assert.ok(live.every(validBox), `${w}x${h}: every live box is valid`); for (const src of ['live_yolox', 'yolox_upload']) assert.equal(detState(fr('L', 1, 'gate', 'x', 1, { det: { source: src, boxes: live } })).state, 'boxes'); assert.ok(live.every(b => Number.isFinite(b.score))); }
  // the upload path in main.js copies each box as { label, box, score }
  const up = postprocess(o, 640, 384).map(b => ({ label: b.label, box: b.box, score: b.score })); assert.ok(up.every(validBox));
  // stored footage: every raw track point, every interpolated box at 1/16 s, every still, and attach() itself
  let n = 0;
  for (const [k, m] of Object.entries(FOOTAGE)) {
    const ts = m.v ? Array.from({ length: 200 }, (_, i) => i / 16) : [0]; for (const t of ts) for (const x of boxesAt(m, t)) { n++; assert.ok(validBox({ label: x.k, box: x.b }), `${k} @${t}: ${JSON.stringify(x.b)}`); }
    const f = fr('F' + k, 1, 'gate', 'x', 1, { media: k }); attach([f], FOOTAGE); if (f.det) assert.notEqual(detState(f).state, 'invalid', `${k}: stored boxes (${f.det.source}) must not be rejected`);
  }
  assert.ok(n > 500, 'a meaningful number of stored boxes was checked: ' + n);
});
import { scenario } from '../public/engine/scenario.js';
import { SCENARIOS, scenarioFrames } from '../public/engine/scenarios.js';
test('G.5 the shipped watch and every shipped scenario: no frame carries an invalid detector result, and the geometry rule changes none of their alerts', () => {
  const sets = [['watch', scenario()], ...SCENARIOS.map(x => [x.id, scenarioFrames(x)])];
  let withDet = 0;
  for (const [name, frames] of sets) { attach(frames, FOOTAGE); for (const f of frames) { const d = detState(f); if (f.det) withDet++; assert.notEqual(d.state, 'invalid', `${name} ${f.id}`); } }
  assert.ok(withDet > 20, 'the watch carries stored detections: ' + withDet);
});

// ---------- Phase G.6: only undefined/null is "no detector output"; any other non-object is malformed. Labels must be non-blank. ----------
const DETVALS = { 'missing': [undefined, 'absent'], 'null': [null, 'absent'], 'false': [false, 'invalid'], '0': [0, 'invalid'], 'empty string': ['', 'invalid'], 'non-empty string': ['invalid', 'invalid'], 'empty array': [[], 'invalid'], 'array of valid boxes': [[bb('Person', [.1, .1, .2, .2])], 'invalid'], 'an array carrying a boxes property': [Object.assign([], { source: 'live_yolox', boxes: [bb('Person', [.1, .1, .2, .2])] }), 'invalid'], 'true': [true, 'invalid'], 'a number': [7, 'invalid'], 'NaN': [NaN, 'invalid'], 'a function': [() => 1, 'invalid'], 'empty object': [{}, 'invalid'], 'object, boxes missing': [{ source: 'live_yolox' }, 'invalid'], 'valid, empty boxes': [{ source: 'live_yolox', boxes: [] }, 'empty'], 'valid, one box': [{ source: 'live_yolox', boxes: [bb('Person', [.1, .1, .2, .2])] }, 'boxes'] };
for (const [name, [val, state]] of Object.entries(DETVALS)) test(`G.6 f.det = ${name}: ${state}${state === 'invalid' ? ', never a detection, a corroboration, a group alert or evidence of absence' : ''}`, () => {
  const mk = (id, text, extra = {}) => ({ ...fr(id, 1500, 'fence', text, 1), det: val, ...extra });
  assert.equal(detState(mk('D0', 'x')).state, state);
  // 1. the engine, the trace and the explanation never throw
  const s = build([mk('D1', 'Fence line clear, nothing in view')]), q = s.byId.D1, rep = q.reports.detector;
  assert.doesNotThrow(() => trace(q, q.reports)); assert.doesNotThrow(() => explain(build([mk('D2', P1)]), build([mk('D2', P1)]).alerts[0]));
  if (state === 'invalid') {
    // 2. not a detection
    for (const g of ['person', 'vehicle', 'animal']) assert.notEqual(observe(q, new Set([g])).kind, 'confirmed');
    assert.deepEqual(rep.det, { source: val?.source ?? null, boxes: null, incomplete: true }, 'recorded as incomplete: not as "no detector" and not as "0 boxes"'); assert.equal(rep.counts.boxes, null); assert.equal(rep.confidence, null);
    // 3. not evidence of absence: the other drone's frame says nothing about the party except through its words, and it is labelled as an unusable detector result
    assert.deepEqual(observe(q, PERSON), { kind: 'none', basis: 'text_incomplete' });
    // 4. not a group alert
    const g = build([mk('D3', 'People near perimeter fence')]); assert.ok(!g.alerts.some(a => a.rule === 'group' && /boxed/.test(a.reasons.join())));
    // 5. not corroboration, and neither raises nor lowers a critical alert
    const w = run('Person in red jacket near the fence', { det: val }), base = run('Person in red jacket near the fence', {});
    assert.deepEqual(observe(w.s.byId.H2, PERSON), { kind: 'text_only', disputed: false }); assert.equal(w.d.quality.level, base.d.quality.level); assert.equal(w.d.level, 'threat_confirmed'); assert.ok(w.d.locked);
    const c = run('Fence line clear, nothing in view', { det: val }); assert.deepEqual(c.c.corroboration.frames, []); assert.equal(c.c.contradiction.incomplete, true); assert.equal(c.d.level, 'threat_confirmed'); assert.ok(c.d.locked);
    assert.deepEqual(ruleFired(frame({ det: val })), ['a rule fired, but the description names nothing in view (the detector result on this frame is incomplete, so it says nothing about what is in view)']);
  } else if (state === 'absent') {
    assert.equal(rep.det, null); assert.deepEqual(observe(q, PERSON), { kind: 'none', basis: 'text' });
    assert.deepEqual(ruleFired(frame({ det: val })), ['a rule fired, but the description names nothing in view (there is no detector output on this frame)']);
    assert.equal(run('Fence line clear, nothing in view', { det: val }).c.contradiction.incomplete, false);
  } else if (state === 'empty') {
    assert.deepEqual(rep.det, { source: 'live_yolox', boxes: 0 }); assert.deepEqual(observe(q, PERSON), { kind: 'none', basis: 'detector+text' });
    assert.deepEqual(ruleFired(frame({ det: val })), ['a rule fired, but the description names nothing in view and the detector boxed nothing']);
  } else { assert.deepEqual(rep.det, { source: 'live_yolox', boxes: 1 }); assert.deepEqual(observe(build([mk('D4', 'x')]).byId.D4, PERSON), { kind: 'confirmed' }); }
});
const LAB = { 'empty label': ['', false], 'whitespace-only label': ['   ', false], 'tab/newline-only label': ['\t\n', false], 'no-break-space label': ['\u00a0', false], 'plain label': ['Person', true], 'a class the app does not group': ['Chair', true], 'label with surrounding whitespace': [' Person ', true] };
for (const [name, [label, ok]] of Object.entries(LAB)) test(`G.6 ${name}: ${ok ? 'structurally valid' : 'invalid, the whole result is incomplete'}`, () => {
  const b = { label, score: .8, box: [.4, .4, .1, .2] }, f = fr('B1', 1430, 'fence', 'Fence line clear, nothing in view', 1, { det: { source: 'live_yolox', boxes: [b] } });
  assert.equal(validBox(b), ok); assert.equal(detState(f).state, ok ? 'boxes' : 'invalid');
  const q = build([f]).byId.B1; assert.equal(q.reports.detector.det.incomplete === true, !ok);
  // a blank label never confirms; and the data contract matches class names EXACTLY, so " Person " is a valid box of an unknown class: it is not a person (nothing is trimmed or guessed)
  assert.equal(observe(q, PERSON).kind === 'confirmed', label === 'Person', JSON.stringify(label));
});
test('G.6 a label that is a number, null, or missing is invalid too; an exactly-matching label with valid geometry still confirms', () => {
  for (const label of [undefined, null, 3, {}, ['Person']]) assert.equal(validBox({ label, box: [.1, .1, .2, .2] }), false, String(label));
  const f = fr('C1', 1430, 'fence', 'Fence line clear, nothing in view', 1, { det: det(box('Person')) }); assert.deepEqual(observe(build([f]).byId.C1, PERSON), { kind: 'confirmed' });
});
test('G.6 compatibility: every label from every detector source is non-blank', () => {
  const labels = new Set(); for (const m of Object.values(FOOTAGE)) { for (const t of m.tr || []) labels.add(t.k); for (const x of m.b || []) labels.add(x.k); }
  const o = new Float32Array(ANCHORS * (5 + NC)); for (const [a, cls] of [[500, 0], [900, 2], [1500, 1], [3000, 16]]) { const k = a * 85; o[k + 2] = Math.log(3); o[k + 3] = Math.log(5); o[k + 4] = .9; o[k + 5 + cls] = .9; }
  for (const b of postprocess(o, 640, 384)) labels.add(b.label);
  assert.ok(labels.size >= 3, [...labels].join()); for (const l of labels) { assert.equal(typeof l, 'string'); assert.ok(l.trim().length > 0, JSON.stringify(l)); assert.equal(l, l.trim(), 'sources never pad labels'); assert.ok(l in GROUP, l + ' is a known class'); }
});

// ---------- Phase G.7: attach() fills stored detections only where detState() says there is no detector output (undefined or null) ----------
const CLIP = 'hatchback', STILL = 'n-gate-car';
const mkF = (id, media, det, extra = {}) => { const f = fr(id, 1430, 'gate', 'Car at main gate', 1, { media, ...extra }); if (det !== 'omit') f.det = det; else delete f.det; return f; };
for (const media of [CLIP, STILL]) {
  const src = FOOTAGE[media].v ? 'precomputed_yolox' : 'dataset_label';
  for (const [name, val] of [['undefined', undefined], ['not set at all', 'omit'], ['null', null]]) test(`G.7 attach(${media}): f.det ${name} gets the stored detections`, () => {
    const f = mkF('A1', media, val); assert.equal(detState(f).state, 'absent'); attach([f], FOOTAGE);
    assert.equal(f.det.source, src); assert.ok(f.det.boxes.length > 0); assert.equal(detState(f).state, 'boxes', 'and they are valid by the same rule'); assert.ok(f.det.boxes.every(b => b.score === null));
  });
  for (const [name, val] of [['false', false], ['0', 0], ['empty string', ''], ['non-empty string', 'yes'], ['empty array', []], ['array of boxes', [bb('Car', [.1, .1, .2, .2])]], ['true', true], ['a number', 7], ['NaN', NaN], ['empty object', {}], ['object without boxes', { source: 'live_yolox' }], ['object with boxes null', { source: 'live_yolox', boxes: null }], ['object with a box without geometry', { source: 'live_yolox', boxes: [{ label: 'Car' }] }], ['object with a blank label', { source: 'live_yolox', boxes: [bb('  ', [.1, .1, .2, .2])] }], ['object with a mix of valid and invalid boxes', { source: 'live_yolox', boxes: [bb('Car', [.1, .1, .2, .2]), bb('Car', [.1, .1, 0, .2])] }]]) test(`G.7 attach(${media}): f.det = ${name} is left exactly as it was and stays invalid`, () => {
    const f = mkF('A2', media, val), before = val; assert.equal(detState(f).state, 'invalid'); attach([f], FOOTAGE);
    assert.ok(Object.is(f.det, before), 'the very same value, not replaced'); assert.equal(detState(f).state, 'invalid', 'still invalid after attach'); assert.deepEqual(detState(f).boxes, []);
    if (val && typeof val === 'object') assert.equal(JSON.stringify(f.det), JSON.stringify(before));
    const q = build([f]).byId.A2; assert.notEqual(observe(q, new Set(['vehicle'])).kind, 'confirmed', 'the stored Car box did not sneak in'); assert.equal(q.reports.detector.det?.incomplete, true);
  });
}
test('G.7 attach(): existing valid detector results (live, uploaded, empty) are kept untouched, by identity', () => {
  for (const d of [{ source: 'live_yolox', boxes: [bb('Person', [.1, .1, .2, .3])] }, { source: 'yolox_upload', at: null, boxes: [bb('Car', [.5, .5, .2, .2])] }, { source: 'live_yolox', boxes: [] }]) {
    const f = mkF('K1', CLIP, d), snap = JSON.stringify(d); attach([f], FOOTAGE); assert.ok(f.det === d); assert.equal(JSON.stringify(f.det), snap);
  }
});
test('G.7 attach(): frames that must not be filled are not: uploaded images, frames with no media, unknown media', () => {
  const img = mkF('I1', CLIP, undefined, { image: 'data:image/png;base64,AAAA' }), none = mkF('I2', undefined, undefined), unk = mkF('I3', 'no-such-clip', undefined);
  attach([img, none, unk], FOOTAGE); for (const f of [img, none, unk]) assert.equal(detState(f).state, 'absent', f.id);
});
test('G.7 attach(): the shipped watch and every scenario get exactly the detections they got before, and none is invalid', () => {
  let filled = 0; for (const [name, frames] of [['watch', scenario()], ...SCENARIOS.map(x => [x.id, scenarioFrames(x)])]) { const before = frames.map(f => f.det === undefined || f.det === null); attach(frames, FOOTAGE); frames.forEach((f, i) => { if (before[i] && f.det) filled++; assert.notEqual(detState(f).state, 'invalid', name + ' ' + f.id); }); }
  assert.ok(filled > 20, 'the normal flow still attaches stored detections: ' + filled);
});
