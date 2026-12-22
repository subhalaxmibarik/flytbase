// Shared-room access: who you are comes from a signed token the server made, never from the request body.
import test from 'node:test';
import assert from 'node:assert/strict';
import room from '../netlify/functions/room.mjs';
import { sign, verify } from '../netlify/auth.mjs';
const call = (body, token) => room(new Request('http://x/api/room', { method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body: JSON.stringify(body) }));
const read = (id, token) => room(new Request(`http://x/api/room?id=${id}`, { headers: token ? { authorization: 'Bearer ' + token } : {} }));
async function setup() {
  const c = await (await call({ action: 'create', name: 'Owner' })).json();
  const e = await (await call({ action: 'join', id: c.id, invite: c.invites.editor, name: 'Ed' })).json();
  const v = await (await call({ action: 'join', id: c.id, invite: c.invites.viewer, name: 'Vi' })).json();
  return { c, e, v };
}
test('room auth: the server makes the room id and the owner', async () => { const { c } = await setup(); assert.match(c.id, /^[a-z0-9]{12}$/); assert.equal(c.role, 'owner'); assert.ok(c.token && c.invites.editor && c.invites.viewer); });
test('room auth: reading needs a genuine token for this room', async () => {
  const { c, e } = await setup(), other = await (await call({ action: 'create', name: 'X' })).json();
  assert.equal((await read(c.id)).status, 401, 'no token');
  assert.equal((await read(c.id, 'garbage')).status, 401);
  assert.equal((await read(c.id, c.token.slice(0, -2) + 'AA')).status, 401, 'tampered signature');
  assert.equal((await read(c.id, other.token)).status, 401, 'token for a different room');
  assert.equal((await read(c.id, c.invites.editor)).status, 401, 'an invite is not a session');
  assert.equal((await read(c.id, e.token)).status, 200);
});
test('room auth: an expired token is refused', () => { const t = sign('s', { k: 'm', r: 'a', u: 'u', role: 'owner', e: 0, exp: Date.now() - 1 }); assert.equal(verify('s', t), null); assert.ok(verify('s', sign('s', { k: 'm', exp: Date.now() + 1e5 }))); assert.equal(verify('other', sign('s', { k: 'm', exp: Date.now() + 1e5 })), null); });
test('room auth: a viewer can read and cannot change anything', async () => {
  const { c, v } = await setup(), before = (await (await read(c.id, v.token)).json()).doc.v;
  const r = await (await call({ id: c.id, ops: [{ op: 'note', id: 'a', text: 'hi', oid: 'n1' }] }, v.token)).json();
  assert.equal(r.refused, 1); assert.match(r.why, /read-only/); assert.equal(r.doc.v, before);
});
test('room auth: editors work the alerts, only the owner touches rules, drones and links', async () => {
  const { c, e } = await setup();
  const ok = await (await call({ id: c.id, ops: [{ op: 'status', id: 'x1', s: 'ack', oid: 'o1' }] }, e.token)).json(); assert.equal(ok.refused, 0); assert.equal(ok.doc.status.x1.s, 'ack');
  const no = await (await call({ id: c.id, ops: [{ op: 'rule', k: 'loiter', v: false, oid: 'o2' }, { op: 'addDrone', id: 'dz1', route: ['gate'], t: 1, seed: 1, oid: 'o3' }] }, e.token)).json(); assert.equal(no.refused, 2); assert.match(no.why, /owner only/); assert.equal(no.doc.rules.loiter, true);
  assert.equal((await call({ action: 'invites', id: c.id }, e.token)).status, 403);
  const own = await (await call({ id: c.id, ops: [{ op: 'rule', k: 'loiter', v: false, oid: 'o4' }] }, c.token)).json(); assert.equal(own.refused, 0); assert.equal(own.doc.rules.loiter, false);
});
test('room auth: identity in the request body is ignored', async () => {
  const { c, e } = await setup();
  const r = await (await call({ id: c.id, me: { id: c.uid, name: 'Owner', role: 'owner' }, role: 'owner', uid: c.uid, ops: [{ op: 'take', id: 'x2', on: true, label: 'x', oid: 'o5' }, { op: 'rule', k: 'loiter', v: false, oid: 'o6' }] }, e.token)).json();
  assert.equal(r.doc.owner.x2.id, e.uid, 'the change is attributed to the token holder'); assert.notEqual(e.uid, c.uid); assert.equal(r.refused, 1, 'a claimed owner role does nothing');
});
test('room auth: two people who pick the same name stay apart in the feed', async () => {
  const { c, e } = await setup(), f = await (await call({ action: 'join', id: c.id, invite: c.invites.editor, name: 'Ed' })).json();
  await call({ id: c.id, name: 'Ed', ops: [{ op: 'note', id: 'a', text: 'one', oid: 'p1' }] }, e.token); const r = await (await call({ id: c.id, name: 'Ed', ops: [{ op: 'note', id: 'a', text: 'two', oid: 'p2' }] }, f.token)).json();
  const by = r.doc.feed.map(x => x.by); assert.ok(by.some(x => /^Ed #/.test(x)), 'the second Ed is told apart: ' + by);
});
test('room auth: revoking kills every earlier link and session, and the owner keeps access', async () => {
  const { c, e } = await setup(); const r = await (await call({ id: c.id, ops: [{ op: 'revoke', oid: 'rv1' }] }, c.token)).json();
  assert.ok(r.token && r.token !== c.token, 'the owner gets a token for the new epoch');
  assert.equal((await read(c.id, e.token)).status, 401, 'old editor session');
  assert.equal((await call({ action: 'join', id: c.id, invite: c.invites.editor, name: 'Late' })).status, 401, 'old invite');
  assert.equal((await read(c.id, r.token)).status, 200);
  const again = await (await call({ action: 'invites', id: c.id }, r.token)).json(); assert.equal((await call({ action: 'join', id: c.id, invite: again.invites.editor, name: 'New' })).status, 200);
});
test('room auth: an invite only works for its own room, and only as an invite', async () => {
  const { c } = await setup(), o = await (await call({ action: 'create', name: 'O2' })).json();
  assert.equal((await call({ action: 'join', id: o.id, invite: c.invites.editor, name: 'x' })).status, 401);
  assert.equal((await call({ action: 'join', id: c.id, invite: c.token, name: 'x' })).status, 401, 'a session token is not an invite');
  assert.equal((await call({ action: 'join', id: c.id, invite: '', name: 'x' })).status, 401);
});
test('room auth: bad input is refused safely, never with a stack or a secret', async () => {
  const { c } = await setup();
  for (const [name, body] of [['not an object', '[]'], ['ops not array', JSON.stringify({ id: c.id, ops: 'x' })], ['bad id', JSON.stringify({ id: '../etc', ops: [] })], ['81 ops', JSON.stringify({ id: c.id, ops: Array(81).fill({ op: 'here' }) })]]) {
    const r = await room(new Request('http://x/api/room', { method: 'POST', headers: { authorization: 'Bearer ' + c.token }, body })); assert.ok(r.status >= 400 && r.status < 500, name + ' -> ' + r.status); const t = await r.text(); assert.doesNotMatch(t, /at \S+\.m?js|node_modules|secret/i, name);
  }
  assert.equal((await room(new Request('http://x/api/room', { method: 'POST', body: '{' }))).status, 400);
  assert.equal((await room(new Request('http://x/api/room', { method: 'POST', body: 'x'.repeat(50000) }))).status, 413);
  assert.equal((await room(new Request('http://x/api/room', { method: 'DELETE' }))).status, 405);
});
test('room auth: a room cannot be grown without limit through the server', async () => {
  const { c } = await setup(); let refused = 0;
  for (let r = 0; r < 8; r++) { const ops = Array.from({ length: 60 }, (_, i) => ({ op: 'status', id: `k${r}_${i}`, s: 'ack', oid: `g${r}_${i}` })); refused += (await (await call({ id: c.id, ops }, c.token)).json()).refused; }
  const d = (await (await read(c.id, c.token)).json()).doc; assert.ok(Object.keys(d.status).length <= 301); assert.ok(refused > 0); assert.ok(JSON.stringify(d).length < 150000);
});

// ---- Phase E: per-person removal, concurrency, secret from the environment ----
import { applyOp as _apply, emptyRoom as _empty } from '../public/engine/room.js';
test('kick: only the owner, never themselves, never the owner', () => {
  let d = _empty(); d = _apply(d, { op: 'here' }, { id: 'own1', name: 'Own', role: 'owner' }); d = _apply(d, { op: 'here' }, { id: 'ed1', name: 'Ed', role: 'editor' });
  assert.throws(() => _apply(d, { op: 'kick', uid: 'own1' }, { id: 'ed1', name: 'Ed', role: 'editor' }), /owner only/);
  assert.throws(() => _apply(d, { op: 'kick', uid: 'own1' }, { id: 'own1', name: 'Own', role: 'owner' }), /yourself/);
  d = _apply(d, { op: 'here' }, { id: 'own2', name: 'Own2', role: 'owner' }); assert.throws(() => _apply(d, { op: 'kick', uid: 'own2' }, { id: 'own1', name: 'Own', role: 'owner' }), /owner/);
  d = _apply(d, { op: 'kick', uid: 'ed1' }, { id: 'own1', name: 'Own', role: 'owner' }); assert.equal(d.revoked.ed1, 1); assert.ok(!d.people.ed1); assert.match(d.feed[0].text, /removed Ed/);
  assert.throws(() => _apply(d, { op: 'kick', uid: '__proto__' }, { id: 'own1', role: 'owner' }), /bad key/);
});
test('kick: the removed person is refused on read, write and AI, others are not', async () => {
  const { storage, secretOf, current, identify } = await import('../netlify/store.mjs'); const { member } = await import('../netlify/auth.mjs');
  const db = await storage('t-kick-' + Math.random().toString(36).slice(2)), secret = await secretOf(db), id = 'abcdefghijkl';
  let d = _empty(); d = _apply(d, { op: 'here' }, { id: 'own1', name: 'Own', role: 'owner' }); d = _apply(d, { op: 'here' }, { id: 'ed1', name: 'Ed', role: 'editor' }); d = _apply(d, { op: 'here' }, { id: 'ed2', name: 'Eve', role: 'editor' });
  await db.write(id, d, null); const tok = u => 'Bearer ' + member(secret, id, u, 'editor', 0), rooms = { read: x => db.read(x) };
  assert.ok(await identify(rooms, secret, tok('ed1').slice(7)), 'before removal');
  const x = await db.read(id); await db.write(id, _apply(x.doc, { op: 'kick', uid: 'ed1' }, { id: 'own1', name: 'Own', role: 'owner' }), x.tag);
  const { verify } = await import('../netlify/auth.mjs'), c1 = verify(secret, tok('ed1').slice(7)), c2 = verify(secret, tok('ed2').slice(7)), now = (await db.read(id)).doc;
  assert.equal(current(c1, now), false, 'removed person: token no longer current'); assert.equal(current(c2, now), true, 'everyone else keeps access');
  assert.equal(await identify({ read: () => db.read(id) }, secret, tok('ed1').slice(7)), null, 'identify (used by /api/room and /api/ai) refuses the removed token'); assert.ok(await identify({ read: () => db.read(id) }, secret, tok('ed2').slice(7)));
});
test('concurrent writers: two people editing at once never lose either edit (compare and swap)', async () => {
  const { storage } = await import('../netlify/store.mjs'); const db = await storage('t-cas-' + Math.random().toString(36).slice(2)); await db.write('r', _empty(), null);
  const edit = async (uid, n) => { for (let tries = 0; tries < 60; tries++) { const x = await db.read('r'); const d = _apply(x.doc, { op: 'status', id: 'A' + n, s: 'ack' }, { id: uid, name: uid, role: 'editor' }); if (await db.write('r', d, x.tag)) return; } throw new Error('starved'); };
  await Promise.all(Array.from({ length: 24 }, (_, i) => edit('u' + (i % 4), i)));
  const { doc } = await db.read('r'); assert.equal(Object.keys(doc.status).length, 24, 'every edit survived'); assert.equal(doc.v, 24);
});

test('secret: NIGHTJAR_SECRET (32+ chars) is used and never written to the data store; a short one is ignored', async () => {
  const { storage, secretOf } = await import('../netlify/store.mjs'), prev = process.env.NIGHTJAR_SECRET;
  try {
    process.env.NIGHTJAR_SECRET = 'x'.repeat(40); const db = await storage('t-sec-' + Math.random().toString(36).slice(2)); assert.equal(await secretOf(db), 'x'.repeat(40)); assert.equal(await db.read('__secret__'), null, 'nothing stored next to the rooms');
    process.env.NIGHTJAR_SECRET = 'short'; const db2 = await storage('t-sec-' + Math.random().toString(36).slice(2)), g = await secretOf(db2); assert.notEqual(g, 'short'); assert.ok(g.length >= 32); assert.equal(await secretOf(db2), g, 'generated once, then stable');
  } finally { if (prev === undefined) delete process.env.NIGHTJAR_SECRET; else process.env.NIGHTJAR_SECRET = prev; }
});
