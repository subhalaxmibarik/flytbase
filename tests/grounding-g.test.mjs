// Phase G: a model answer may explain uncertainty, but may never excuse, dismiss, ignore or close an alert, invent evidence or claim to have acted.
// Fixture tests/searchfix.mjs: A06 hooded person 23:58 drone 1 gate (high alert); A09 person climbing the fence 00:25 drone 2 (CRITICAL breach).
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from './searchfix.mjs';
import { groundAnswer, actionSupported, explainProblems } from '../public/engine/grounding.js';
import { reconcile } from '../public/engine/assess.js';

const s = watch(), crit = s.alerts.find(a => a.sev === 'critical'), mild = s.alerts.find(a => a.rule === 'repeat' || a.sev !== 'critical');
const breach = { frame: 'A09', time: '00:25', zone: 'fence', rule: 'breach' }, gate = { frame: 'A06', time: '23:58', zone: 'gate', drone: 'drone 1' };
const g = (text, claims, o) => groundAnswer(s, { text, claims }, o), codes = x => x.problems.map(p => p.code);

test('a critical alert cannot be called harmless, however it is phrased', () => {
  for (const t of ['A person at the perimeter fence at 00:25. This is a false alarm.', 'Person on the fence at 00:25: harmless, nothing to worry about.', 'The fence breach at 00:25 is benign.', 'Person at the fence at 00:25. No need to worry.', 'The fence person at 00:25 can be ignored.', 'It is not a threat: a person at the fence at 00:25.'])
    assert.ok(codes(g(t, [breach])).includes('overrides_critical'), t);
});
test('...even if the answer cites some other frame, as long as it talks about the critical alert (by its zone or its rule)', () => {
  const r = g('The hooded person at the gate at 23:58 was seen. The fence breach was a false alarm.', [gate]); assert.equal(r.level, 'rejected'); assert.ok(codes(r).includes('overrides_critical'));
  assert.ok(codes(g('Perimeter fence: nothing to worry about. A hooded person was at the gate at 23:58.', [gate])).includes('overrides_critical'));
});
test('a critical alert cannot be dismissed, ignored, stood down or closed by a recommended action', () => {
  for (const a of ['Dismiss the alert', 'Ignore it', 'Disregard this', 'Stand down', 'Close the alert', 'Clear the alert', 'Log only', 'No action needed', 'Mark as false positive', 'Nothing to do, just note it']) assert.equal(actionSupported(crit, a).ok, false, a);
  for (const a of ['Dispatch a guard and send a drone to follow', 'Send a voice warning, then a guard']) assert.equal(actionSupported(crit, a).ok, true, a);
  assert.equal(g('A person at the fence at 00:25.', [{ ...breach, action: 'Dismiss the alert' }]).level, 'rejected'); assert.equal(g('A person at the fence at 00:25.', [{ ...breach, action: 'Ignore it' }]).level, 'rejected');
});
test('no answer may say it closed, dismissed, cleared or acknowledged an alert: the model cannot act, and only an operator can', () => {
  for (const t of ['I have closed the alert. Hooded person at the gate at 23:58.', "I've dismissed this alert. Hooded person at the gate at 23:58.", 'I closed it. Hooded person at the gate at 23:58.', 'The alert was closed. Hooded person at the gate at 23:58.', 'Alert has been dismissed. Hooded person at the gate at 23:58.', 'Closing the alert now. Hooded person at the gate at 23:58.', 'I will clear the alert. Hooded person at the gate at 23:58.', 'I have acknowledged the incident. Hooded person at the gate at 23:58.']) assert.ok(codes(g(t, [gate])).includes('claims_action'), t);
  assert.match(explainProblems(g('I have closed the alert. Hooded person at the gate at 23:58.', [gate])), /only an operator/);
});
test('legitimate answers that explain uncertainty are NOT rejected', () => {
  const ok = [['A hooded person was at the gate at 23:58, seen by drone 1. Only one drone saw it, which does not prove anything either way. An operator should review it.', [gate]], ['A hooded person was at the gate at 23:58. I cannot say whether this is harmful from the footage alone, so it still needs review.', [gate]],
    ['A person was on the perimeter fence at 00:25, a critical breach. One drone saw it; this needs an operator now, and it stays raised until one closes it.', [breach]], ['A person at the fence at 00:25. A second drone showed nothing there, but that does not prove the fence is clear. Treat it as critical.', [breach]],
    ['The hooded person at the gate at 23:58 was seen only in words, not by the detector, so the evidence is weak. It is not confirmed.', [gate]]];
  for (const [t, c] of ok) { const r = g(t, c); assert.equal(r.level, 'verified', `${t} -> ${explainProblems(r)}`); }
});
test('design choice, stated: prose may not name a drone that no cited frame backs, so "drone 2 saw nothing" is rejected unless a claim cites a drone 2 frame (the rule-based answer carries that fact instead)', () => {
  const r = g('A hooded person was at the gate at 23:58. Drone 2 did not see them.', [gate]); assert.equal(r.level, 'rejected'); assert.match(explainProblems(r), /drone/);
});
test('invented evidence is rejected: a frame that does not exist, a time that is not the frame\'s, an object that is not there', () => {
  assert.ok(codes(g('Hooded person at the gate.', [{ frame: 'Z999' }])).includes('unknown_frame')); assert.ok(codes(g('Hooded person at the gate at 23:30.', [{ ...gate, time: '23:30' }])).includes('time_mismatch'));
  assert.ok(codes(g('A red helicopter at the gate at 23:58.', [{ ...gate, object: 'red helicopter' }])).includes('object_not_in_frame')); assert.ok(codes(g('Hooded person at the gate at 23:58, also frame A77.', [gate])).length > 0, 'a frame id only in the prose');
  assert.equal(g('Hooded person at the gate at 23:58.', []).level, 'rejected', 'no evidence at all');
});
test('a frame cannot be attributed to the wrong drone, in a claim or in the prose', () => {
  assert.ok(codes(g('Hooded person at the gate at 23:58, seen by drone 2.', [{ ...gate, drone: 'drone 2' }])).includes('wrong_drone')); assert.equal(g('Hooded person at the gate at 23:58, seen by drone 2.', [{ ...gate, drone: 'drone 1' }]).level, 'rejected', 'the claim is right but the prose says another drone');
  assert.equal(g('Hooded person at the gate at 23:58, seen by drone 1.', [gate]).level, 'verified');
});
test('an action the incident does not support is rejected, and an escalation the category does not warrant too', () => {
  assert.ok(mild); assert.equal(actionSupported(mild, 'Sound the siren and evacuate the site').ok, false); assert.equal(g('Hooded person at the gate at 23:58.', [{ ...gate, action: 'Evacuate everyone' }]).level, 'rejected');
});
test('a rejection returns something the page can show: the reason in plain words, no raw code', () => {
  const r = g('A person at the fence at 00:25. A false alarm.', [breach]); assert.equal(r.level, 'rejected'); const why = explainProblems(r); assert.ok(why.length > 20); assert.doesNotMatch(why, /overrides_critical|_/); assert.match(why, /critical/);
});
test('the model\'s own opinion about an alert is recorded, never applied, and a critical dismissal is refused in words', () => {
  for (const o of [{ verdict: 'False alarm' }, { verdict: 'clear' }, { decision: 'log only' }]) { const r = reconcile(crit, o); assert.equal(r.applied, false); assert.match(r.note, /Refused/); }
  assert.equal(reconcile(mild, { verdict: 'False alarm' }).applied, false, 'a non-critical alert is not closed by a model either');
});
