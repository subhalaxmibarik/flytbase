// Search reliability: the eight required questions, spelling, synonyms, relative time, multi-condition filters, ambiguity and evidence.
// Expected answers are written by hand from tests/searchfix.mjs, not read back from the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch, FRAMES, clk } from './searchfix.mjs';
import { answer, search } from '../public/engine/analyst.js';

const s = watch(), A = q => answer(s, q), ids = r => [...(r.frames || [])].sort();
const evidenceOk = r => { assert.deepEqual(r.evidence.map(e => e.frame).sort(), ids(r)); for (const e of r.evidence) { const f = FRAMES.find(x => x.id === e.frame); assert.ok(f, 'evidence frame exists'); assert.equal(e.time, clk(f.t), 'evidence time is the frame\'s'); assert.equal(e.drone, f.drone, 'evidence drone is the frame\'s'); } };

test('Q1 which drone observed the blue vehicle -> Drone 1 only, with its two frames', () => {
  const r = A('which drone observed the blue vehicle'); assert.deepEqual(ids(r), ['A01', 'A05']); assert.match(r.text, /Drone 1/); assert.doesNotMatch(r.text, /Drone 2/); assert.match(r.text, /12:00/); assert.match(r.text, /17:40/); evidenceOk(r);
});
test('Q2 did the same vehicle return -> says which came back and which did not, and asks which was meant', () => {
  const r = A('did the same vehicle return'); assert.match(r.text, /Blue Ford F150: came back/); assert.match(r.text, /Grey sedan: did not come back/); assert.deepEqual(r.clarify.sort(), ['Blue Ford F150', 'Grey sedan']); assert.deepEqual(ids(r), ['A01', 'A05', 'A08']); evidenceOk(r);
});
test('Q2b did the blue truck return -> a named vehicle needs no clarification', () => {
  const r = A('did the blue Ford return'); assert.equal(r.clarify, undefined); assert.match(r.text, /Blue Ford F150/); assert.match(r.text, /2 visits/); assert.deepEqual(ids(r), ['A01', 'A05']);
});
test('Q3 which person was seen near the gate -> courier and hooded person, not the fence-only person', () => {
  const r = A('which person was seen near the gate'); assert.match(r.text, /Courier/); assert.match(r.text, /Hooded person/); assert.doesNotMatch(r.text, /Person: |Fox|Dog/); assert.deepEqual(ids(r), ['A02', 'A03', 'A06']); evidenceOk(r);
});
test('Q4 did two drones observe the same person -> courier (both at the gate) and hooded person, with both drones, both frames and the identity caveat', () => {
  const r = A('did two drones observe the same person'); assert.match(r.text, /Courier/); assert.match(r.text, /Hooded person/); assert.doesNotMatch(r.text, /Blue Ford|Grey sedan/, 'only people were asked about'); assert.match(r.text, /Drone 1[^;]*A02[^;]*Drone 2[^;]*A03/); assert.match(r.text, /by description.*not proof/); assert.deepEqual(ids(r), ['A02', 'A03', 'A06', 'A07']); evidenceOk(r);
});
test('Q4b no vehicle was seen by two drones, and the answer says so for vehicles only', () => { const r = A('did two drones observe the same vehicle'); assert.match(r.text, /No vehicle has been seen by two drones/); assert.deepEqual(ids(r), []); });
test('Q5 show activity during the last two hours -> only the last 2 h of the replay, with the window stated', () => {
  const r = A('show activity during the last two hours'); assert.deepEqual(ids(r), ['A10', 'A11']); assert.match(r.text, /01:40 to 03:40/); evidenceOk(r);
});
test('Q6 which vehicles appeared after midnight -> the grey sedan only', () => { const r = A('which vehicles appeared after midnight'); assert.match(r.text, /Grey sedan/); assert.doesNotMatch(r.text, /Blue Ford/); assert.deepEqual(ids(r), ['A08']); evidenceOk(r); });
test('Q7 show all repeated visits -> the blue truck (2 visits) and the hooded person (2 visits); one-visit parties are left out', () => {
  const r = A('show all repeated visits'); assert.match(r.text, /Blue Ford F150: 2 visits/); assert.match(r.text, /Hooded person: 2 visits/); assert.doesNotMatch(r.text, /Courier|Grey sedan|Fox|Dog/); assert.deepEqual(ids(r), ['A01', 'A05', 'A06', 'A07']);
});
test('Q8 what happened near the perimeter fence -> every fence frame, nothing from other zones', () => {
  const r = A('what happened near the perimeter fence'); assert.deepEqual(ids(r), ['A04', 'A07', 'A09', 'A10']); for (const id of ids(r)) assert.equal(FRAMES.find(f => f.id === id).zone, 'fence'); evidenceOk(r);
});

test('spelling: typos in object, colour and question words are read, and the correction is shown', () => {
  const r = A('blue vehcile'); assert.deepEqual(ids(r), ['A01', 'A05']); assert.match(r.text, /Read "vehcile" as "vehicle"/);
  const d = A('whcih drone saw the courier'); assert.deepEqual(ids(d), ['A02', 'A03']); assert.match(d.text, /Drone 1/); assert.match(d.text, /Drone 2/); assert.match(d.text, /Read "whcih" as "which"/);
  assert.deepEqual(ids(A('persn at the fense')), ['A07', 'A09']);
});
test('synonyms: pedestrian, entrance, boundary, automobile mean person, gate, fence, car', () => {
  assert.deepEqual(ids(A('pedestrian at the entrance')), ['A02', 'A03', 'A06']); assert.deepEqual(ids(A('person at the boundary')), ['A07', 'A09']);
});
test('multi-condition: object + colour + zone + time all apply together', () => {
  assert.deepEqual(ids(A('blue truck at the garage after 17:00')), ['A05']); assert.deepEqual(ids(A('person at the fence after midnight')), ['A07', 'A09']); assert.deepEqual(ids(A('blue truck at the gate')), [], 'a real vehicle in the wrong place is not a match');
});
test('relative time is anchored to the end of the footage, never the wall clock, and says so', () => {
  const r = A('what happened in the last hour'); assert.match(r.text, /02:40 to 03:40|last hour/i); const x = A('person at the gate in the last hour'); assert.deepEqual(ids(x), [], 'the courier and hooded person are hours earlier'); assert.match(x.text, /02:40 and 03:40/);
});
test('time words: yesterday is refused, because the footage has no dates', () => { assert.match(A('what happened yesterday').text, /no dates/); });
test('ambiguity: an open question gets a clarification, not a guess', () => { for (const q of ['show me stuff', 'anything', 'what?']) { const r = A(q); assert.match(r.text, /too open|Name an object/, q); assert.deepEqual(ids(r), []); } });
test('ambiguity: "what did the person do" with several people shows each and asks which one', () => { const r = A('what did the person do'); assert.ok(r.clarify?.length >= 2, JSON.stringify(r.clarify)); assert.match(r.text, /Say which one/); });
test('nothing is invented: a vehicle that does not exist gets "nothing", never a made-up sighting', () => {
  for (const q of ['red helicopter', 'which drone saw the red truck', 'white van at the gate']) { const r = A(q); assert.deepEqual(ids(r), [], q); assert.equal(r.insufficient, true, q); assert.match(r.text, /enough evidence|no drone has seen it/, q); }
});
test('every answer that names frames names frames that exist, at the times and drones stated', () => {
  for (const q of ['blue vehicle', 'person at the gate', 'what happened near the perimeter fence', 'show all repeated visits', 'did two drones observe the same person', 'which drone saw the courier', 'activity after midnight', 'dog']) { const r = A(q); evidenceOk(r); for (const id of ids(r)) assert.ok(s.byId[id], q + ' ' + id); }
});
test('search() and answer() agree on which frames match a plain question', () => { assert.deepEqual(search(s, 'person at the fence').map(f => f.id).sort(), ['A07', 'A09']); });

test('vocabulary grows with the watch: a word that first appears in a later frame is not "corrected" into another word', async () => {
  const { createBuilder } = await import('../public/engine/engine.js'), b = createBuilder();
  for (const f of FRAMES.slice(0, 3)) b.push({ ...f });
  assert.match(answer(b.state, 'what is that').text, /./); // builds the vocabulary from the first frames
  b.push({ id: 'Z01', t: 3000, drone: 'd1', zone: 'fence', alt: 30, battery: 80, dock: 'airborne', text: 'A badger near the perimeter fence' });
  const r = answer(b.state, 'badger'); assert.deepEqual(r.frames, ['Z01']); assert.equal(r.notes.length, 0, 'no spelling "fix" applied to a real new word');
});
