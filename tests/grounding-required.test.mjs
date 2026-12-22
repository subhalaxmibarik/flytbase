// The seven required grounding cases, plus "a model may not excuse a critical incident" and a readable fallback.
// Fixture: tests/searchfix.mjs (two drones). A01 blue Ford F150 12:00 d1 garage; A05 same truck 17:40 d1 garage (repeat alert);
// A03 courier d2 12:33 gate (loiter alert); A06 hooded person d1 23:58 gate; A09 person climbing fence 00:25 d2 (critical breach).
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from './searchfix.mjs';
import { verifyClaim, groundAnswer, actionSupported, explainProblems, plain } from '../public/engine/grounding.js';

const s = watch(), codes = c => verifyClaim(s, c).map(p => p.code);
const truckA = { frame: 'A01', entity: 'blue-ford-f150', time: '12:00', drone: 'drone 1', zone: 'garage', object: 'blue truck' };

test('required 0: the reference claim is fully correct, so a failure below is caused by the one field changed', () => assert.deepEqual(verifyClaim(s, truckA), []));
test('required 1: the right entity with the wrong timestamp is rejected', () => { assert.deepEqual(codes({ ...truckA, time: '17:40' }), ['time_mismatch']); assert.deepEqual(codes({ ...truckA, time: '12:01' }), ['time_mismatch'], 'one minute off is wrong'); assert.deepEqual(codes({ ...truckA, time: '25:00' }), ['bad_time']); });
test('required 2: the right timestamp with the wrong drone is rejected', () => { assert.deepEqual(codes({ ...truckA, drone: 'drone 2' }), ['wrong_drone']); assert.deepEqual(codes({ frame: 'A03', time: '12:33', drone: 'drone 1' }), ['wrong_drone']); assert.deepEqual(codes({ frame: 'A03', time: '12:33', drone: 'd2' }), [], 'the right drone, in any spelling, passes'); });
test('required 3: an existing vehicle attributed to a frame it is not in is rejected, even though both exist', () => {
  assert.ok(s.byId.A05 && s.entities.some(e => e.id === 'blue-ford-f150'));
  assert.deepEqual(codes({ frame: 'A02', entity: 'blue-ford-f150' }), ['entity_not_in_frame'], 'the courier frame');
  assert.deepEqual(codes({ frame: 'A05', entity: 'blue-ford-f150' }), [], 'its real second frame');
  assert.deepEqual(codes({ frame: 'A08', entity: 'Blue Ford F150' }), ['entity_not_in_frame'], 'by label too');
});
test('required 4: a non-existent entity is rejected', () => { assert.deepEqual(codes({ frame: 'A01', entity: 'red-ferrari' }), ['unknown_entity']); assert.deepEqual(codes({ frame: 'A01', entity: '' }), ['unknown_entity']); });
test('required 5: an alert classification the rules did not raise on that frame is rejected', () => {
  assert.deepEqual(codes({ frame: 'A09', rule: 'breach' }), [], 'the real one'); assert.deepEqual(codes({ frame: 'A01', rule: 'breach' }), ['rule_not_supported'], 'a real rule, not raised on this frame'); assert.deepEqual(codes({ frame: 'A09', rule: 'terrorism' }), ['unknown_rule']);
  assert.deepEqual(codes({ frame: 'A09', rule: 'loiter' }), ['rule_not_supported'], 'a real rule that fired elsewhere');
});
test('required 6: an unsupported recommended action is rejected, and an escalation the category does not warrant too', () => {
  assert.deepEqual(codes({ frame: 'A05', rule: 'repeat', action: 'Check plate against the visitor list' }), []);
  assert.deepEqual(codes({ frame: 'A05', rule: 'repeat', action: 'Call the police and evacuate the site' }), ['action_not_supported'], 'a repeat visit does not warrant police');
  assert.deepEqual(codes({ frame: 'A01', action: 'Dispatch guard' }), ['action_without_incident'], 'no incident on this frame');
  assert.deepEqual(codes({ frame: 'A09', rule: 'breach', action: 'Call the police' }), [], 'a critical breach does');
});
test('required 7: several claims where only one is invalid: the whole answer is rejected, the bad claim is identified, and nothing is shown', () => {
  const claims = [truckA, { frame: 'A05', entity: 'blue-ford-f150', time: '17:40', drone: 'drone 1' }, { frame: 'A05', time: '17:41' }];
  const g = groundAnswer(s, { text: 'A blue Ford F150 entered the garage at 12:00 and 17:40.', claims });
  assert.equal(g.level, 'rejected'); assert.deepEqual(g.problems.map(p => [p.code, p.claim]), [['time_mismatch', 2]], 'exactly claim 2 is at fault');
  const ok = groundAnswer(s, { text: 'A blue Ford F150 entered the garage at 12:00 and 17:40.', claims: claims.slice(0, 2) }); assert.equal(ok.level, 'verified'); assert.deepEqual(ok.frames, ['A01', 'A05']);
});
test('a model may describe a critical incident but never excuse it', () => {
  const crit = s.alerts.find(a => a.sev === 'critical'); assert.ok(crit);
  for (const a of ['Log only, false alarm', 'No action needed, just note it', 'Ignore it', 'Dismiss the alert', 'Stand down', 'Close the alert']) assert.equal(actionSupported(crit, a).ok, false, a);
  assert.equal(actionSupported(crit, 'Dispatch guard, drone to follow').ok, true);
  const bad = groundAnswer(s, { text: 'A person at the perimeter fence at 00:25. This is a false alarm, nothing to worry about.', claims: [{ frame: 'A09', time: '00:25', zone: 'fence', rule: 'breach' }] });
  assert.equal(bad.level, 'rejected'); assert.ok(bad.problems.some(p => p.code === 'overrides_critical'));
  const fine = groundAnswer(s, { text: 'A person climbing the perimeter fence at 00:25, a critical breach.', claims: [{ frame: 'A09', time: '00:25', zone: 'fence', rule: 'breach' }] }); assert.equal(fine.level, 'verified');
  const mild = groundAnswer(s, { text: 'The blue Ford F150 came back at 17:40. Nothing to worry about.', claims: [{ frame: 'A05', time: '17:40' }] }); assert.ok(!mild.problems.some(p => p.code === 'overrides_critical'), 'only critical incidents are protected this way');
});
test('the fallback reason is plain language for every problem code, never a raw code', () => {
  const all = ['no_frame', 'unknown_frame', 'bad_time', 'time_mismatch', 'wrong_drone', 'zone_mismatch', 'unknown_zone', 'unknown_entity', 'entity_not_in_frame', 'object_not_in_frame', 'unknown_rule', 'rule_not_supported', 'action_without_incident', 'action_not_supported', 'uncovered_time', 'uncovered_drone', 'uncovered_frame', 'uncovered_subject', 'no_claims', 'too_long', 'no_text', 'legacy', 'overrides_critical'];
  for (const c of all) { const t = plain(c); assert.ok(t.length > 12 && !/_/.test(t) && t !== c, c); }
  const g = groundAnswer(s, { text: 'A blue truck at 12:00.', claims: [{ frame: 'A01', time: '12:05' }] }); const why = explainProblems(g); assert.match(why, /time that is not the frame's/); assert.ok(!/time_mismatch/.test(why));
});
test('malformed claim shapes are rejected, never thrown', () => { for (const c of [null, undefined, 5, 'A01', [], { frame: 7 }, { frame: 'A01', time: {} }, { frame: 'A01', entity: [] }, { frame: 'A01', object: null }]) assert.doesNotThrow(() => verifyClaim(s, c)); assert.deepEqual(codes({ frame: 7 }), ['no_frame']); });
test('a vehicle model such as "Ford F150" is not mistaken for a frame id, but an invented frame id in the prose is still caught', () => {
  assert.equal(groundAnswer(s, { text: 'A blue Ford F150 entered the garage at 12:00.', claims: [truckA] }).level, 'verified');
  const g = groundAnswer(s, { text: 'A blue Ford F150 entered the garage at 12:00 (see F9999).', claims: [truckA] }); assert.equal(g.level, 'rejected'); assert.ok(g.problems.some(p => p.code === 'uncovered_frame'));
});
