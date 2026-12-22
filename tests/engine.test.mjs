import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { scenario } from './fixture.mjs';
import { scenario as footage } from '../public/engine/scenario.js';
import { build, DEFAULTS, clock } from '../public/engine/engine.js';
import { extract } from '../public/engine/extract.js';
import { search, answer, summarize } from '../public/engine/analyst.js';

const full = (r = {}, tr) => build(scenario(), { ...DEFAULTS, ...r }, tr);
const one = (t, zone, text, x = {}) => ({ id: 'T' + t, t, zone, alt: 30, battery: 80, dock: 'airborne', text, ...x });

test('truck logged correctly', () => assert.ok(full().logs.some(l => l.text === 'Blue Ford F150 spotted at garage, 12:00')));
test('F150 counted as two visits, not three sightings', () => { const e = full().entities.find(e => e.id === 'blue-ford-f150'); assert.equal(e.visits, 2); assert.equal(e.sightings.length, 3); });
test('alert raised at midnight', () => assert.ok(full().alerts.some(a => a.rule === 'loiter' && a.text === 'Hooded person loitering at main gate, 00:01')));
test('exact brief wording for a bare person', () => { const s = build([one(1438, 'gate', 'Person standing at main gate'), one(1441, 'gate', 'Person standing at main gate')]); assert.ok(s.alerts.some(a => a.text === 'Person loitering at main gate, 00:01')); });
test('daytime person raises nothing', () => assert.equal(build([one(840, 'gate', 'Person walking past main gate')]).alerts.length, 0));
test('animals never alert, even crossing the fence at night', () => assert.equal(build([one(1620, 'fence', 'Fox crossing under fence')]).alerts.length, 0));
test('fire truck is a vehicle, not a fire', () => { const e = extract('Fire truck entering main gate'); assert.equal(e.length, 1); assert.equal(e[0].group, 'vehicle'); });
test('negation is respected', () => assert.equal(extract('No person or vehicle in view, no activity').filter(e => e.group === 'person').length, 0));
test('fence climb is critical', () => assert.equal(full().alerts.find(a => a.rule === 'breach').sev, 'critical'));
test('smoke then flames merge into one fire alert', () => assert.equal(full().alerts.filter(a => a.rule === 'fire').length, 1));
test('low battery alert respects the threshold', () => { assert.equal(full().alerts.filter(a => a.rule === 'battery').length, 1); assert.equal(full({ batteryMin: 15 }).alerts.filter(a => a.rule === 'battery').length, 0); });
test('context: person and repeat car are linked', () => assert.ok(full().alerts.some(a => a.rule === 'link' && a.entities.includes('grey-sedan'))));
test('lower repeat threshold flags the F150, trusting it clears it', () => { assert.ok(full({ repeatMin: 2 }).alerts.some(a => a.rule === 'repeat' && a.entities[0] === 'blue-ford-f150')); assert.ok(!full({ repeatMin: 2 }, new Set(['blue-ford-f150'])).alerts.some(a => a.entities[0] === 'blue-ford-f150')); });
test('rule switches remove their alerts', () => assert.ok(!full({ loiter: false }).alerts.some(a => a.rule === 'loiter')));
test('"blue truck" is re-identified as the Blue Ford F150', () => { const s = build([one(720, 'garage', 'Blue Ford F150 entering garage'), one(900, 'gate', 'Blue truck at main gate')]); assert.equal(s.entities.length, 1); });
test('index: show all truck events', () => { const r = search(full(), 'show all truck events'); assert.deepEqual(r.map(f => f.id), ['F03', 'F04', 'F11', 'F35']); });
test('index: by time window', () => assert.ok(search(full(), 'between 23:50 and 00:10').every(f => f.t >= 1430 && f.t <= 1450)));
test('index: zone plus alert', () => assert.ok(search(full(), 'alerts at garage').every(f => f.zone === 'garage' && f.alerts.length)));
test('Q&A: objects in the video', () => { const a = answer(full(), 'What objects were in the video?'); assert.match(a.text, /Blue Ford F150/); assert.match(a.text, /Hooded person/); });
test('Q&A: midnight alerts cite real frames', () => { const s = full(), a = answer(s, 'Any midnight alerts?'); assert.match(a.text, /loitering/); assert.ok(a.frames.every(id => s.byId[id])); });
test('Q&A: how many times did the F150 enter', () => assert.match(answer(full(), 'How many times did the blue F150 enter?').text, /2 visits/));
test('Q&A: admits when nothing matches', () => assert.match(answer(full(), 'any purple helicopters?').text, /Nothing/));
test('Q&A: lists come back grouped and in order', () => { const r = answer(full(), 'What objects were in the video?'); assert.deepEqual(r.groups.map(g => g.title).slice(0, 2), ['People', 'Vehicles']); const t = answer(full(), 'Any midnight alerts?').groups[0].items.map(x => { const [h, m] = x.slice(0, 5).split(':').map(Number); return (h < 12 ? h + 24 : h) * 60 + m; }); assert.deepEqual(t, [...t].sort((a, b) => a - b)); });
test('summary is one sentence', () => assert.equal((summarize(full()).match(/\./g) || []).length, 1));
test('summary never crashes at any point of the watch', () => { const all = scenario(); for (let i = 0; i <= all.length; i++) assert.ok(summarize(build(all.slice(0, i)))); });
test('clock wraps past midnight', () => assert.equal(clock(1441), '00:01'));

test('agents: every frame carries six reports', () => full().frames.forEach(f => assert.deepEqual(Object.keys(f.reports), ['detector', 'identifier', 'tracker', 'verifier', 'master', 'output'])));
test('agents: identifier recognises a return, movement counts it', () => { const f = full().byId.F11; assert.match(f.reports.identifier.say, /seen before/); assert.match(f.reports.tracker.say, /visit 2/); });
test('agents: movement reports the path between zones', () => assert.match(full().byId.F23.reports.tracker.say, /from main gate to perimeter fence/));
test('agents: verifier throws out the fox, master does not raise', () => { const r = full().byId.F32.reports; assert.match(r.verifier.say, /Cleared: Fox is an animal/); assert.equal(r.master.decision, 'log'); });
test('agents: master merges a second sighting instead of raising again', () => { const s = build([one(0, 'gate', 'Hooded person at gate'), one(1, 'gate', 'Hooded person at gate')]); assert.equal(s.frames[0].reports.master.decision, 'raise'); assert.equal(s.frames[1].reports.master.decision, 'update'); });
test('agents: output speaks only on a new alert', () => { const s = full(); assert.match(s.byId.F24.reports.output.speak, /^critical alert\. Hooded person climbing perimeter fence\./); assert.equal(s.byId.F13.reports.output.speak, ''); });
test('sound: glass breaking raises an alert', () => assert.equal(build([one(840, 'garage', 'Glass breaking at garage')]).alerts[0].rule, 'sound'));

test('footage: every frame has its picture on disk', () => footage().forEach(f => assert.ok(existsSync(new URL(`../public/media/${f.media}.webp`, import.meta.url)), f.media)));
test('footage: loitering at the gate at 00:01, as the brief asks', () => assert.ok(build(footage()).alerts.some(a => a.text === 'Person loitering at main gate, 00:01')));
test('footage: same hatchback counted twice', () => assert.equal(build(footage()).entities.find(e => e.id === 'white-hatchback').visits, 2));
test('footage: parked cars never raise repeat visits', () => assert.ok(!build(footage()).alerts.some(a => a.entities.includes('parked-cars'))));
test('footage: a group after hours is critical', () => assert.equal(build(footage()).alerts.find(a => a.rule === 'group').sev, 'critical'));
test('identifier: one person walking gate to fence stays one person', () => assert.equal(build([one(1438, 'gate', 'Person at main gate'), one(1446, 'fence', 'Person near perimeter fence')]).entities.length, 1));

import { commonPoints, coverage } from '../public/engine/common.js';
import { patrol } from '../public/engine/scenario.js';
test('drones: two different white cars are not joined', async () => { const { commonPoints } = await import('../public/engine/common.js'); const st = build(footage()); assert.ok(st.entities.some(e => e.label === 'White SUV') && st.entities.some(e => e.label === 'White sports car')); assert.ok(commonPoints(st).every(c => c.group === 'person')); });
test('drones: the person at the gate is followed by the second drone to the fence', () => { const s = build(footage()); assert.match(s.byId.G05.reports.identifier.say, /by another drone/); assert.match(s.byId.G05.reports.tracker.say, /from main gate to perimeter fence/); });
test('drones: nobody can be in two places in the same minute', () => { const s = build([{ ...one(1500, 'gate', 'Person at main gate'), id: 'A', drone: 'd1' }, { ...one(1500.5, 'fence', 'Person near fence'), id: 'B', drone: 'd2' }]); assert.equal(s.entities.length, 2); assert.equal(commonPoints(s).length, 0); });
test('drones: two drones agreeing raises confidence', () => { const g = build(footage()).alerts.find(a => a.rule === 'group'); assert.deepEqual([...g.drones].sort(), ['d1', 'd2']); assert.ok(g.reasons.includes('seen by 2 drones')); });
test('drones: an added drone flies its route and is indexed', () => { const p = patrol({ id: 'dx', route: ['gate', 'garage'], t: 1500, seed: 1 }); assert.deepEqual(p.map(f => f.zone), ['gate', 'garage', 'gate', 'garage']); p.forEach(f => assert.ok(existsSync(new URL(`../public/media/${f.media}.webp`, import.meta.url)))); });
test('drones: coverage says who watches each place', () => assert.deepEqual(coverage(build(footage()), ['fence'])[0].drones.sort(), ['d1', 'd2']));

import { context } from '../public/engine/analyst.js';
test('AI context carries common points and recommended actions', () => { const c = context(build(footage())); assert.match(c, /SEEN BY MORE THAN ONE DRONE\n.*drone 1 at/); assert.match(c, /do: Dispatch guard/); });


const ids = (...texts) => build(texts.map((x, i) => one(700 + i * 20, 'gate', x, { id: 'P' + i })));
test('plates: one car in two places over time is one car', () => { const s = ids('White sedan, plate TN09BX4421', 'White sedan, plate tn 09 bx 4421'); assert.equal(s.entities.length, 1); assert.equal(s.entities[0].visits, 2); });
test('plates: two white sedans with different plates are two cars', () => { const s = ids('White sedan, plate TN09BX4421', 'White sedan, plate KA05MH7788'); assert.deepEqual(s.entities.map(e => e.label), ['White sedan TN09BX4421', 'White sedan KA05MH7788']); assert.ok(!s.alerts.some(a => a.rule === 'repeat')); });
test('plates: O and 0, B and 8 read as the same plate', () => assert.equal(ids('Red car, plate TN09BX4421', 'Red car, plate TNO98X4421').entities.length, 1));
test('plates: copied plate raises an alert once', () => { const s = ids('White sedan, plate TN09BX4421', 'Black SUV, plate TN09BX4421', 'Black SUV, plate TN09BX4421'); assert.equal(s.entities.length, 2); assert.equal(s.alerts.filter(a => a.rule === 'plate').length, 1); });
test('plates: unread plate near two lookalikes is not guessed', () => assert.equal(ids('White sedan, plate TN09BX4421', 'White sedan, plate KA05MH7788', 'White sedan at main gate').entities.length, 3));
test('plates: a trusted plate does not cover a lookalike hours later', () => { const s = build([one(700, 'gate', 'White sedan, plate TN09BX4421'), one(1000, 'gate', 'White sedan')]); assert.equal(s.entities.length, 2); });
test('plates: "plate not readable" is not a plate', () => assert.equal(extract('White sedan, plate not readable')[0].plate, undefined));
test('plates: each goes to its own car', () => assert.deepEqual(extract('Red sedan plate KA05MH7788 and blue van plate TN09BX4421').map(e => e.plate), ['KA05MH7788', 'TN09BX4421']));
test('people: same clothes hours later is the same person', () => assert.equal(ids('Tall man in red shirt and blue jeans', 'Person in red shirt and blue jeans').entities.length, 1));
test('people: different trousers or height is a different person', () => { assert.equal(ids('Person in red shirt and blue jeans', 'Person in red shirt and black trousers').entities.length, 2); assert.equal(ids('Tall person in red shirt', 'Short person in red shirt').entities.length, 2); assert.equal(ids('Person in red shirt, 185 cm', 'Person in red shirt, 160 cm').entities.length, 2); });
test('people: two in one frame keep their own description', () => { const e = extract('Tall man in red shirt and short woman in blue jacket'); assert.equal(e[0].traits.height, 'tall'); assert.equal(e[0].traits.top, 'red'); assert.equal(e[1].traits.height, 'short'); assert.equal(e[1].traits.top, 'blue'); });
test('people: short sleeves are not a short person', () => assert.equal(extract('Person with short hair and blue shirt')[0].traits.height, undefined));

test('negation covers an or-list: "no person or vehicle" finds neither', () => {
  assert.equal(extract('No person or vehicle in view, no activity').length, 0);
  assert.equal(extract('No person nor car at the gate').length, 0);
  assert.equal(extract('No damage, person and vehicle at gate').length, 2, 'a comma ends the negation');
  assert.equal(extract('Person and vehicle at gate').length, 2);
});
