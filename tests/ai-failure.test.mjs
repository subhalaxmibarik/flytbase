// /api/ai failure handling, against a FAKE provider (a mocked fetch). Nothing here calls a real provider, so nothing here proves a live key works.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG, JPG, WEBM } from './media.mjs';
import { KEYS } from '../netlify/keys.mjs';
import ai from '../netlify/functions/ai.mjs';
import room from '../netlify/functions/room.mjs';
const keys = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY'], knobs = ['AI_IP_DAILY', 'AI_ROOM_DAILY', 'AI_GLOBAL_DAILY', 'AI_MAX_CALLS', 'AI_AUTH', 'AI_DISABLED', 'AI_MAX_TOKENS', 'AI_DEADLINE_MS'];
const real = globalThis.fetch, ctx = process.env.NODE_TEST_CONTEXT;
const reset = () => { [...keys, ...knobs].forEach(k => delete process.env[k]); Object.keys(KEYS).forEach(k => KEYS[k] = ''); globalThis.__njStores?.clear(); globalThis.fetch = real; if (ctx) process.env.NODE_TEST_CONTEXT = ctx; };
test.beforeEach(reset); test.afterEach(reset);
const post = (b, { ip = '9.9.9.9', token } = {}) => ai(new Request('http://site.test/api/ai', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b), headers: { 'content-type': 'application/json', host: 'site.test', ...(token ? { authorization: 'Bearer ' + token } : {}) } }), { ip });
const mock = fn => { const calls = []; globalThis.fetch = async (u, o) => { calls.push({ u: String(u), o }); return fn(String(u), o, calls.length); }; return calls; };
const groqOk = () => Response.json({ choices: [{ message: { content: '{"text":"ok"}' } }] });
const geminiOk = () => Response.json({ candidates: [{ content: { parts: [{ text: '{"text":"ok"}' }] } }] });
const capture = async fn => { const out = [], c = { log: console.log, warn: console.warn, error: console.error, info: console.info }; delete process.env.NODE_TEST_CONTEXT; for (const k of Object.keys(c)) console[k] = (...a) => out.push(a.join(' ')); try { return { res: await fn(), out }; } finally { Object.assign(console, c); if (ctx) process.env.NODE_TEST_CONTEXT = ctx; } };

test('valid request, Gemini: the key goes in a header (never the URL), the answer comes back, and the key is not in the response', async () => {
  process.env.GEMINI_API_KEY = 'KEY-CANARY-1'; const calls = mock(geminiOk); const r = await post({ task: 'summary', context: 'x' }), t = await r.text();
  assert.equal(JSON.parse(t).ok, true); assert.ok(!t.includes('KEY-CANARY')); assert.ok(!calls[0].u.includes('KEY-CANARY'), 'not in the URL, which proxies and logs record'); assert.equal(calls[0].o.headers['x-goog-api-key'], 'KEY-CANARY-1'); assert.ok(calls[0].o.signal, 'every provider call has a timeout');
});
test('missing keys: a clear "no_key" answer, no provider call, and no quota spent', async () => {
  const calls = mock(groqOk); assert.deepEqual(await (await post({ task: 'summary' })).json(), { ok: false, reason: 'no_key' }); assert.equal(calls.length, 0);
});
test('invalid key: Gemini 400 "API key not valid", 401 and 403 are all "bad_key"; the provider body is never returned', async () => {
  process.env.GEMINI_API_KEY = 'KEY-CANARY-2';
  mock(() => new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key. KEY-CANARY-2' } }), { status: 400 })); let r = await post({ task: 'summary' }), t = await r.text(); assert.equal(JSON.parse(t).reason, 'bad_key'); assert.ok(!t.includes('CANARY') && !t.includes('not valid'));
  for (const st of [401, 403]) { mock(() => new Response('secret upstream detail', { status: st })); r = await post({ task: 'summary' }); t = await r.text(); assert.equal(JSON.parse(t).reason, 'bad_key'); assert.ok(!t.includes('secret upstream')); }
});
test('invalid key on the first provider falls through to the next provider, which answers', async () => {
  process.env.GEMINI_API_KEY = 'bad'; process.env.GROQ_API_KEY = 'good';
  const calls = mock(u => /googleapis/.test(u) ? new Response('', { status: 403 }) : groqOk()); const j = await (await post({ task: 'summary' })).json();
  assert.equal(j.ok, true); assert.equal(j.provider, 'groq'); assert.equal(calls.filter(c => /googleapis/.test(c.u)).length, 1, 'a refused key is not retried on its other models');
});
test('a bad INPUT (Gemini 400 that is not about the key) is reported as bad_input, not as a bad key, and is not retried elsewhere', async () => {
  process.env.GEMINI_API_KEY = 'k'; process.env.GROQ_API_KEY = 'g'; const calls = mock(() => new Response(JSON.stringify({ error: { message: 'Unable to process input audio' } }), { status: 400 }));
  const j = await (await post({ task: 'listen', audio: WEBM })).json(); assert.deepEqual(j, { ok: false, reason: 'bad_input' }); assert.equal(calls.length, 1);
});
test('invalid audio and images are refused before any provider call or quota spend', async () => {
  process.env.GEMINI_API_KEY = 'k'; const calls = mock(geminiOk);
  const bad = [
    ['audio, not base64 alphabet', { task: 'listen', audio: 'data:audio/webm;base64,@@@@' }], ['audio, length not a multiple of 4', { task: 'listen', audio: 'data:audio/webm;base64,QUJDRA' }],
    ['audio, a few bytes only', { task: 'listen', audio: 'data:audio/webm;base64,QUJD' }], ['audio, wrong family', { task: 'listen', audio: WEBM.replace('audio/webm', 'video/webm') }], ['audio, a script labelled audio', { task: 'listen', audio: WEBM.replace('audio/webm', 'audio/x-evil') }],
    ['image labelled png but is text', { task: 'vision', images: ['data:image/png;base64,' + Buffer.from('this is not a png at all, just words').toString('base64')] }],
    ['image labelled jpeg but is png bytes', { task: 'vision', images: [JPG.replace(/base64,.*/, 'base64,' + PNG.split(',')[1])] }],
    ['image too large', { task: 'vision', images: ['data:image/png;base64,' + 'A'.repeat(450001)] }], ['audio too large', { task: 'listen', audio: 'data:audio/webm;base64,' + 'A'.repeat(1500001) }],
  ];
  for (const [name, b] of bad) { const r = await post(b); assert.equal(r.status, 400, name); }
  assert.equal(calls.length, 0); const ok = await post({ task: 'vision', images: [PNG], zone: 'gate', time: '23:00' }); assert.equal(ok.status, 200, 'a real picture still works');
  assert.equal((await post({ task: 'listen', audio: WEBM })).status, 200, 'and so does real audio');
});
test('provider timeout: a hung provider is cut off at the deadline, the answer is a clean failure, and the next provider is not starved', async () => {
  process.env.GEMINI_API_KEY = 'k'; process.env.AI_DEADLINE_MS = '1200';
  mock((u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason)))); const keep = setInterval(() => {}, 50), t0 = Date.now(); // AbortSignal.timeout timers are unref'd, so a mock with no socket needs something else to keep the loop alive
  const j = await (await post({ task: 'summary' })).json().finally(() => clearInterval(keep)); const ms = Date.now() - t0;
  assert.equal(j.ok, false); assert.equal(j.reason, 'timeout'); assert.ok(ms < 4000, `took ${ms} ms`);
});
test('the DEFAULT deadline (no AI_DEADLINE_MS) answers a hung provider inside 10 s, so a platform that cuts synchronous functions at 10 s still gets a clean JSON failure', async () => {
  process.env.GEMINI_API_KEY = 'k'; delete process.env.AI_DEADLINE_MS;
  mock((u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason)))); const keep = setInterval(() => {}, 50), t0 = Date.now();
  const j = await (await post({ task: 'summary' })).json().finally(() => clearInterval(keep)); const ms = Date.now() - t0;
  assert.equal(j.ok, false); assert.equal(j.reason, 'timeout'); assert.ok(ms < 9500, `took ${ms} ms`);
});
test('a timeout on one provider moves on to the next within the same request, and stays inside AI_MAX_CALLS', async () => {
  process.env.GEMINI_API_KEY = 'k'; process.env.GROQ_API_KEY = 'g'; process.env.AI_DEADLINE_MS = '1500'; process.env.AI_MAX_CALLS = '2';
  const calls = mock((u, o) => /googleapis/.test(u) ? Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })) : groqOk()); const j = await (await post({ task: 'summary' })).json();
  assert.equal(j.ok, true); assert.ok(calls.length <= 2);
});
test('retry: one 503 then success is one request that succeeds; endless 503 stops at the call cap and reports an error, not a hang', async () => {
  process.env.GROQ_API_KEY = 'g'; let n = 0; mock(() => ++n === 1 ? new Response('', { status: 503 }) : groqOk()); assert.equal((await (await post({ task: 'summary' })).json()).ok, true); assert.equal(n, 2);
  n = 0; process.env.AI_MAX_CALLS = '3'; mock(() => { n++; return new Response('', { status: 503 }); }); const j = await (await post({ task: 'summary' })).json(); assert.equal(j.ok, false); assert.ok(n <= 3, `${n} upstream calls`);
});
test('provider fallback on rate limit: Gemini 429 then Groq answers', async () => {
  process.env.GEMINI_API_KEY = 'k'; process.env.GROQ_API_KEY = 'g'; mock(u => /googleapis/.test(u) ? new Response('', { status: 429 }) : groqOk()); const j = await (await post({ task: 'summary' })).json(); assert.equal(j.ok, true); assert.equal(j.provider, 'groq');
});
test('malformed requests never reach a provider: bad JSON, array, wrong types, unknown task, prototype names', async () => {
  process.env.GROQ_API_KEY = 'g'; const calls = mock(groqOk);
  for (const raw of ['{not json', '[]', 'null', '"x"', JSON.stringify({ task: 'constructor' }), JSON.stringify({ task: '__proto__' }), JSON.stringify({ task: 'ask', question: 5 }), JSON.stringify({ task: 'ask', question: 'x'.repeat(2001) }), JSON.stringify({ task: 'agent', role: 'toString' }), JSON.stringify({ task: 'summary', context: { a: 1 } })]) assert.equal((await post(raw)).status, 400, raw.slice(0, 40));
  assert.equal(calls.length, 0);
});
test('quota cannot be multiplied by making rooms: one address spending through many rooms is stopped at the room ceiling', async () => {
  process.env.GROQ_API_KEY = 'g'; process.env.AI_IP_DAILY = '2'; process.env.AI_ROOM_DAILY = '6'; process.env.AI_GLOBAL_DAILY = '1000'; mock(groqOk);
  const mk = async () => (await (await room(new Request('http://x/api/room', { method: 'POST', body: JSON.stringify({ action: 'create', name: 'O' }) }))).json());
  let ok = 0, refused = 0; for (let i = 0; i < 5; i++) { const r = await mk(); for (let j = 0; j < 4; j++) (await post({ task: 'summary' }, { ip: 'attacker', token: r.token })).status === 200 ? ok++ : refused++; }
  assert.equal(ok, 6, `${ok} passed, ${refused} refused: five rooms of 6 would have been 20 without the address ceiling`); assert.ok(refused > 0);
  assert.equal((await post({ task: 'summary' }, { ip: 'someone-else' })).status, 200, 'other addresses are unaffected');
});
test('anonymous requests cannot choose their own identity: forged forwarding headers do not give a fresh budget', async () => {
  process.env.GROQ_API_KEY = 'g'; process.env.AI_IP_DAILY = '2'; mock(groqOk); let ok = 0;
  for (let i = 0; i < 6; i++) { const r = await ai(new Request('http://site.test/api/ai', { method: 'POST', body: JSON.stringify({ task: 'summary' }), headers: { 'content-type': 'application/json', host: 'site.test', 'x-forwarded-for': '10.0.0.' + i, 'x-real-ip': '10.1.1.' + i } }), { ip: 'real' }); if (r.status === 200) ok++; }
  assert.equal(ok, 2);
});
test('quota accounting that cannot be read fails closed: the request is refused and the provider is never called', async () => {
  process.env.GROQ_API_KEY = 'g'; const calls = mock(groqOk); const broken = new Map(); broken.get = () => { throw new Error('store down'); }; globalThis.__njStores.set('quota', broken);
  const r = await post({ task: 'summary' }); assert.notEqual(r.status, 200); assert.equal((await r.json()).ok, false); assert.equal(calls.length, 0);
});
test('keys, prompts and upstream bodies never reach logs or responses, on success or on any failure', async () => {
  process.env.GEMINI_API_KEY = 'KEY-CANARY-GEM'; process.env.GROQ_API_KEY = 'KEY-CANARY-GROQ'; const prompt = 'PROMPT-CANARY-xyz';
  const modes = [() => groqOk(), () => new Response('UPSTREAM-CANARY KEY-CANARY-GROQ', { status: 500 }), () => new Response('UPSTREAM-CANARY', { status: 401 }), () => new Response('UPSTREAM-CANARY', { status: 429 }), () => { throw new TypeError('KEY-CANARY-GEM network down'); }];
  const { res, out } = await capture(async () => { const rs = []; for (const m of modes) { mock(m); rs.push(await (await post({ task: 'ask', question: prompt, context: 'ctx ' + prompt })).text()); } return rs; });
  const all = [...res, ...out].join('\n'); assert.ok(out.length > 0, 'something was logged, so this test is looking at real log output'); for (const c of ['KEY-CANARY', 'PROMPT-CANARY', 'UPSTREAM-CANARY']) assert.ok(!all.includes(c), `${c} leaked`);
});
test('the status endpoint lists provider names only', async () => {
  process.env.GEMINI_API_KEY = 'KEY-CANARY-3'; const t = await (await ai(new Request('http://site.test/api/ai'))).text(); assert.ok(!t.includes('CANARY')); assert.deepEqual(JSON.parse(t).providers, ['gemini']);
});
test('the kill switch and AI_AUTH=room refuse before any provider call', async () => {
  process.env.GROQ_API_KEY = 'g'; const calls = mock(groqOk); process.env.AI_DISABLED = '1'; assert.equal((await post({ task: 'summary' })).status, 503); delete process.env.AI_DISABLED; process.env.AI_AUTH = 'room'; assert.equal((await post({ task: 'summary' })).status, 401); assert.equal(calls.length, 0);
});
