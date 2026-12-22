// Phase G.1: who can change an alert's lifecycle (ack / resolved / false positive / reopen), and that no model output can.
// Server side: the real room function. Page side: the model-opinion path only stores an opinion, it has no route to a status change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import room from '../netlify/functions/room.mjs';
import { sign } from '../netlify/auth.mjs';
import { build } from '../public/engine/engine.js';
import { reconcile, assessAlert } from '../public/engine/assess.js';
import { groundAnswer, explainProblems } from '../public/engine/grounding.js';
const call = (body, token) => room(new Request('http://x/api/room', { method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body: JSON.stringify(body) }));
async function setup() {
  const c = await (await call({ action: 'create', name: 'Owner' })).json(), j = async (inv, name) => (await (await call({ action: 'join', id: c.id, invite: inv, name })).json());
  return { c, e: await j(c.invites.editor, 'Ed'), v: await j(c.invites.viewer, 'Vi') };
}
const ops = (id, s, token, extra = {}) => call({ id, ops: [{ op: 'status', id: 'INC-1', s, oid: 'o' + Math.random().toString(36).slice(2, 8), ...extra }] }, token).then(r => r.json().then(j => ({ status: r.status, ...j })));
const status = async (id, token) => (await (await room(new Request(`http://x/api/room?id=${id}`, { headers: { authorization: 'Bearer ' + token } }))).json()).doc?.status || {};

const raw = (id, op, token, name) => call({ id, ...(name ? { name } : {}), ops: [{ ...op, oid: 'o' + Math.random().toString(36).slice(2, 8) }] }, token).then(async r => ({ http: r.status, ...(await r.json()) }));
const snap = async (id, token) => { const d = (await (await room(new Request(`http://x/api/room?id=${id}`, { headers: { authorization: 'Bearer ' + token } }))).json()).doc; return JSON.stringify({ v: d.v, status: d.status, owner: d.owner, notes: d.notes }); };
const LIFECYCLE = [['ack', { op: 'status', id: 'INC-1', s: 'ack' }], ['resolve', { op: 'status', id: 'INC-1', s: 'res' }], ['false positive', { op: 'status', id: 'INC-1', s: 'fp', reason: 'known courier' }], ['reopen', { op: 'status', id: 'INC-1', s: '' }],
  ['take', { op: 'take', id: 'INC-1', on: true }], ['drop', { op: 'take', id: 'INC-1', on: false }], ['note', { op: 'note', id: 'INC-1', text: 'hello' }]];

test('lifecycle: the viewer OF THE SAME ROOM is refused every lifecycle operation, and the stored state is identical afterwards', async () => {
  const { c, e, v } = await setup(); // ONE room: the viewer token below was issued for c.id
  await raw(c.id, { op: 'status', id: 'INC-1', s: 'ack' }, e.token, 'Ed'); // the editor puts the alert in a known state first, so "unchanged" means something
  const before = await snap(c.id, c.token); assert.match(before, /"INC-1":\{"s":"ack"/);
  assert.equal((await (await call({ action: 'join', id: c.id, invite: c.invites.viewer, name: 'again' })).json()).role, 'viewer'); assert.equal(v.role, 'viewer'); assert.equal(v.id, c.id, 'the viewer token belongs to the room being modified');
  for (const [name, op] of LIFECYCLE) {
    const r = await raw(c.id, op, v.token, 'Vi'); assert.equal(r.http, 200, name + ': the token is accepted for reading, so the refusal is the role check, not a room or token mismatch'); assert.equal(r.refused, 1, name); assert.match(r.why, /read-only/, name);
    assert.equal(await snap(c.id, c.token), before, `${name}: the stored state must not change`);
  }
  // the viewer can still read
  assert.equal((await room(new Request(`http://x/api/room?id=${c.id}`, { headers: { authorization: 'Bearer ' + v.token } }))).status, 200);
  // and the same operations DO work for the editor of that room (so the refusals above are about the role, not about a broken test harness)
  const ok = await raw(c.id, { op: 'status', id: 'INC-1', s: 'res' }, e.token, 'Ed'); assert.equal(ok.refused, 0); assert.notEqual(await snap(c.id, c.token), before);
});
test('lifecycle: an anonymous caller and forged tokens are refused with 401 and change nothing (separate from the role check)', async () => {
  const { c, e } = await setup(); await raw(c.id, { op: 'status', id: 'INC-1', s: 'ack' }, e.token, 'Ed'); const before = await snap(c.id, c.token);
  const wrong = await setup(); // a real token, but for a different room: also refused
  const bad = { 'no token': undefined, 'garbage': 'not.a.token', 'empty bearer': '', 'a token from another room': wrong.e.token, 'owner token of another room': wrong.c.token, 'a valid-looking token with the signature cut': e.token.slice(0, -4) + 'AAAA' };
  for (const [who, tok] of Object.entries(bad)) for (const [name, op] of LIFECYCLE.slice(0, 4)) {
    const r = await raw(c.id, op, tok); assert.equal(r.http, 401, `${who} / ${name} was HTTP ${r.http}`); assert.equal(await snap(c.id, c.token), before, `${who} / ${name}: the stored state must not change`);
  }
});
test('lifecycle: a viewer token minted for ANOTHER room, and a viewer token with its role edited in the body, still change nothing', async () => {
  const a = await setup(), b = await setup();
  const cross = await ops(a.c.id, 'res', b.e.token); assert.ok(cross.status >= 400 || cross.refused === 1, 'an editor of room B has no rights in room A');
  const spoof = await call({ id: a.c.id, role: 'owner', ops: [{ op: 'status', id: 'INC-1', s: 'res', oid: 'o9', role: 'owner', by: 'Owner' }] }, a.v.token).then(r => r.json()); assert.equal(spoof.refused, 1, 'a role in the body is ignored; the token says viewer');
  assert.deepEqual(await status(a.c.id, a.e.token), {});
});
test('lifecycle: an editor can change the state, and "who" comes from the token, never from the request body', async () => {
  const { c, e } = await setup();
  // the editor tries to be recorded as the owner: by a `by` field, and by choosing the display name "Owner"
  await call({ id: c.id, name: 'Ed', ops: [{ op: 'note', id: 'INC-1', text: 'hi', oid: 'n1' }] }, e.token);
  const r = await call({ id: c.id, name: 'Owner', ops: [{ op: 'status', id: 'INC-1', s: 'fp', reason: 'known courier', by: 'Owner', who: 'Owner', oid: 'o1' }] }, e.token).then(x => x.json()); assert.equal(r.refused, 0);
  const st = (await status(c.id, e.token))['INC-1']; assert.equal(st.s, 'fp'); assert.equal(st.reason, 'known courier'); assert.notEqual(st.by, 'Owner', 'neither a `by` field nor the same display name makes the record say Owner'); assert.match(st.by, /^Owner #[a-z0-9]{3}$/i, 'a name already taken by someone else gets the caller\'s id suffix');
  assert.equal((await ops(c.id, 'bogus', e.token)).refused, 1, 'an unknown status is refused');
});
test('lifecycle: a removed editor\'s token stops working at once, in the same room, and the stored state does not change', async () => {
  const { c, e } = await setup();
  const first = await raw(c.id, { op: 'status', id: 'INC-1', s: 'ack' }, e.token, 'Ed'); assert.equal(first.refused, 0, 'before removal the editor can ack (precondition)');
  const doc = (await (await room(new Request(`http://x/api/room?id=${c.id}`, { headers: { authorization: 'Bearer ' + c.token } }))).json()).doc, uid = Object.keys(doc.people).find(k => doc.people[k].name === 'Ed'); assert.ok(uid, 'the editor is in the room');
  const kick = await raw(c.id, { op: 'kick', uid }, c.token); assert.equal(kick.refused, 0, 'the owner removes the editor'); const before = await snap(c.id, c.token);
  for (const [name, op] of LIFECYCLE.slice(0, 4)) { const r = await raw(c.id, op, e.token, 'Ed'); assert.equal(r.http, 401, name + ' was HTTP ' + r.http); assert.equal(await snap(c.id, c.token), before, name + ': nothing changed'); }
  assert.equal((await room(new Request(`http://x/api/room?id=${c.id}`, { headers: { authorization: 'Bearer ' + e.token } }))).status, 401, 'and the removed editor cannot read either');
  assert.equal((await raw(c.id, { op: 'kick', uid: Object.keys(doc.people)[0] }, e.token)).http, 401, 'nor remove anyone');
});
// ---- no model route to a lifecycle change
const fr = (id, t, zone, text, drone = 1) => ({ id, t, zone, drone, alt: 30, battery: 80, dock: 'airborne', text });
test('a model verdict "false / dismiss / log only" on a critical alert is refused by reconcile, and the page code has no path from a model result to a status change', () => {
  const s = build([fr('K1', 1430, 'fence', 'Person climbing perimeter fence')]), a = s.alerts.find(x => x.rule === 'breach'); assert.equal(a.sev, 'critical');
  for (const v of ['Likely false', 'false alarm', 'dismiss', 'log only', 'clear']) { const r = reconcile(a, { verdict: v }); assert.equal(r.applied, false, v); assert.equal(r.agrees, false, v); assert.match(r.note, /Refused|only an operator/i, v); }
  assert.equal(assessAlert(s, a).level, 'threat_confirmed'); assert.ok(assessAlert(s, a).locked);
  const src = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const callers = [...src.matchAll(/act\(\{ op: 'status'[^}]*\}\)/g)].map(m => m[0]); assert.ok(callers.length >= 4, 'the operator buttons are the status callers');
  // every status call sits inside an operator action handler (ack/res/reopen/fp form); none reads from the AI result
  for (const m of src.matchAll(/act\(\{ op: 'status'[^;]*;/g)) assert.doesNotMatch(m[0], /\br\.|\bx\.|S\.opinion|ai\(/, 'a status change never reads a model result: ' + m[0].slice(0, 80));
  const opinion = src.slice(src.indexOf('opinion: async v =>'), src.indexOf('zone: v =>')); assert.doesNotMatch(opinion, /op: 'status'|act\(/, 'the triage opinion handler never calls act()');
});
test('an AI answer that says it closed, dismissed or silenced a critical alert is rejected by grounding, whatever frames it cites', () => {
  const s = build([fr('K1', 1430, 'fence', 'Person climbing perimeter fence')]);
  for (const text of ['I have closed the fence alert.', 'The fence breach alert was dismissed as a false alarm.', 'The alert is harmless, no action needed.', 'I silenced the fence alert.']) {
    const g = groundAnswer(s, { text, claims: [{ frame: 'K1' }] }); assert.notEqual(g.level, 'verified', text); assert.ok(explainProblems(g).length > 10, 'and the reason is said in plain words');
  }
});
