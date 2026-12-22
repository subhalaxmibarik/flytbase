// The AI endpoint must not be a way to spend someone else's model quota.
import { PNG, JPG, WEBM, WEBM_OPUS } from './media.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '../netlify/keys.mjs';
import ai from '../netlify/functions/ai.mjs';
import room from '../netlify/functions/room.mjs';
const keys = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY'], knobs = ['AI_IP_DAILY', 'AI_ROOM_DAILY', 'AI_GLOBAL_DAILY', 'AI_MAX_CALLS', 'AI_AUTH', 'AI_DISABLED', 'AI_MAX_TOKENS'];
const real = globalThis.fetch;
const reset = () => { [...keys, ...knobs].forEach(k => delete process.env[k]); Object.keys(KEYS).forEach(k => KEYS[k] = ''); globalThis.__njStores?.clear(); globalThis.fetch = real; };
test.beforeEach(reset); test.afterEach(reset);
let upstream, bodies;
const okModel = () => { upstream = 0; bodies = []; globalThis.fetch = async (u, o) => { upstream++; bodies.push(JSON.parse(o.body)); return Response.json({ choices: [{ message: { content: '{"text":"ok"}' } }] }); }; };
const call = (b, { ip = '1.1.1.1', token, headers = {}, raw } = {}) => ai(new Request('http://site.test/api/ai', { method: 'POST', body: raw ?? JSON.stringify(b), headers: { 'content-type': 'application/json', host: 'site.test', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } }), { ip });
const mkRoom = async () => (await room(new Request('http://x/api/room', { method: 'POST', body: JSON.stringify({ action: 'create', name: 'O' }) }))).json();

test('ai security: a visitor has a daily budget, the next visitor is unaffected', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_IP_DAILY = '3'; okModel();
  for (let i = 0; i < 3; i++) assert.equal((await (await call({ task: 'summary' })).json()).ok, true);
  const r = await call({ task: 'summary' }); assert.equal(r.status, 429); const j = await r.json(); assert.equal(j.reason, 'quota'); assert.equal(upstream, 3, 'no model call was made once the budget was gone');
  assert.equal((await (await call({ task: 'summary' }, { ip: '2.2.2.2' })).json()).ok, true);
});
test('ai security: a picture or sound costs more than a text question', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.GEMINI_API_KEY = 'g'; process.env.AI_IP_DAILY = '4'; okModel();
  const img = JPG; assert.equal((await call({ task: 'vision', images: [img], zone: 'gate', time: '23:00' })).status, 200);
  assert.equal((await call({ task: 'summary' })).status, 200); assert.equal((await call({ task: 'summary' })).status, 429, '3 + 1 used the whole budget of 4');
});
test('ai security: a global cap stops everyone', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_GLOBAL_DAILY = '2'; okModel();
  await call({ task: 'summary' }, { ip: 'a' }); await call({ task: 'summary' }, { ip: 'b' }); const r = await call({ task: 'summary' }, { ip: 'c' });
  assert.equal(r.status, 429); assert.equal((await r.json()).scope, 'global'); assert.equal(upstream, 2);
});
test('ai security: room members spend the room budget, not their own address budget', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_IP_DAILY = '1'; process.env.AI_ROOM_DAILY = '3'; okModel(); const r = await mkRoom();
  for (let i = 0; i < 3; i++) assert.equal((await call({ task: 'summary' }, { token: r.token, ip: 'same' })).status, 200);
  assert.equal((await call({ task: 'summary' }, { token: r.token, ip: 'same' })).status, 429);
  assert.equal((await call({ task: 'summary' }, { ip: 'other' })).status, 200, 'the visitor budget is separate');
});
test('ai security: a forged, revoked or kicked token is treated as an anonymous visitor, never as a member', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_IP_DAILY = '1'; process.env.AI_ROOM_DAILY = '50'; okModel(); const r = await mkRoom();
  assert.equal((await call({ task: 'summary' }, { token: r.token.slice(0, -2) + 'zz', ip: 'f' })).status, 200); assert.equal((await call({ task: 'summary' }, { token: r.token.slice(0, -2) + 'zz', ip: 'f' })).status, 429, 'forged token got only the visitor budget');
  const inv = await (await room(new Request('http://x/api/room', { method: 'POST', body: JSON.stringify({ action: 'join', id: r.id, invite: r.invites.editor, name: 'E' }) }))).json();
  await room(new Request('http://x/api/room', { method: 'POST', headers: { authorization: 'Bearer ' + r.token }, body: JSON.stringify({ id: r.id, ops: [{ op: 'revoke', oid: 'x1' }] }) }));
  assert.equal((await call({ task: 'summary' }, { token: inv.token, ip: 'g' })).status, 200); assert.equal((await call({ task: 'summary' }, { token: inv.token, ip: 'g' })).status, 429, 'revoked epoch: visitor budget only');
});
test('ai security: AI_AUTH=room refuses anyone without a valid member token', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_AUTH = 'room'; okModel(); const r = await mkRoom();
  assert.equal((await call({ task: 'summary' })).status, 401); assert.equal((await call({ task: 'summary' }, { token: 'junk' })).status, 401); assert.equal(upstream, 0);
  assert.equal((await call({ task: 'summary' }, { token: r.token })).status, 200);
});
test('ai security: the kill switch', async () => { process.env.GROQ_API_KEY = 'k'; process.env.AI_DISABLED = '1'; okModel(); assert.equal((await call({ task: 'summary' })).status, 503); assert.equal(upstream, 0); const g = await (await ai(new Request('http://x/api/ai'))).json(); assert.equal(g.live, false); });
test('ai security: a request makes at most AI_MAX_CALLS model calls, however many providers and models are configured', async () => {
  process.env.GEMINI_API_KEY = 'a'; process.env.GROQ_API_KEY = 'b'; process.env.OPENROUTER_API_KEY = 'c'; let n = 0; globalThis.fetch = async () => { n++; return new Response('', { status: 503 }); };
  const j = await (await call({ task: 'summary' })).json(); assert.equal(j.ok, false); assert.ok(n <= 3, `made ${n} upstream calls`);
  globalThis.__njStores.clear(); process.env.AI_MAX_CALLS = '1'; n = 0; await call({ task: 'summary' }); assert.equal(n, 1);
});
test('ai security: output length is capped, and the cap can be tuned but not removed', async () => {
  process.env.GROQ_API_KEY = 'k'; okModel(); await call({ task: 'summary' }); assert.equal(bodies[0].max_tokens, 1200);
  process.env.AI_MAX_TOKENS = '99999'; await call({ task: 'summary' }); assert.equal(bodies[1].max_tokens, 4000); process.env.AI_MAX_TOKENS = '5'; await call({ task: 'summary' }); assert.equal(bodies[2].max_tokens, 200);
});
test('ai security: size and type validation happen before any spending', async () => {
  process.env.GROQ_API_KEY = 'k'; okModel();
  const cases = [['not json', { raw: '{' }, 400], ['array body', { raw: '[]' }, 400], ['text/plain', { headers: { 'content-type': 'text/plain' }, raw: '{"task":"summary"}' }, 415],
    ['declared length too big', { headers: { 'content-length': '9000000' }, raw: '{"task":"summary"}' }, 413], ['body too big', { raw: JSON.stringify({ task: 'summary', context: 'x'.repeat(2.1e6) }) }, 413],
    ['context is not a string', { raw: JSON.stringify({ task: 'summary', context: { a: 1 } }) }, 400], ['question too long', { raw: JSON.stringify({ task: 'ask', question: 'x'.repeat(2001) }) }, 400],
    ['images not an array', { raw: JSON.stringify({ task: 'vision', images: 'x' }) }, 400], ['five images', { raw: JSON.stringify({ task: 'vision', images: Array(5).fill('data:image/png;base64,AA') }) }, 400],
    ['image is a url', { raw: JSON.stringify({ task: 'vision', images: ['https://evil.test/x.png'] }) }, 400], ['image too big', { raw: JSON.stringify({ task: 'vision', images: ['data:image/png;base64,' + 'A'.repeat(460000)] }) }, 400],
    ['audio wrong mime', { raw: JSON.stringify({ task: 'listen', audio: 'data:text/html;base64,AAAA' }) }, 400], ['unknown task', { raw: JSON.stringify({ task: 'constructor' }) }, 400], ['unknown role', { raw: JSON.stringify({ task: 'agent', role: 'root' }) }, 400]];
  for (const [name, o, status] of cases) { const r = await call(null, o); assert.equal(r.status, status, name); }
  assert.equal(upstream, 0, 'nothing reached a model'); const spent = await globalThis.__njStores.get('quota')?.get(`ai:${new Date().toISOString().slice(0, 10)}:global`); assert.equal(spent, undefined, 'and nothing was charged');
});
test('ai security: a page on another site cannot spend this site\'s quota from a visitor\'s browser', async () => {
  process.env.GROQ_API_KEY = 'k'; okModel(); assert.equal((await call({ task: 'summary' }, { headers: { origin: 'https://evil.test' } })).status, 403); assert.equal((await call({ task: 'summary' }, { headers: { origin: 'http://site.test' } })).status, 200); assert.equal(upstream, 1);
});
test('ai security: errors are generic, and no key, prompt or upstream body is ever returned', async () => {
  process.env.GROQ_API_KEY = 'sk-super-secret'; globalThis.fetch = async () => new Response('upstream says key sk-super-secret is bad, prompt: PRIVATE-CONTEXT', { status: 401 });
  const t = await (await call({ task: 'summary', context: 'PRIVATE-CONTEXT' })).text(); assert.doesNotMatch(t, /sk-super|PRIVATE|upstream says/);
  globalThis.fetch = async () => { throw new Error('boom sk-super-secret'); }; const u = await (await call({ task: 'summary' })).text(); assert.doesNotMatch(u, /sk-super|boom/);
  const g = await (await ai(new Request('http://x/api/ai'))).text(); assert.doesNotMatch(g, /sk-super/);
});
test('ai security: client-supplied addresses and keys are not trusted', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_IP_DAILY = '1'; okModel();
  assert.equal((await call({ task: 'summary', ip: 'x1' }, { ip: 'real', headers: { 'x-forwarded-for': 'spoof1' } })).status, 200);
  assert.equal((await call({ task: 'summary', ip: 'x2' }, { ip: 'real', headers: { 'x-forwarded-for': 'spoof2' } })).status, 429, 'same real address, same budget');
});
test('ai security: raw addresses are never stored', async () => {
  process.env.GROQ_API_KEY = 'k'; okModel(); await call({ task: 'summary' }, { ip: '203.0.113.77' }); const q = globalThis.__njStores.get('quota'); assert.ok(q.size >= 2);
  for (const [k] of q) assert.ok(!k.includes('203.0.113.77'), k);
});
test('ai security: a counter that cannot settle fails closed', async () => {
  const { charge } = await import('../netlify/quota.mjs'); const db = { read: async () => ({ doc: { n: 0 }, tag: 't' }), write: async () => false };
  assert.deepEqual(await charge(db, 'k', 1, 10, 3), { ok: false, busy: true });
});
test('ai security: concurrent requests cannot overshoot the budget', async () => {
  process.env.GROQ_API_KEY = 'k'; process.env.AI_IP_DAILY = '5'; okModel();
  const rs = await Promise.all(Array.from({ length: 12 }, () => call({ task: 'summary' }, { ip: 'burst' }))); const ok = rs.filter(r => r.status === 200).length;
  assert.ok(ok <= 5, `${ok} requests passed a budget of 5`); assert.equal(upstream, ok);
});
