// Phase G search audit: regressions for what a probe of answer() found, plus label changes, unknown terms, empty results, and "the sentence matches the frames".
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from './searchfix.mjs';
import { build, createBuilder } from '../public/engine/engine.js';
import { search, answer, searchWith, parseQuery } from '../public/engine/analyst.js';

const s = watch(), ids = (q, st = s) => search(st, q).map(f => f.id).join(',');
const fr = (id, t, text, drone = 'd1', zone = 'gate') => ({ id, t, drone, zone, alt: 30, battery: 80, dock: 'airborne', text });

test('a drone can be left out: "not drone 2" removes it, and does not leave "not" as a word to look for', () => {
  assert.equal(ids('person at the gate or fence not drone 2'), 'A02,A06');
  assert.equal(ids('person except drone 1'), 'A03,A07,A09');
  assert.equal(ids('person excluding drone 1'), 'A03,A07,A09');
  const a = answer(s, 'person at the gate or fence not drone 2');
  assert.ok(!/Nothing in the index/.test(a.text), a.text); assert.deepEqual(a.frames.sort(), ['A02', 'A06']);
});
test('leaving out a drone that holds the rest of the answer, and contradictory drone lists, give nothing, not everything', () => {
  assert.equal(ids('drone 1 or drone 2 not drone 2'), 'A01,A02,A04,A05,A06,A08,A10,A11'); // drone 2 is the one left out
  assert.equal(ids('drone 2 not drone 2'), '');
});
test('"everything except people" and "not person" are negation-only questions: all that is not a person, not an empty result', () => {
  for (const q of ['everything except people', 'anything except people', 'not person']) assert.equal(ids(q), 'A01,A04,A05,A08,A10,A11', q);
});
test('a negation word with nothing usable after it is refused out loud and selects nothing (it never silently widens)', () => {
  for (const q of ['person at the gate not hooded', 'person not']) { assert.equal(ids(q), '', q); const a = answer(s, q); assert.match(a.text, /cannot leave out/, q); assert.deepEqual(a.frames, [], q); }
});
test('the sentence describes exactly the frames returned: a filtered-out drone, place or time is never mentioned', () => {
  // the courier was seen by drone 1 at 12:30 and drone 2 at 12:33; asking for drone 1 must not report 12:33
  const a = answer(s, 'person at the gate from drone 1');
  assert.deepEqual(a.frames.sort(), ['A02', 'A06']); assert.ok(!/12:33/.test(a.text), a.text); assert.match(a.text, /12:30/); assert.match(a.text, /23:58/);
  const b = answer(s, 'person not at the fence'); assert.ok(!/perimeter fence/.test(b.text), b.text); assert.ok(!/00:10/.test(b.text), b.text);
  // every clock time in the sentence belongs to a returned frame
  const clk = t => String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  for (const q of ['person at the gate or fence not drone 2', 'person at the fence', 'hooded person between 23:00 and 23:59', 'person after midnight']) {
    const r = answer(s, q), shown = new Set(r.frames.map(id => clk(s.frames.find(f => f.id === id).t)));
    for (const m of r.text.matchAll(/\b(\d\d:\d\d)\b/g)) assert.ok(shown.has(m[1]), `${q}: "${m[1]}" is in the sentence but in no returned frame: ${r.text}`);
  }
});
test('the no-match explanation says what was searched (same-frame AND, OR, drone filters, negations), not the question reshuffled', () => {
  assert.match(answer(s, 'person at the gate with a vehicle').text, /(?:person and vehicle|vehicle and person) in the same frame at the main gate/);
  assert.match(answer(s, 'person or vehicle at the fence from drone 2 after 03:00').text, /or.*from drone 2/);
  assert.match(answer(s, 'person not drone 1 at the dock').text, /not drone 1/);
});
test('unknown terms and empty results: nothing is invented, nothing is widened, the frame count is truthful', () => {
  for (const q of ['zebra', 'hovercraft at the gate', 'banana']) { assert.equal(ids(q), '', q); const a = answer(s, q); assert.match(a.text, /^Nothing in the index matches/); assert.deepEqual(a.frames, []); assert.match(a.text, /holds 11 frames/); }
  assert.equal(ids('person at the pad'), ''); // a real place with no person in it
  assert.equal(ids('person after 23:00 before 23:30'), ''); // a real window with nothing in it
});
test('a question that could not be applied selects nothing in search(), so the UI filter cannot fall back to a wider one', () => {
  for (const q of ['person not', 'person at the gate not hooded', 'person on 3 March', 'person at 25:99']) assert.deepEqual(search(s, q), [], q);
});
test('an entity label that changes later: search follows the label that is there now, and appended == built in one go', () => {
  const F = [fr('L1', 1300, 'Blue car at main gate'), fr('L2', 1305, 'Blue Ford F150, plate MH12AB3456, at main gate'), fr('L3', 1500, 'Dog near perimeter fence', 'd2', 'fence')];
  const b = createBuilder(); b.push({ ...F[0] });
  assert.deepEqual(search(b.state, 'MH12AB3456').map(f => f.id), []); // the plate is not known yet
  assert.deepEqual(search(b.state, 'blue vehicle').map(f => f.id), ['L1']);
  b.push({ ...F[1] }); b.push({ ...F[2] }); const full = build(F.map(f => ({ ...f })));
  for (const q of ['MH12AB3456', 'blue vehicle', 'Ford', 'plate MH12AB3456 at the gate', 'dog', 'person or vehicle', 'not dog', 'zebra'])
    assert.deepEqual(search(b.state, q).map(f => f.id), search(full, q).map(f => f.id), q);
  assert.deepEqual(search(b.state, 'MH12AB3456').map(f => f.id), ['L2']); // found by its plate once it is read
  assert.match(answer(b.state, 'MH12AB3456').text, /MH12AB3456/);
  assert.deepEqual(search(b.state, 'plate MH12AB3456 at the fence').map(f => f.id), []);
});
test('indexed search equals the full scan for the new negated-drone form too', () => {
  for (const q of ['person not drone 2', 'vehicle except drone 1', 'everything except people', 'fence not drone 1', 'person at the gate or fence not drone 2']) {
    const p = parseQuery(q, s.frames[0].t, { end: s.frames.at(-1).t }); assert.deepEqual(search(s, q).map(f => f.id), searchWith(s, p, s.frames).map(f => f.id), q);
  }
});
