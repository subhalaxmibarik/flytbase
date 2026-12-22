// Phase G.1: the real /api/ai handler (fake provider fetch, NOT a live provider). Malformed media must be a plain 400 BEFORE quota and before any provider call,
// must not echo parser internals, and no key may appear in a response or a log line. Valid media goes through and is charged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkImage, checkAudio } from '../netlify/media.mjs';
import * as M from './media.mjs';
import { KEYS } from '../netlify/keys.mjs';
import ai from '../netlify/functions/ai.mjs';
const fx = f => readFileSync(new URL(`./fixtures/media/${f}`, import.meta.url));
const SECRET = 'sk-test-SECRET-do-not-leak-123', keys = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'AI_IP_DAILY', 'AI_GLOBAL_DAILY', 'NIGHTJAR_SECRET'], realFetch = globalThis.fetch, ctx = process.env.NODE_TEST_CONTEXT, realLog = console.log, realWarn = console.warn;
const reset = () => { keys.forEach(k => delete process.env[k]); Object.keys(KEYS).forEach(k => KEYS[k] = ''); globalThis.__njStores?.clear(); globalThis.fetch = realFetch; console.log = realLog; console.warn = realWarn; if (ctx) process.env.NODE_TEST_CONTEXT = ctx; };
test.beforeEach(reset); test.afterEach(reset);
const post = b => ai(new Request('http://site.test/api/ai', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': '8.8.4.4' } }));
const provider = () => { const calls = []; globalThis.fetch = async (u, o) => { calls.push({ u: String(u), body: String(o?.body || '') }); return Response.json({ candidates: [{ content: { parts: [{ text: '{"text":"ok"}' }] } }] }); }; return calls; };
const le32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, be32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (t, p, pad = true) => Buffer.concat([Buffer.from(t), le32(p.length), p, pad && p.length & 1 ? Buffer.from([0]) : Buffer.alloc(0)]), riff = (f, body, size) => Buffer.concat([Buffer.from('RIFF'), le32(size ?? body.length + 4), Buffer.from(f), body]);
const box = (t, p) => Buffer.concat([be32(8 + p.length), Buffer.from(t), p]), hdlr = h => box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from(h), Buffer.alloc(13)]));
const fmt = Buffer.from('01000100401f0000803e0000020010 00'.replace(' ', ''), 'hex'), pcm = Buffer.alloc(400, 3);
const ftyp = box('ftyp', Buffer.from('isom\u0000\u0000\u0002\u0000isomiso2', 'latin1'));
const moov = h => box('moov', box('trak', box('mdia', hdlr(h))));
const BAD_AUDIO = { 'wav RIFF size wrong': M.url('audio/wav', riff('WAVE', Buffer.concat([chunk('fmt ', fmt), chunk('data', pcm)]), 100)), 'wav data past the end': M.url('audio/wav', (() => { const d = chunk('data', pcm); d.writeUInt32LE(5000, 4); return riff('WAVE', Buffer.concat([chunk('fmt ', fmt), d])); })()),
  'wav fmt after data': M.url('audio/wav', riff('WAVE', Buffer.concat([chunk('data', pcm), chunk('fmt ', fmt)]))), 'mp4 video track, "soun" in payload': M.url('audio/mp4', Buffer.concat([ftyp, moov('vide'), box('mdat', Buffer.from('soun' + 'a'.repeat(200)))])),
  'mp4 child too large': M.url('audio/mp4', Buffer.concat([ftyp, (() => { const t = box('trak', box('mdia', hdlr('soun'))); t.writeUInt32BE(9999, 0); return box('moov', t); })(), box('mdat', Buffer.alloc(200))])) };
const BAD_IMG = { 'webp odd length': M.url('image/webp', riff('WEBP', chunk('VP8L', Buffer.concat([Buffer.from([0x2f, 0, 0, 0, 0]), Buffer.alloc(8, 7)]), false))), 'webp RIFF size wrong': M.url('image/webp', riff('WEBP', chunk('VP8L', Buffer.concat([Buffer.from([0x2f, 0, 0, 0, 0]), Buffer.alloc(8, 7)])), 20)),
  'png cut': M.url('image/png', M.png.subarray(0, M.png.length - 5)) };

test('endpoint: container-level junk is a 400 with only {ok, reason, field}: no parser text, no provider call, no quota, no key, no stack, nothing logged', async () => {
  process.env.GEMINI_API_KEY = SECRET; process.env.AI_IP_DAILY = '3'; const calls = provider(), out = []; delete process.env.NODE_TEST_CONTEXT; console.log = (...a) => out.push(a.join(' ')); console.warn = (...a) => out.push(a.join(' '));
  const reasons = /truncated|size field|padding|chunk|fmt|moov|soun|box|odd|RIFF|WebP|WAV|MP4|offset|index|RangeError|TypeError|at \w+ \(/i;
  for (const [n, u] of Object.entries(BAD_AUDIO)) { assert.ok(checkAudio(u), `${n} must be rejected by the checker`); const r = await post({ task: 'listen', audio: u }), t = await r.text(); assert.equal(r.status, 400, n); assert.deepEqual(JSON.parse(t), { ok: false, reason: 'bad_request', field: 'audio' }, n); assert.doesNotMatch(t, reasons, n); assert.ok(!t.includes(SECRET), n); }
  for (const [n, u] of Object.entries(BAD_IMG)) { assert.ok(checkImage(u), `${n} must be rejected by the checker`); const r = await post({ task: 'vision', images: [u] }), t = await r.text(); assert.equal(r.status, 400, n); assert.deepEqual(JSON.parse(t), { ok: false, reason: 'bad_request', field: 'images' }, n); assert.doesNotMatch(t, reasons, n); assert.ok(!t.includes(SECRET), n); }
  assert.equal(calls.length, 0, 'no provider was called for any of them'); assert.ok(!out.join('\n').includes(SECRET), 'no key in any log line'); for (const l of out) assert.doesNotMatch(l, /base64|data:(audio|image)/, 'no payload in a log line');
  for (const l of out) assert.doesNotMatch(l, reasons, 'no parser reason in a log line');
  // the capture must be able to see log lines at all, or the checks above prove nothing: a VALID call does log, and its line is clean too
  const n0 = out.length; assert.equal((await post({ task: 'vision', images: [M.PNG], zone: 'gate', time: '23:00' })).status, 200); assert.ok(out.length > n0, 'the capture sees the log line of a valid call'); for (const l of out) { assert.ok(!l.includes(SECRET)); assert.doesNotMatch(l, /base64|data:(audio|image)/); }
  process.env.NODE_TEST_CONTEXT = ctx;
  assert.equal((await post({ task: 'vision', images: [M.PNG] })).status, 429, 'the budget is 3: the one valid call above was charged (3 units), so the next is over; the 8 refusals cost nothing, or that first valid call would already have failed');
});
test('endpoint: a valid request carries the key to the provider only in a header, never in the response, and valid image + audio + a hand-built WAV and MP4 are accepted', async () => {
  process.env.GEMINI_API_KEY = SECRET; const calls = provider();
  const good = [['vision', 'images', [M.PNG]], ['vision', 'images', [M.url('image/webp', M.webp)]], ['listen', 'audio', M.url('audio/wav', riff('WAVE', Buffer.concat([chunk('fmt ', fmt), chunk('data', pcm)])))], ['listen', 'audio', M.url('audio/mp4', Buffer.concat([ftyp, moov('soun'), box('mdat', Buffer.alloc(200, 5))]))], ['listen', 'audio', M.url('audio/webm;codecs=opus', fx('real.webm'))]];
  for (const [task, k, v] of good) { const r = await post({ task, [k]: v, zone: 'gate', time: '23:00' }), t = await r.text(); assert.equal(r.status, 200, k + ' ' + String(v).slice(0, 30)); assert.ok(!t.includes(SECRET), 'the response never carries the key'); }
  assert.equal(calls.length, good.length); for (const c of calls) { assert.ok(!c.u.includes(SECRET), 'never in the URL'); assert.ok(!c.body.includes(SECRET), 'never in the body'); }
});
test('the validators never throw: seeded random corruption of every valid fixture returns a string or "" (an exception would surface as a 500 and leak nothing, but it would be a bug)', () => {
  let seed = 12345; const rnd = n => (seed = (seed * 1103515245 + 12345) >>> 0) % n;
  const files = [['image/png', M.png], ['image/jpeg', M.jpg], ['image/webp', M.webp], ['image/webp', M.webpLossless], ...['real.webm', 'real.ogg', 'real.mp3', 'real.m4a', 'real-frag.mp4', 'real.aac', 'real.wav', 'real.flac'].map(f => [{ 'real.webm': 'audio/webm', 'real.ogg': 'audio/ogg', 'real.mp3': 'audio/mpeg', 'real.m4a': 'audio/mp4', 'real-frag.mp4': 'audio/mp4', 'real.aac': 'audio/aac', 'real.wav': 'audio/wav', 'real.flac': 'audio/flac' }[f], fx(f)])];
  let accepted = 0, total = 0;
  for (const [mime, orig] of files) for (let k = 0; k < 400; k++) { const b = Buffer.from(orig); const m = rnd(3); if (m === 0) for (let j = rnd(4) + 1; j--;) b[rnd(b.length)] = rnd(256); else if (m === 1) for (let j = rnd(4) + 1; j--;) { const i = rnd(Math.min(b.length - 4, 200)); b.writeUInt32BE(rnd(2) ? 0xffffffff : rnd(1 << 30), i); } else b.fill(rnd(256), rnd(b.length), b.length);
    let r; assert.doesNotThrow(() => { r = (mime.startsWith('image') ? checkImage : checkAudio)(M.url(mime, b)); }, `${mime} variant ${k}`); assert.equal(typeof r, 'string'); total++; if (r === '') accepted++; }
  assert.ok(total >= 4800); assert.ok(accepted < total, 'not everything survives corruption');
});
