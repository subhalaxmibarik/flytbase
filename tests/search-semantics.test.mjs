// Search correctness: AND/OR meaning, several objects / zones / drones / colours, negation, time windows, alerts, appended and out-of-order frames.
// Two kinds of check: (1) hand-derived answers on the two-drone fixture, (2) a seeded random watch whose expected result is computed from the
// generator's own metadata (an oracle that never calls the search code), plus indexed search == the reference scan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from './searchfix.mjs';
import { build, createBuilder } from '../public/engine/engine.js';
import { search, searchWith, parseQuery, answer } from '../public/engine/analyst.js';

const s = watch(), ids = (q, st = s) => search(st, q).map(f => f.id).join(',');
const P = (st, q) => parseQuery(q, st.frames[0]?.t, { end: st.frames.at(-1)?.t });

test('OR: several objects mean any of them, with "and", "or" or a comma', () => { for (const q of ['dog or fox', 'dog and fox', 'dog, fox']) assert.equal(ids(q), 'A04,A10', q); });
test('OR: "or" is a connective, not a word to look for ("Ford" contains "or")', () => { assert.equal(ids('person or vehicle'), 'A01,A02,A03,A05,A06,A07,A08,A09'); assert.ok(!P(s, 'dog or fox').words.includes('or')); });
test('several zones are a union: gate or fence', () => { assert.equal(ids('person at the gate or fence'), 'A02,A03,A06,A07,A09'); assert.equal(ids('person at the gate and the fence'), 'A02,A03,A06,A07,A09'); assert.equal(ids('vehicle at the garage or gate'), 'A01,A05,A08'); });
test('one zone still means one zone', () => { assert.equal(ids('person at the gate'), 'A02,A03,A06'); assert.equal(ids('person at the fence'), 'A07,A09'); });
test('several drones are a union; one drone filters', () => { assert.equal(ids('drone 1 or drone 2').split(',').length, 11); assert.equal(ids('drones 1 and 2').split(',').length, 11); assert.equal(ids('person at the gate seen by drone 2'), 'A03'); assert.equal(ids('anything by the second drone'), 'A03,A07,A09'.replace(/^/, ''), 'second drone, all its frames'); });
test('several colours are a union', () => { assert.equal(ids('blue or grey vehicle'), 'A01,A05,A08'); assert.equal(ids('blue vehicle'), 'A01,A05'); assert.equal(ids('grey vehicle'), 'A08'); });
test('"together" / "with a" / "same frame" mean the objects must share a frame (AND); none do here, so nothing', () => { for (const q of ['person with a vehicle', 'person and vehicle in the same frame', 'both a person and a vehicle', 'person and car together']) assert.equal(ids(q), '', q); });
test('AND on a frame that does have both: a person and a car in one description', () => {
  const t = build([{ id: 'T1', t: 700, drone: 'd1', zone: 'gate', alt: 30, battery: 80, dock: 'airborne', text: 'Courier in a brown jacket beside a grey sedan at main gate' }, { id: 'T2', t: 710, drone: 'd1', zone: 'gate', alt: 30, battery: 80, dock: 'airborne', text: 'Courier in a brown jacket at main gate' }, { id: 'T3', t: 720, drone: 'd1', zone: 'gate', alt: 30, battery: 80, dock: 'airborne', text: 'Grey sedan at main gate' }]);
  assert.equal(ids('person with a car', t), 'T1'); assert.equal(ids('person or car', t), 'T1,T2,T3'); assert.equal(ids('person and car in the same frame', t), 'T1');
});
test('negation: an object, a place or a colour can be left out', () => {
  assert.equal(ids('not a person at the gate'), 'A08'); assert.equal(ids('anything except the dog').includes('A04'), false); assert.equal(ids('vehicles not blue'), 'A08'); assert.equal(ids('person not at the fence'), 'A02,A03,A06'); assert.equal(ids('person excluding the gate'), 'A07,A09');
});
test('negation that cannot be applied is said so, never silently ignored or silently empty', () => {
  const r = answer(s, 'person not wearing a hoodie'); assert.match(r.text, /cannot leave out "wearing"|cannot leave out/i); assert.deepEqual(r.frames, []);
});
test('time windows combine with everything else', () => { assert.equal(ids('person at the fence between 00:00 and 00:20'), 'A07'); assert.equal(ids('person after midnight'), 'A07,A09'); assert.equal(ids('person before midnight'), 'A02,A03,A06'); assert.equal(ids('anything between 11 PM and 1 AM').split(',').join(), 'A06,A07,A08,A09'); });
test('alerts: "suspicious" and rule names are the alerted frames, and compose with zone, object and drone', () => { assert.equal(ids('alerts at the fence'), 'A07,A09'); assert.equal(ids('alerts at gate or fence'), 'A03,A06,A07,A09'); assert.equal(ids('suspicious person by drone 2'), 'A03,A07,A09', 'the courier (loitering alert) and both fence frames'); });
test('repeated visits and cross-drone observation are answered per entity, with zones honoured', () => {
  assert.match(answer(s, 'show all repeated visits').text, /Blue Ford F150: 2 visits.*Hooded person: 2 visits/); assert.match(answer(s, 'did two drones observe the same person').text, /Hooded person.*Courier|Courier.*Hooded/);
  assert.match(answer(s, 'repeated visits at the fence or gate').text, /gate or perimeter fence|perimeter fence or main gate|main gate or perimeter fence/);
});
test('an unrecognised word must still be present in the text: no silent widening', () => { assert.equal(ids('brown person at the gate'), 'A02,A03'); assert.equal(ids('purple person at the gate'), '', 'a colour the footage lacks gives nothing, not everything'); assert.equal(ids('person at the gate wearing brown'), '', '"wearing" is not in the text, so it is required and fails; it is not silently dropped'); });
test('whole-word matching: a word matches the start of a word, never the inside of one', () => { assert.equal(ids('person at the gate or'), 'A02,A03,A06'); assert.equal(search(s, { objects: [], zones: [], zone: null, drones: [], colors: [], not: { objects: [], zones: [], colors: [] }, words: ['ord'], rules: [], from: null, to: null }).length, 0, '"ord" is inside "Ford"'); assert.equal(search(s, { objects: [], zones: [], zone: null, drones: [], colors: [], not: { objects: [], zones: [], colors: [] }, words: ['for'], rules: [], from: null, to: null }).length, 2, '"for" starts "Ford"'); });

// ---- an oracle that never touches the search code ----
const rng = (seed => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)(12345), pick = a => a[Math.floor(rng() * a.length)];
const ZP = { gate: 'main gate', garage: 'garage', fence: 'perimeter fence', dock: 'docking pad' };
const KINDS = [
  { k: 'person', g: 'person', text: (c, z) => `Person in ${c} jacket at the ${ZP[z]}`, hasColor: true }, { k: 'car', g: 'vehicle', text: (c, z) => `${cap(c)} sedan parked at the ${ZP[z]}`, hasColor: true },
  { k: 'truck', g: 'vehicle', text: (c, z) => `${cap(c)} Ford F150 at the ${ZP[z]}`, hasColor: true }, { k: 'dog', g: 'animal', text: (c, z) => `Dog near the ${ZP[z]}`, hasColor: false },
];
const COLORS = ['red', 'blue', 'grey', 'white', 'green'], cap = w => w[0].toUpperCase() + w.slice(1);
const gen = n => Array.from({ length: n }, (_, i) => { const kind = pick(KINDS), zone = pick(Object.keys(ZP)), color = pick(COLORS), second = rng() < .12 ? pick(KINDS.filter(k => k !== kind && k.k !== 'dog' && kind.k !== 'dog')) : null;
  return { id: 'R' + String(i).padStart(4, '0'), t: 360 + Math.floor(rng() * 1000), drone: pick(['d1', 'd2', 'd3']), zone, alt: 30, battery: 80, dock: 'airborne', text: kind.text(color, zone) + (second ? ` and ${second.text(pick(COLORS), zone).replace(/ (at|near) the .*/, '')}` : ''), meta: { kinds: [kind.k, second?.k].filter(Boolean), colors: [color], zone } }; });
const words = f => f.text.toLowerCase();
function oracle(frames, q) {
  return frames.filter(f => {
    const ks = new Set(f.meta.kinds), has = o => o === 'vehicle' ? ks.has('car') || ks.has('truck') : ks.has(o);
    if (q.objects?.length && !(q.together ? q.objects.every(has) : q.objects.some(has))) return false;
    if (q.zones?.length && !q.zones.includes(f.zone)) return false; if (q.drones?.length && !q.drones.includes(f.drone)) return false;
    if (q.from != null && f.t < q.from) return false; if (q.to != null && f.t > q.to) return false;
    if (q.colors?.length && !q.colors.some(c => new RegExp(`\\b${c}\\b`).test(words(f)))) return false;
    if (q.notObjects?.some(has)) return false; if (q.notZones?.includes(f.zone)) return false; if (q.notColors?.some(c => new RegExp(`\\b${c}\\b`).test(words(f)))) return false;
    return true;
  }).map(f => f.id);
}
const hm = t => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
const OBJW = { person: 'person', car: 'car', truck: 'truck', dog: 'dog', vehicle: 'vehicle' };
function randomQuery() {
  const q = {}, parts = []; const nObj = pick([0, 1, 1, 2, 3]); q.objects = [...new Set(Array.from({ length: nObj }, () => pick(['person', 'car', 'truck', 'dog', 'vehicle'])))];
  q.together = q.objects.length === 2 && !(q.objects.includes('vehicle') && (q.objects.includes('car') || q.objects.includes('truck'))) && rng() < .4;
  if (q.objects.length) parts.push(q.objects.map(o => OBJW[o]).join(q.together ? ' together with a ' : pick([' or ', ' and ', ', '])).replace(/^/, q.together ? 'both a ' : ''));
  if (q.together) parts[0] = `${q.objects[0]} with a ${q.objects[1]}`;
  q.zones = [...new Set(Array.from({ length: pick([0, 0, 1, 1, 2]) }, () => pick(Object.keys(ZP))))]; if (q.zones.length) parts.push('at the ' + q.zones.map(z => ({ gate: 'gate', garage: 'garage', fence: 'fence', dock: 'dock' })[z]).join(pick([' or ', ' and '])));
  q.drones = [...new Set(Array.from({ length: pick([0, 0, 1, 2]) }, () => pick(['d1', 'd2', 'd3'])))]; if (q.drones.length) parts.push('by ' + q.drones.map(d => 'drone ' + d[1]).join(' or '));
  q.colors = [...new Set(Array.from({ length: pick([0, 0, 0, 1, 2]) }, () => pick(COLORS)))]; if (q.colors.length) parts.unshift(q.colors.join(' or '));
  if (rng() < .3) { const a = 360 + Math.floor(rng() * 800), b = a + 30 + Math.floor(rng() * 200); q.from = a; q.to = b; parts.push(`between ${hm(a)} and ${hm(b)}`); }
  q.notObjects = [], q.notZones = [], q.notColors = [];
  if (rng() < .25) { const z = pick(Object.keys(ZP).filter(z => !q.zones.includes(z))); q.notZones = [z]; parts.push('not at the ' + z); }
  if (rng() < .15) { const o = pick(['dog', 'person']); if (!q.objects.includes(o)) { q.notObjects = [o]; parts.push('except the ' + o); } }
  return { q, text: parts.join(' ') };
}
const frames = gen(500).sort((a, b) => a.t - b.t); frames[0].t = 360; // in time order, as a watch arrives; the first frame is the start of the footage
const strip = fs => fs.map(({ meta, ...f }) => f);
test('oracle: 300 random multi-condition questions return exactly what the generator\'s metadata says (full build)', () => {
  const st = build(strip(frames)); let nonEmpty = 0;
  for (let i = 0; i < 300; i++) { const { q, text } = randomQuery(); if (!text.trim()) continue; const want = oracle(frames, q), got = search(st, text).map(f => f.id);
    assert.deepEqual(got.slice().sort(), want.slice().sort(), `"${text}" expected ${JSON.stringify(want.map(id => frames.find(f => f.id === id)).map(f => [f.id, f.t, f.drone, f.zone, f.text]))}`); const p = parseQuery(text, st.frames[0].t, { end: st.frames.at(-1).t }); assert.deepEqual(searchWith(st, p, st.frames).map(f => f.id).sort(), got.slice().sort(), `scan vs index "${text}"`); if (want.length) nonEmpty++; }
  assert.ok(nonEmpty > 100, `only ${nonEmpty} of the questions had answers, so the check would be weak`);
});
test('oracle: the same answers when the frames arrive one at a time (appended), checked at three points along the way', () => {
  const b = createBuilder(), seen = []; let checks = 0;
  frames.forEach((f, i) => { const { meta, ...fr } = f; b.push(fr); seen.push(f);
    if ([99, 299, 499].includes(i)) for (let k = 0; k < 60; k++) { const { q, text } = randomQuery(); if (!text.trim()) continue; assert.deepEqual(search(b.state, text).map(x => x.id).sort(), oracle(seen, q).sort(), `after ${i + 1} frames: "${text}"`); checks++; } });
  assert.ok(checks > 100);
});
test('oracle: out-of-order arrival gives the same set of frames (time slices are not used unless frames are in order)', () => {
  const shuffled = frames.map((f, i) => ({ f, k: i === 0 ? 1e6 : i + (rng() - .5) * 60 })).sort((a, b) => a.k - b.k).map(x => x.f), st = build(strip(shuffled)); // the earliest frame arrives LAST: the start of the footage must still be its time assert.equal(st.index.sorted, false, 'the watch really is out of order');
  for (let i = 0; i < 150; i++) { const { q, text } = randomQuery(); if (!text.trim()) continue; assert.deepEqual(search(st, text).map(f => f.id).sort(), oracle(frames, q).sort(), `"${text}"`); }
});
test('a new frame is searchable at once, a word first seen in it is not "corrected" away, and an old answer does not go stale', () => {
  const b = createBuilder(); for (const f of watch().frames) b.push({ id: f.id, t: f.t, drone: f.drone, zone: f.zone, alt: 30, battery: 80, dock: 'airborne', text: f.text });
  assert.equal(ids('peacock at the gate', b.state), ''); const before = ids('person at the gate', b.state);
  b.push({ id: 'Z1', t: 4000, drone: 'd2', zone: 'gate', alt: 30, battery: 80, dock: 'airborne', text: 'Peacock walking at the main gate' }); b.push({ id: 'Z2', t: 4005, drone: 'd1', zone: 'gate', alt: 30, battery: 80, dock: 'airborne', text: 'Person in a green coat at the main gate' });
  assert.equal(ids('peacock at the gate', b.state), 'Z1'); assert.equal(ids('person at the gate', b.state), before + ',Z2'); assert.equal(ids('green person', b.state), 'Z2');
});
test('the index and the scan agree on every combination of object, zone, drone and colour for every fixture frame', () => {
  const objs = ['person', 'vehicle', 'car', 'truck', 'dog', 'fox'], zones = ['gate', 'fence', 'garage', 'dock'], drones = ['d1', 'd2'], cols = ['blue', 'grey', 'brown'];
  for (const o of [null, ...objs]) for (const z of [null, ...zones]) for (const d of [null, ...drones]) for (const c of [null, ...cols]) { const p = { ...P(s, 'x'), words: [], objects: o ? [o] : [], zones: z ? [z] : [], zone: z, drones: d ? [d] : [], drone: d, colors: c ? [c] : [], color: c }; assert.deepEqual(search(s, p).map(f => f.id), searchWith(s, p, s.frames).map(f => f.id), JSON.stringify([o, z, d, c])); }
});
