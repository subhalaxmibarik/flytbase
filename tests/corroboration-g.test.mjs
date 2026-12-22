// Phase G: contradiction versus corroboration, one case at a time (A to H of the brief), plus the identity and "missing output" rules.
// Times are minutes from midnight: 1430 = 23:50 (after hours), 720 = noon. Expectations come from what an operator should be told, not from the engine's output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../public/engine/engine.js';
import { assessAlert, reconcile, identityBasis } from '../public/engine/assess.js';

const fr = (id, t, zone, text, drone = 1, x = {}) => ({ id, t, zone, drone, alt: 30, battery: 80, dock: 'airborne', text, ...x });
const night = s => s.alerts.filter(a => a.rule === 'afterHours'), one = (s, rule = 'afterHours') => s.alerts.find(a => a.rule === rule);
const box = (label, score = .8) => ({ label, score, box: [10, 10, 40, 80] });

test('A: two drones see the same described person inside the window: corroboration, and the explanation names both drones', () => {
  const s = build([fr('A1', 1430, 'gate', 'Person in red jacket at main gate', 1), fr('A2', 1433, 'gate', 'Person in red jacket at main gate', 2)]), a = one(s), d = assessAlert(s, a);
  assert.equal(s.entities.length, 1); assert.deepEqual(a.drones.slice().sort(), [1, 2]); assert.equal(d.quality.level, 'strong'); assert.match(d.quality.why, /2 drones/); assert.equal(d.context.contradiction.frames.length, 0);
});
test('A2: one drone seeing the person again and again is repetition, not corroboration', () => {
  const s = build([1, 2, 3, 4].map(i => fr('A' + i, 1428 + i, 'gate', 'Person in red jacket at main gate', 1))), d = assessAlert(s, one(s));
  assert.notEqual(d.quality.level, 'strong'); assert.equal(d.context.corroboration.drones.length, 0); assert.equal(one(s).drones.length, 1);
});
test('B: two drones, two different people in one zone: two entities, two alerts, neither corroborates nor contradicts the other', () => {
  const s = build([fr('B1', 1430, 'gate', 'Person in red jacket at the gate', 1), fr('B2', 1431, 'gate', 'Person in blue jacket at the gate', 2)]);
  assert.equal(s.entities.length, 2); assert.equal(night(s).length, 2);
  for (const a of night(s)) { const d = assessAlert(s, a); assert.equal(a.drones.length, 1); assert.deepEqual(d.context.corroboration.drones, []); assert.deepEqual(d.context.contradiction.frames, [], 'a different person is not an empty frame'); assert.deepEqual(d.context.uncertain.frames, []); assert.notEqual(d.quality.level, 'strong'); }
});
test('C: another drone in the zone shows no one: a contradiction, named by drone and frame, worded as "not proof of absence"', () => {
  const s = build([fr('C1', 1430, 'gate', 'Hooded person at main gate', 1), fr('C2', 1432, 'gate', 'Main gate clear, nothing in view', 2)]), d = assessAlert(s, one(s)), c = d.context.contradiction;
  assert.deepEqual(c.drones, [2]); assert.deepEqual(c.frames, ['C2']); const x = d.conflicts.find(k => /confirms/.test(k.text));
  assert.ok(x, 'a conflict is listed'); assert.match(x.text, /C2/); assert.match(x.text, /does not prove nobody was there/); assert.deepEqual(x.between, ['This alert', 'Drone 2']); assert.ok(!x.benign);
  assert.equal(d.level, 'insufficient_evidence'); assert.notEqual(d.quality.level, 'strong'); assert.match(d.why, /second look/, 'the alert is not dismissed, it is held as needing a second look');
});
test('D: the other drone\'s frame could not be read (no detector output, bad view, empty, on the pad): uncertainty is kept, it is NOT a contradiction', () => {
  const views = [['lens fogged', fr('D2', 1432, 'gate', 'Lens fogged, cannot see the gate', 2)], ['too dark', fr('D2', 1432, 'gate', 'Image too dark to make out anything', 2)], ['no signal', fr('D2', 1432, 'gate', 'Camera error, no feed', 2)], ['empty description, no boxes', fr('D2', 1432, 'gate', '', 2)], ['drone on the pad', fr('D2', 1432, 'gate', 'Main gate clear', 2, { dock: 'docked' })]];
  for (const [name, f] of views) {
    const s = build([fr('D1', 1430, 'gate', 'Hooded person at main gate', 1), f]), d = assessAlert(s, one(s)), c = d.context;
    assert.deepEqual(c.contradiction.frames, [], name); assert.deepEqual(c.uncertain.frames, ['D2'], name); assert.notEqual(d.level, 'insufficient_evidence', `${name}: an unreadable frame must not lower the finding`);
    const k = d.conflicts.find(x => /could not be read/.test(x.text)); assert.ok(k && k.benign && /D2/.test(k.text) && k.between[1] === 'Drone 2', name);
  }
});
test('D2: a missing detector report is missing data, not "nothing there"', () => {
  const s = build([fr('D1', 1430, 'gate', 'Hooded person at main gate', 1), fr('D2', 1432, 'gate', 'Main gate clear', 2)]); const plain = assessAlert(s, one(s)); assert.deepEqual(plain.context.contradiction.frames, ['D2'], 'a readable clear frame does contradict');
  delete s.byId.D2.reports; delete s.frames.find(f => f.id === 'D2').reports; const d = assessAlert(s, one(s)); assert.deepEqual(d.context.contradiction.frames, []); assert.deepEqual(d.context.uncertain.frames, ['D2']);
});
test('D3: the description says "clear" but the detector boxed a person: the frame does not contradict the alert', () => {
  const s = build([fr('D1', 1430, 'gate', 'Hooded person at main gate', 1), fr('D2', 1432, 'gate', 'Main gate clear', 2, { det: { source: 'yolox', boxes: [box('Person')] } })]), d = assessAlert(s, one(s));
  assert.deepEqual(d.context.contradiction.frames, []); assert.notEqual(d.level, 'nothing_detected');
});
test('D4: a frame showing only a dog (no person) is not support, and counts only as a weak contradiction that says it proves nothing', () => {
  const s = build([fr('D1', 1430, 'gate', 'Hooded person at main gate', 1), fr('D2', 1432, 'gate', 'Dog near main gate', 2)]), d = assessAlert(s, one(s));
  assert.deepEqual(d.context.corroboration.drones, []); assert.equal(d.context.contradiction.frames.length, 1, 'the frame does show no person'); assert.match(d.conflicts.find(x => /confirms/.test(x.text)).text, /does not prove/);
});
test('E: a person who leaves and returns 30 minutes later is the same entity on a second visit, not a second person and not one long visit', () => {
  const s = build([fr('E1', 1430, 'gate', 'Person in red jacket at the gate', 1), fr('E2', 1431, 'gate', 'Gate clear, nothing in view', 1), fr('E3', 1461, 'gate', 'Person in red jacket at the gate', 1)]);
  assert.equal(s.entities.length, 1); assert.equal(s.entities[0].visits, 2); assert.deepEqual(s.entities[0].sightings.map(x => x.id), ['E1', 'E3']);
});
test('F: a vehicle seen by two drones: matched on its plate it is corroboration; matched only on place and time it is NOT strong', () => {
  const plate = t => build([fr('V1', 1260, 'gate', t, 1), fr('V2', 1330, 'gate', t, 2), fr('V3', 1400, 'gate', t, 1)]), P = 'Blue Ford F150, plate MH12AB3456, entering main gate';
  const withPlate = plate(P), a = one(withPlate, 'repeat'); assert.equal(withPlate.entities.length, 1); assert.equal(identityBasis(withPlate.entities[0]), 'plate'); assert.equal(assessAlert(withPlate, a).quality.level, 'strong');
  const bare = plate('Blue car entering main gate'), b = one(bare, 'repeat'), db = assessAlert(bare, b); assert.equal(identityBasis(bare.entities[0]), 'position'); assert.equal(db.quality.level, 'moderate'); assert.match(db.quality.why, /place and time only/); assert.match(db.quality.why, /cannot be ruled out/);
  const other = plate(P.replace('MH12AB3456', 'KA01ZZ9999')); assert.equal(other.entities.length, 1); const two = build([fr('V1', 1260, 'gate', P, 1), fr('V2', 1330, 'gate', P.replace('MH12AB3456', 'KA01ZZ9999'), 2)]); assert.equal(two.entities.length, 2, 'two different plates are two vehicles');
});
test('F2: a bare "person" seen by two drones is merged by place and time, and is therefore only moderate evidence, never strong; a described person is', () => {
  const bare = build([fr('P1', 1430, 'gate', 'Person at the gate', 1), fr('P2', 1431, 'gate', 'Person at the gate', 2)]), db = assessAlert(bare, one(bare));
  assert.equal(identityBasis(bare.entities[0]), 'position'); assert.equal(db.quality.level, 'moderate'); assert.notEqual(db.level, 'threat_confirmed', 'a high rule needs STRONG evidence for that');
  const dsc = build([fr('P1', 1430, 'gate', 'Person in red jacket at the gate', 1), fr('P2', 1431, 'gate', 'Person in red jacket at the gate', 2)]); assert.equal(assessAlert(dsc, one(dsc)).quality.level, 'strong');
});
test('G: a critical alert with conflicting evidence stays visible and locked, and no model answer can dismiss it', () => {
  const s = build([fr('G1', 1430, 'fence', 'Person climbing over perimeter fence', 1), fr('G2', 1431, 'fence', 'Perimeter fence clear, nothing in view', 2)]), a = s.alerts.find(x => x.sev === 'critical'), d = assessAlert(s, a);
  assert.ok(a); assert.equal(d.level, 'threat_confirmed'); assert.equal(d.locked, true); assert.ok(d.conflicts.some(x => /confirms/.test(x.text)), 'the conflict is shown, not hidden');
  for (const v of ['false alarm', 'clear', 'Log only', 'dismiss, false positive']) { const r = reconcile(a, { verdict: v }); assert.equal(r.applied, false, v); assert.equal(r.agrees, false); assert.match(r.note, /Refused|only an operator/); }
  assert.equal(s.alerts.find(x => x.id === a.id).sev, 'critical', 'the alert itself is untouched');
});
test('H: a second drone sees the same entity outside the window: a separate visit, no unsupported corroboration', () => {
  const s = build([fr('H1', 1430, 'gate', 'Person in red jacket at the gate', 1), fr('H2', 1431, 'gate', 'Gate clear', 1), fr('H3', 1470, 'gate', 'Person in red jacket at the gate', 2)]), first = night(s)[0], d = assessAlert(s, first);
  assert.equal(s.entities.length, 1); assert.equal(s.entities[0].visits, 2); assert.deepEqual(d.context.corroboration.drones, [], '40 minutes later is not a second look at the same moment'); assert.deepEqual(first.drones, [1]); assert.notEqual(d.quality.level, 'strong');
});
test('the Master never calls an unconfirmed alert "nothing detected", and never raises the level because a frame was empty', () => {
  const clear = build([fr('Z1', 1430, 'gate', 'Hooded person at main gate', 1)]), base = assessAlert(clear, one(clear)).level;
  const withEmpty = build([fr('Z1', 1430, 'gate', 'Hooded person at main gate', 1), fr('Z2', 1431, 'gate', 'Main gate clear', 2)]), d = assessAlert(withEmpty, one(withEmpty));
  assert.notEqual(d.level, 'nothing_detected'); assert.notEqual(d.level, 'threat_confirmed'); assert.ok(['suspicious_behaviour', 'insufficient_evidence'].includes(d.level)); assert.ok(base !== 'threat_confirmed');
});
