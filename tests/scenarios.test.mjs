import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, scenarioFrames, startOf } from '../public/engine/scenarios.js';
import { scenario } from '../public/engine/scenario.js';
import { build, DEFAULTS } from '../public/engine/engine.js';
import { applyOp, emptyRoom } from '../public/engine/room.js';
import { explain } from '../public/engine/explain.js';

const alone = (s, rules) => build(scenarioFrames(s), { ...DEFAULTS, ...rules });
for (const s of SCENARIOS) test(`scenario ${s.control ? '(control) ' : ''}${s.id}: ${s.control ? 'raises nothing' : 'raises the expected alert'}`, () => {
  const st = alone(s);
  if (s.control) return assert.deepEqual(st.alerts.map(a => a.rule), [], s.title);
  for (const e of s.expect) {
    const hit = st.alerts.filter(a => a.rule === e.rule && (!e.zone || a.zone === e.zone));
    assert.ok(hit.length, `${s.title}: no ${e.rule} alert`); assert.equal(hit[0].sev, e.sev);
    if (e.count) assert.equal(hit.length, e.count, 'one incident, not one alert per frame');
    if (e.visits) assert.equal(st.entities.find(x => x.group === 'vehicle').visits, e.visits);
  }
});
test('scenarios: every playable scenario can explain every alert it raises', () => { for (const s of SCENARIOS.filter(x => !x.control)) { const st = alone(s); for (const a of st.alerts) assert.ok(explain(st, a).why.length >= 2, s.id); } });
test('scenarios: played on top of the recorded watch they still raise their alert', () => {
  const all = [...scenario(), ...SCENARIOS.filter(s => !s.control).flatMap(s => scenarioFrames(s))].sort((a, b) => a.t - b.t), st = build(all);
  for (const s of SCENARIOS.filter(x => !x.control)) for (const e of s.expect) assert.ok(st.alerts.some(a => a.rule === e.rule && a.t >= startOf(s) - 1), `${s.id}/${e.rule}`);
});
test('scenarios: controls stay quiet even with the recorded watch before them', () => {
  const all = [...scenario(), ...SCENARIOS.filter(s => s.control).flatMap(s => scenarioFrames(s))].sort((a, b) => a.t - b.t), before = build(scenario()).alerts.length, st = build(all);
  assert.equal(st.alerts.length, before, 'controls added alerts');
});
test('scenarios: playing one twice does not clash on ids', () => { const a = scenarioFrames(SCENARIOS[0], 'a'), b = scenarioFrames(SCENARIOS[0], 'b'); assert.equal(new Set([...a, ...b].map(f => f.id)).size, a.length + b.length); });
test('scenarios: the room reducer accepts scenario frames with their dock status', () => {
  let d = emptyRoom(); for (const f of scenarioFrames(SCENARIOS.find(s => s.id === 'dock'))) d = applyOp(d, { op: 'frame', ...f }, { id: 'u', name: 'A' });
  assert.equal(d.frames[0].dock, 'docked'); assert.equal(d.frames[0].origin, 'scenario_text');
});
test('scenarios: frame ids pass the room reducer', () => { let d = emptyRoom(); for (const s of SCENARIOS) for (const f of scenarioFrames(s, 'z')) if (d.frames.length < 40) d = applyOp(d, { op: 'frame', ...f }, { id: 'u', name: 'A' }); assert.ok(d.frames.length > 0); });
import { answer } from '../public/engine/analyst.js';
test("scenarios: the brief's own example works end to end (blue Ford F150, how many times, truck events)", () => {
  const st = alone(SCENARIOS.find(s => s.id === 'vehicle'));
  assert.match(answer(st, 'how many times did the F150 enter the property').text, /3 visits/);
  assert.match(answer(st, 'show all truck events').text, /Blue Ford F150/);
});
