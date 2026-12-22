// Structured grounding: a model answer is accepted only if every claim matches the engine's own records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenario } from './fixture.mjs';
import { build } from '../public/engine/engine.js';
import { clock } from '../public/engine/engine.js';
import { verifyClaim, coverage, groundAnswer, actionSupported, checkTriage, explainProblems } from '../public/engine/grounding.js';

const s = build(scenario());
const tf = s.frames.find(f => /f150/i.test(f.text)), battery = s.alerts.find(a => a.rule === 'battery'), breach = s.alerts.find(a => a.rule === 'breach'), repeat = s.alerts.find(a => a.rule === 'repeat');
const codes = c => verifyClaim(s, c).map(p => p.code);
const good = { frame: tf.id, object: 'blue truck', time: clock(tf.t) };

test('grounding: a fully correct claim passes', () => assert.deepEqual(verifyClaim(s, good), []));
test('grounding: a frame that does not exist', () => assert.deepEqual(codes({ frame: 'F9999' }), ['unknown_frame']));
test('grounding: a claim with no frame', () => { assert.deepEqual(codes({ object: 'truck' }), ['no_frame']); assert.deepEqual(codes(null), ['no_frame']); assert.deepEqual(codes('F01'), ['no_frame']); });
test('grounding: the time must be that frame\'s time, and a valid time', () => { assert.deepEqual(codes({ ...good, time: '03:33' }), ['time_mismatch']); assert.deepEqual(codes({ ...good, time: '25:00' }), ['bad_time']); assert.deepEqual(codes({ ...good, time: 'noon' }), ['bad_time']); });
test('grounding: the object must be among that frame\'s detections', () => { assert.deepEqual(codes({ ...good, object: 'red helicopter' }), ['object_not_in_frame']); assert.deepEqual(codes({ ...good, object: 'person' }), ['object_not_in_frame']); assert.deepEqual(codes({ ...good, object: '' }), ['object_not_in_frame']); });
test('grounding: colour and kind must belong to the same object', () => {
  const two = s.frames.find(f => (f.reports.detector.objects || []).length >= 2); if (!two) return;
  const [a, b] = two.reports.detector.objects; if (a.color && b.color && a.color !== b.color) assert.deepEqual(verifyClaim(s, { frame: two.id, object: `${b.color} ${a.kind || a.label}` }).length > 0 || a.kind === b.kind, true);
});
test('grounding: the drone must be the one that took the frame', () => { const d = tf.drone || 'd1', other = d === 'd1' ? 'drone 2' : 'drone 1'; assert.deepEqual(codes({ ...good, drone: other }), ['wrong_drone']); assert.deepEqual(codes({ ...good, drone: d }), []); assert.deepEqual(codes({ ...good, drone: 'Drone ' + d.slice(1) }), []); });
test('grounding: the zone must be that frame\'s zone', () => { const other = tf.zone === 'gate' ? 'fence' : 'gate'; assert.deepEqual(codes({ ...good, zone: other }), ['zone_mismatch']); assert.deepEqual(codes({ ...good, zone: tf.zone }), []); assert.deepEqual(codes({ ...good, zone: 'moon base' }), ['unknown_zone']); });
test('grounding: the entity must exist and be in the frame', () => {
  assert.deepEqual(codes({ ...good, entity: 'blue-ford-f150' }), []); assert.deepEqual(codes({ ...good, entity: 'purple-unicorn' }), ['unknown_entity']);
  const elsewhere = s.entities.find(e => !e.sightings.some(x => x.id === tf.id)); assert.deepEqual(codes({ frame: tf.id, entity: elsewhere.id }), ['entity_not_in_frame']);
});
test('grounding: the event must be a rule that fired on that frame', () => {
  assert.deepEqual(codes({ frame: breach.frames[0], rule: 'breach' }), []); assert.deepEqual(codes({ frame: breach.frames[0], rule: 'fire' }), ['rule_not_supported']);
  assert.deepEqual(codes({ frame: tf.id, rule: 'breach' }), ['rule_not_supported']); assert.deepEqual(codes({ frame: tf.id, rule: 'teleport' }), ['unknown_rule']);
});
test('grounding: a recommended action must follow from the incident category', () => {
  const f = battery.frames[0];
  assert.deepEqual(codes({ frame: f, rule: 'battery', action: battery.action }), []); assert.deepEqual(codes({ frame: f, rule: 'battery', action: 'Watch the return' }), []);
  assert.deepEqual(codes({ frame: f, rule: 'battery', action: 'Call the police' }), ['action_not_supported'], 'a low battery never warrants police');
  assert.deepEqual(codes({ frame: breach.frames[0], rule: 'breach', action: 'Call the police' }), [], 'a critical breach does');
  assert.deepEqual(codes({ frame: breach.frames[0], rule: 'breach', action: 'Call the fire brigade' }), ['action_not_supported'], 'but not the fire brigade');
  assert.deepEqual(codes({ frame: tf.id, action: 'Dispatch guard' }).length ? ['x'] : [], tf.id && s.alerts.some(a => a.frames.includes(tf.id)) ? [] : ['x']);
  assert.deepEqual(codes({ frame: s.frames.find(f => !s.alerts.some(a => a.frames.includes(f.id))).id, action: 'Check the gate' }), ['action_without_incident']);
});
test('grounding: actionSupported on its own', () => { assert.equal(actionSupported(repeat, 'Sound the siren and evacuate').ok, false); assert.equal(actionSupported(repeat, '').ok, false); assert.equal(actionSupported(repeat, 'Check plate against the visitor list').ok, true); assert.equal(actionSupported(repeat, 'Mow the lawn').ok, false); assert.equal(checkTriage(repeat, { action: 'Review the frames' }).ok, true); assert.equal(checkTriage(battery, { action: 'Arrest the pilot' }).ok, false); });

test('grounding: the wording may not say more than the claims prove', () => {
  const c = [good];
  assert.deepEqual(coverage(s, `A blue truck at ${clock(tf.t)}.`, c), []);
  assert.equal(coverage(s, 'A blue truck at 03:33.', c)[0].code, 'uncovered_time');
  assert.equal(coverage(s, 'A blue truck, seen by drone 2.', [{ ...good, drone: 'd1' }])[0].code, 'uncovered_drone');
  assert.equal(coverage(s, 'Seen by both drones.', c)[0].code, 'uncovered_drone');
  assert.equal(coverage(s, 'See F77 for more.', c)[0].code, 'uncovered_frame');
  assert.equal(coverage(s, 'A red truck.', c)[0].code, 'uncovered_subject');
  assert.equal(coverage(s, 'A helicopter.', c)[0].code, 'uncovered_subject');
});
test('grounding: a verified answer is accepted and reports the frames it used', () => {
  const g = groundAnswer(s, { text: `The blue Ford truck entered the garage at ${clock(tf.t)}.`, claims: [good] }); assert.equal(g.level, 'verified', JSON.stringify(g.problems)); assert.deepEqual(g.frames, [tf.id]);
});
test('grounding: an answer with no evidence is rejected, not trusted', () => { const g = groundAnswer(s, { text: 'A truck came by.' }); assert.equal(g.level, 'rejected'); assert.ok(g.problems.some(p => p.code === 'no_claims')); });
test('grounding: one bad claim rejects the whole answer', () => { const g = groundAnswer(s, { text: 'A blue truck.', claims: [good, { frame: tf.id, time: '03:33' }] }); assert.equal(g.level, 'rejected'); assert.match(explainProblems(g), /time/); });
test('grounding: an invented timestamp in the prose is caught even when every claim is right', () => { assert.equal(groundAnswer(s, { text: 'A blue truck at 02:00.', claims: [good] }).level, 'rejected'); });
test('grounding: an invented vehicle in the prose is caught', () => { assert.equal(groundAnswer(s, { text: 'A blue truck and a red van.', claims: [good] }).level, 'rejected'); });
test('grounding: wrong drone attribution rejects', () => { const d = tf.drone || 'd1'; assert.equal(groundAnswer(s, { text: 'A blue truck, seen by drone 2.', claims: [{ ...good, drone: d === 'd2' ? 'd1' : 'd2' }] }).level, 'rejected'); });
test('grounding: malformed model output never throws', () => {
  for (const r of [null, undefined, {}, { text: 5 }, { text: 'x', claims: 'nope' }, { text: 'x', claims: [null, 5, {}] }, { text: 'x', claims: Array(50).fill({ frame: 'F9999' }) }, { text: 'x'.repeat(1e5), claims: [good] }]) assert.equal(groundAnswer(s, r).level, 'rejected');
});
test('grounding: no more than eight claims are considered', () => { const g = groundAnswer(s, { text: 'A blue truck.', claims: Array(50).fill(good) }); assert.equal(g.claims.length, 8); });
test('grounding: text for which the page has no frames (the summary) gets the word-level check only', () => {
  assert.equal(groundAnswer(s, { text: 'A blue Ford truck visited twice.' }, { needClaims: false }).level, 'verified'); assert.equal(groundAnswer(s, { text: 'A red helicopter landed at 02:00.' }, { needClaims: false }).level, 'rejected');
});
