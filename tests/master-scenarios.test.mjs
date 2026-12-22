// The Master's incident reasoning, scenario by scenario (A to H). Each expectation is written from what a careful operator would say,
// not read back from the engine. Times are minutes from midnight: 720 = 12:00 (day), 1430 = 23:50 (inside the 23:00 to 05:00 after-hours window).
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../public/engine/engine.js';
import { assessAlert, incidentContext, reconcile, assessFrame } from '../public/engine/assess.js';

const fr = (id, t, zone, text, drone = 1, x = {}) => ({ id, t, zone, drone, alt: 30, battery: 80, dock: 'airborne', text, ...x });
const dec = s => s.alerts.map(a => ({ a, d: assessAlert(s, a) }));
const ruleOf = (s, r) => s.alerts.filter(a => a.rule === r);

test('A: two drones see the same person: one entity, one alert, named by both drones, strong evidence, and not two alarms', () => {
  const s = build([fr('A1', 1430, 'gate', 'Person in red jacket standing at main gate', 1), fr('A2', 1432, 'gate', 'Man wearing red jacket at the main gate', 2)]);
  assert.equal(s.entities.length, 1); assert.equal(s.entities[0].sightings.length, 2); assert.equal(s.entities[0].visits, 1, 'one visit, not two');
  const al = ruleOf(s, 'afterHours'); assert.equal(al.length, 1); assert.deepEqual(al[0].drones.slice().sort(), [1, 2]);
  const d = assessAlert(s, al[0]); assert.equal(d.quality.level, 'strong'); assert.match(d.quality.why, /2 drones/);
});
test('A: corroboration is a second DRONE, not a second look by the same drone (duplication is not corroboration)', () => {
  const one = build([fr('A1', 1430, 'gate', 'Person in red jacket standing at main gate', 1), fr('A2', 1432, 'gate', 'Person in red jacket standing at main gate', 1)]);
  const d1 = assessAlert(one, ruleOf(one, 'afterHours')[0]); assert.notEqual(d1.quality.level, 'strong', 'text-only frames from one drone are not strong'); assert.deepEqual(one.alerts[0].drones, [1]);
  const two = build([fr('A1', 1430, 'gate', 'Person in red jacket standing at main gate', 1), fr('A2', 1432, 'gate', 'Person in red jacket standing at main gate', 2)]);
  assert.equal(assessAlert(two, ruleOf(two, 'afterHours')[0]).quality.level, 'strong');
});
test('B: two drones, two different people, same zone and minute: two entities, two alerts, and neither corroborates the other', () => {
  const s = build([fr('B1', 1430, 'gate', 'Person in red jacket at main gate', 1), fr('B2', 1430, 'gate', 'Person in blue jacket at main gate', 2)]);
  assert.equal(s.entities.length, 2); const al = ruleOf(s, 'afterHours'); assert.equal(al.length, 2);
  for (const { a, d } of dec(s)) { assert.equal(a.drones.length, 1, 'each alert has only its own drone'); assert.equal(d.context.corroboration.drones.length, 0, 'a different person is not a second look'); assert.equal(d.context.contradiction.frames.length, 0, 'and not a contradiction either'); assert.notEqual(d.quality.level, 'strong'); assert.notEqual(d.level, 'threat_confirmed'); }
});
test('C: a person who leaves and returns 30 minutes later is the same entity on a second visit; a 3-minute gap is the same visit', () => {
  const s = build([fr('C1', 720, 'gate', 'Person in red jacket at main gate'), fr('C2', 722, 'gate', 'Person in red jacket at main gate'), fr('C3', 752, 'gate', 'Person in red jacket at main gate')]);
  assert.equal(s.entities.length, 1, 'identity is kept across the gap'); const e = s.entities[0]; assert.equal(e.visits, 2); assert.equal(e.sightings.length, 3);
  assert.match(s.byId.C3.reports.tracker.say, /came back, visit 2/); assert.match(s.byId.C2.reports.tracker.say, /stayed 2 min|at /);
  const near = build([fr('C1', 720, 'gate', 'Person in red jacket at main gate'), fr('C2', 723, 'gate', 'Person in red jacket at main gate')]); assert.equal(near.entities[0].visits, 1);
  assert.equal(incidentContext(s, { id: 'x', t: 752, last: 752, zone: 'gate', frames: ['C3'], drones: [1], entities: [e.id] }).history.priorVisits, 2, 'earlier sightings are history, not part of this one');
});
test('C: a vehicle that returns after a gap is counted as a repeat visit and raised, a person in daylight is not', () => {
  const s = build([fr('V1', 600, 'gate', 'Blue Ford F150 at main gate'), fr('V2', 700, 'gate', 'Blue Ford F150 at main gate')]);
  assert.equal(s.entities.length, 1); assert.equal(s.entities[0].visits, 2); assert.equal(ruleOf(s, 'repeat').length, 1);
});
test('D: a person in daylight doing nothing wrong is an object, never a threat, with no alert at all', () => {
  const s = build([fr('D1', 720, 'gate', 'Person in hi-vis vest walking past the main gate')]);
  assert.equal(s.alerts.length, 0); assert.equal(s.byId.D1.assess.level, 'object_detected'); assert.match(s.byId.D1.assess.why, /not a th/i);
});
test('D: many ordinary sightings of the same person in daylight raise nothing', () => {
  const s = build(Array.from({ length: 12 }, (_, i) => fr('D' + i, 600 + i * 40, 'gate', 'Person in hi-vis vest walking past the main gate'))); assert.equal(s.alerts.length, 0, 'visits alone are not an offence for a person'); assert.ok(s.frames.every(f => f.assess.level === 'object_detected'));
});
test('E: the words say one thing and the detector boxes say another: the Master calls it insufficient evidence and names who disagrees', () => {
  const s = build([fr('E1', 1430, 'gate', 'Hooded person at main gate', 1, { origin: 'dataset_label', det: { source: 'dataset_label', boxes: [] } })]);
  const a = s.alerts[0], d = assessAlert(s, a); assert.equal(d.level, 'insufficient_evidence'); assert.ok(d.conflicts.some(c => c.between.some(x => /Detector/.test(x))));
  assert.equal(s.byId.E1.assess.level, 'insufficient_evidence'); assert.match(d.why, /disagree/i);
});
test('E: a critical rule survives the same disagreement, and a model that says "false alarm" cannot lower it', () => {
  const s = build([fr('E1', 1430, 'fence', 'Person climbing over perimeter fence', 1, { origin: 'dataset_label', det: { source: 'dataset_label', boxes: [] } })]);
  const crit = s.alerts.find(a => a.sev === 'critical'), d = assessAlert(s, crit); assert.equal(d.level, 'threat_confirmed'); assert.equal(d.locked, true); assert.ok(d.conflicts.length, 'the disagreement is still shown');
  const r = reconcile(crit, { verdict: 'False alarm, log only' }); assert.equal(r.applied, false); assert.match(r.note, /Refused|critical/i);
});
test('F: one drone sees a person, another covering the zone shows nothing: that is NOT corroboration and it lowers certainty', () => {
  const s = build([fr('F1', 1430, 'gate', 'Hooded person at main gate', 1), fr('F2', 1432, 'gate', 'Main gate clear, nothing in view', 2)]);
  const a = ruleOf(s, 'afterHours')[0], d = assessAlert(s, a), c = d.context;
  assert.deepEqual(c.corroboration.drones, [], 'an empty frame is not a second look at the person'); assert.deepEqual(c.contradiction.frames, ['F2']);
  assert.notEqual(d.quality.level, 'strong'); assert.equal(d.level, 'insufficient_evidence'); assert.ok(d.conflicts.some(x => /[Nn]othing confirms/.test(x.text)));
  assert.match(d.why, /second look/); assert.notEqual(d.level, 'nothing_detected', 'and it is not dismissed either');
});
test('F: the same two drones where the second DOES see the person: corroboration, no contradiction', () => {
  const s = build([fr('F1', 1430, 'gate', 'Hooded person at main gate', 1), fr('F2', 1432, 'gate', 'Hooded person at main gate', 2)]);
  const d = assessAlert(s, ruleOf(s, 'afterHours')[0]); assert.equal(d.context.contradiction.frames.length, 0); assert.equal(d.quality.level, 'strong'); assert.equal(d.level, 'threat_confirmed');
});
test('F: a frame from another zone, or from long after the person left, is not a contradiction', () => {
  const s = build([fr('F1', 1430, 'gate', 'Hooded person at main gate', 1), fr('F2', 1431, 'garage', 'Garage clear, nothing in view', 2), fr('F3', 1445, 'gate', 'Main gate clear, nothing in view', 2)]);
  assert.equal(assessAlert(s, ruleOf(s, 'afterHours')[0]).context.contradiction.frames.length, 0);
});
test('F: a contradiction cannot lower a critical alert', () => {
  const s = build([fr('F1', 1430, 'fence', 'Person climbing over perimeter fence', 1), fr('F2', 1431, 'fence', 'Perimeter fence clear, nothing in view', 2)]);
  const crit = s.alerts.find(a => a.sev === 'critical'), d = assessAlert(s, crit); assert.equal(d.context.contradiction.frames.length, 1); assert.equal(d.level, 'threat_confirmed'); assert.equal(d.locked, true);
});
test('G: one person seen in three zones is one entity with one alert, tracked as moving, not three people', () => {
  const s = build([fr('G1', 1430, 'gate', 'Person in red jacket at main gate'), fr('G2', 1436, 'fence', 'Person in red jacket at perimeter fence'), fr('G3', 1442, 'garage', 'Person in red jacket near garage')]);
  assert.equal(s.entities.length, 1); assert.equal(s.entities[0].sightings.map(x => x.zone).join(), 'gate,fence,garage'); assert.match(s.byId.G2.reports.tracker.say, /moved from/); assert.equal(s.entities[0].visits, 1);
  assert.equal(ruleOf(s, 'afterHours').length, 1, 'one story, not three alarms');
});
test('G: the same description in two places in the same minute is two people, not one in two places', () => {
  const s = build([fr('G1', 1430, 'gate', 'Person in red jacket at main gate', 1), fr('G2', 1430, 'fence', 'Person in red jacket at perimeter fence', 2)]);
  assert.equal(s.entities.length, 2);
});
test('H: a milder alert that escalates to a critical one is read as one incident, in order, and only the critical step is "confirmed" by that rule', () => {
  const s = build([fr('H1', 1430, 'fence', 'Person in black hoodie standing at perimeter fence'), fr('H2', 1434, 'fence', 'Person in black hoodie standing at perimeter fence'), fr('H3', 1438, 'fence', 'Person in black hoodie climbing over the perimeter fence')]);
  const first = s.alerts.find(a => a.rule === 'afterHours'), crit = s.alerts.find(a => a.rule === 'breach');
  assert.equal(crit.sev, 'critical'); const dc = assessAlert(s, crit); assert.equal(dc.level, 'threat_confirmed'); assert.equal(dc.locked, true);
  assert.equal(dc.context.incident.escalating, true); assert.deepEqual(dc.context.incident.rules.slice(-1), ['breach']); assert.equal(dc.context.incident.worst, 'critical');
  assert.ok(dc.context.history.earlierAlerts.some(e => e.id === first.id), 'the earlier alerts are named as history');
  const d1 = assessAlert(s, first); assert.notEqual(d1.level, 'nothing_detected'); assert.equal(d1.locked, false, 'the milder alert is not retroactively locked');
  assert.equal(s.alerts.filter(a => a.entities.includes('person-in-black-hoodie')).length, 3, 'one party, three alerts, one incident'); assert.equal(incidentContext(s, first).incident.ids.length, 3);
});
test('H: an unrelated critical alert elsewhere does not make an earlier mild alert "escalating"', () => {
  const s = build([fr('H1', 1430, 'gate', 'Person in red jacket at main gate'), fr('H2', 1436, 'fence', 'Person in black hoodie climbing over the perimeter fence', 2)]);
  const mild = s.alerts.find(a => a.rule === 'afterHours' && a.entities.includes('person-in-red-jacket')); assert.equal(incidentContext(s, mild).incident?.escalating ?? false, false);
});
test('Master: every decision explains itself, cites frames that exist, and uses only the fixed vocabulary', () => {
  const s = build([fr('X1', 1430, 'gate', 'Hooded person at main gate', 1), fr('X2', 1432, 'gate', 'Main gate clear', 2), fr('X3', 1436, 'fence', 'Person climbing over perimeter fence', 1)]);
  for (const { a, d } of dec(s)) { assert.ok(d.why.length > 20); assert.ok(['insufficient_evidence', 'suspicious_behaviour', 'threat_confirmed'].includes(d.level)); for (const f of a.frames) assert.ok(s.byId[f]); for (const id of [...d.context.corroboration.frames, ...d.context.contradiction.frames]) assert.ok(s.byId[id]); }
  for (const f of s.frames) assert.ok(assessFrame(f, f.reports).why);
});
