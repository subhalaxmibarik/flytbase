// The six-agent trace is built on demand. It must be exactly what the eager version stored at push time, for every frame, in every case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenario } from './fixture.mjs';
import { watch, FRAMES } from './searchfix.mjs';
import { createBuilder } from '../public/engine/engine.js';
import { DEFAULTS } from '../public/engine/engine.js';
const both = frames => { const a = createBuilder(DEFAULTS, new Set(), { eagerTrace: true }), b = createBuilder(DEFAULTS, new Set()); for (const f of frames) { a.push({ ...f }); b.push({ ...f }); } return [a.state, b.state]; };
const same = (a, b) => { assert.equal(a.frames.length, b.frames.length); for (let i = 0; i < a.frames.length; i++) assert.equal(JSON.stringify(b.frames[i].trace), JSON.stringify(a.frames[i].trace), `frame ${a.frames[i].id}`); };
test('lazy trace equals eager trace on the recorded watch, frame by frame', () => { const [a, b] = both(scenario()); same(a, b); assert.ok(a.frames.length > 20); });
test('lazy trace equals eager trace on the two-drone fixture (visits, labels, last drone and alert confidence all change later)', () => { const [a, b] = both(FRAMES); same(a, b); });
test('lazy trace equals eager trace on 3,000 synthetic frames, including entities whose labels and visit counts keep changing', () => {
  const base = scenario(), out = []; for (let i = 0; out.length < 3000; i++) for (const f of base) { if (out.length >= 3000) break; out.push({ ...f, id: `${f.id}_${i}`, t: f.t + i * 1440, drone: `d${1 + (i + out.length) % 3}` }); }
  const [a, b] = both(out); same(a, b);
});
test('the trace is read when asked: it is not an own enumerable property, it is JSON-safe, and it is the same on every read', () => {
  const [, b] = both(scenario()), f = b.frames.at(-1); assert.ok(!Object.keys(f).includes('trace')); assert.ok('trace' in f); assert.deepEqual(JSON.parse(JSON.stringify(f.trace)), f.trace); assert.equal(JSON.stringify(f.trace), JSON.stringify(f.trace));
  for (const k of ['detector', 'identifier', 'movement', 'verifier', 'master', 'output']) assert.ok(f.trace[k]);
});
test('the trace of an early frame keeps what was true then, not what became true later', () => {
  const [, b] = both(FRAMES), first = b.byId.A01.trace; assert.equal(first.movement.tracks[0].visits, 1); assert.equal(b.byId.A05.trace.movement.tracks[0].visits, 2); assert.equal(b.entities.find(e => e.id === 'blue-ford-f150').visits, 2);
});
