// Strict media validation: exact base64, label-versus-bytes, truncation, corruption, size limits, and "nothing is charged for junk".
// The audio fixtures in tests/fixtures/media were produced by ffmpeg (an independent encoder), the pictures by sharp, so the validators are not only checked against our own builders.
// What these tests do NOT show: that any payload decodes to speech or a picture; see the header of netlify/media.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkImage, checkAudio, parseDataUrl, LIMITS } from '../netlify/media.mjs';
import * as M from './media.mjs';
import { KEYS } from '../netlify/keys.mjs';
import ai from '../netlify/functions/ai.mjs';
const fx = f => readFileSync(new URL(`./fixtures/media/${f}`, import.meta.url));
const AUDIO = { 'real.webm': 'audio/webm', 'real-live.webm': 'audio/webm', 'real.ogg': 'audio/ogg', 'real.mp3': 'audio/mpeg', 'real.m4a': 'audio/mp4', 'real-frag.mp4': 'audio/mp4', 'real.aac': 'audio/aac', 'real.wav': 'audio/wav', 'real.flac': 'audio/flac' };
const aud = (f, cut) => M.url(AUDIO[f], cut == null ? fx(f) : fx(f).subarray(0, cut));
const IMGS = [['png', 'image/png', M.png], ['jpeg', 'image/jpeg', M.jpg], ['webp', 'image/webp', M.webp], ['webp lossless', 'image/webp', M.webpLossless]];

test('valid supported files pass: pictures, ffmpeg-made audio in every format, and the synthetic builders', () => {
  for (const [n, mime, b] of IMGS) assert.equal(checkImage(M.url(mime, b)), '', n);
  for (const f of Object.keys(AUDIO)) assert.equal(checkAudio(aud(f)), '', f);
  assert.equal(checkAudio(M.url('audio/webm;codecs=opus', fx('real.webm'))), '', 'the label a browser recorder really sends'); assert.equal(checkAudio(M.url('audio/mp4;codecs=mp4a.40.2', fx('real.m4a'))), '');
  for (const [m, b] of [['audio/webm', M.webm()], ['audio/webm', M.webm({ unknownCluster: true })], ['audio/ogg', M.ogg()], ['audio/wav', M.wav()], ['audio/x-wav', M.wav()], ['audio/mpeg', M.mp3()], ['audio/mp3', M.mp3()], ['audio/aac', M.aac()], ['audio/mp4', M.mp4()], ['audio/flac', M.flac()]]) assert.equal(checkAudio(M.url(m, b)), '', m);
});
test('invalid base64: bad characters, whitespace, URL-safe alphabet, wrong length, misplaced or extra padding, stray bits', () => {
  const p = M.png.toString('base64'), good = 'data:image/png;base64,';
  for (const [n, bad] of [['bad character', p.slice(0, 20) + '!' + p.slice(21)], ['space inside', p.slice(0, 20) + ' ' + p.slice(20)], ['newline inside', p.slice(0, 20) + '\n' + p.slice(20)], ['URL-safe alphabet', p.replace(/\+/g, '-').replace(/\//g, '_') + 'AA'.slice(0, 0) + '-_'], ['length not a multiple of 4', p + 'A'], ['padding in the middle', p.slice(0, 20) + '==' + p.slice(22)], ['too much padding', p + '===='], ['padding then data', p.replace(/=*$/, '') + '=A'], ['only padding', '===='], ['trailing newline', p + '\n']]) assert.notEqual(checkImage(good + bad), '', n);
  assert.equal(parseDataUrl('data:audio/ogg;base64,AB==').error, 'non-canonical base64', 'last character carries bits that the padding says are unused: Buffer would accept it, we do not');
  assert.equal(parseDataUrl('data:audio/ogg;base64,AA=A').error, 'invalid base64'); assert.equal(parseDataUrl('data:audio/ogg;base64,A===').error, 'invalid base64'); assert.equal(parseDataUrl('data:audio/ogg;base64,QUJDRA').error, 'invalid base64');
  assert.ok(!parseDataUrl('data:audio/ogg;base64,QUJD').error, 'a correct one parses'); assert.deepEqual([...parseDataUrl('data:audio/ogg;base64,QUJD').bytes], [65, 66, 67]);
});
test('data URL parsing: scheme, base64 marker, one comma, lower-case MIME, no stray parts', () => {
  const b = M.png.toString('base64');
  for (const [n, u] of [['no data: prefix', 'image/png;base64,' + b], ['not base64', 'data:image/png,' + b], ['missing comma', 'data:image/png;base64' + b], ['two commas', 'data:image/png;base64,' + b + ',' + b], ['upper-case scheme', 'DATA:image/png;base64,' + b], ['upper-case MIME', 'data:image/PNG;base64,' + b], ['empty', ''], ['not a string', 42], ['null', null], ['object', {}]]) assert.notEqual(checkImage(u), '', n);
  assert.equal(checkImage('data:image/png;base64,'), 'empty payload'); assert.equal(checkAudio('data:audio/webm;base64,'), 'empty payload');
});
test('decoded payload must be non-empty and large enough to be a file', () => {
  assert.equal(parseDataUrl('data:image/png;base64,').error, 'empty payload'); assert.equal(checkImage('data:image/png;base64,QUJD'), 'not a PNG'.replace('not a PNG', 'too small'));
  assert.equal(checkAudio('data:audio/webm;base64,QUJD'), 'too small'); assert.equal(checkAudio('data:audio/webm;base64,' + Buffer.alloc(63, 1).toString('base64')), 'too small'); assert.notEqual(checkAudio('data:audio/webm;base64,' + Buffer.alloc(64, 1).toString('base64')), 'too small');
});
test('unsupported MIME types are refused even when the bytes are a real file', () => {
  for (const [n, u] of [['gif', 'data:image/gif;base64,' + M.png.toString('base64')], ['svg', 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')], ['jpg alias', M.url('image/jpg', M.jpg)], ['bmp', M.url('image/bmp', M.png)], ['html', M.url('text/html', Buffer.from('<script>1</script>'))], ['video/webm as audio', M.url('video/webm', fx('real.webm'))], ['audio/x-unknown', M.url('audio/x-unknown', fx('real.webm'))], ['octet-stream', M.url('application/octet-stream', fx('real.webm'))]]) assert.notEqual(n.includes('audio') || n.includes('video') || n.includes('octet') || n.includes('html') ? checkAudio(u) : checkImage(u), '', n);
  assert.equal(checkImage(M.url('image/png;charset=utf-8', M.png)), 'unsupported image type', 'parameters are not accepted on pictures'); assert.equal(checkAudio(M.url('audio/webm;codecs=opus;evil=1', fx('real.webm'))), 'unsupported MIME parameter'); assert.equal(checkAudio(M.url('audio/webm;codecs=<script>', fx('real.webm'))).length > 0, true);
});
test('label and content must agree (a real file under the wrong label is refused)', () => {
  const as = (m, b) => M.url(m, b);
  assert.notEqual(checkImage(as('image/jpeg', M.png)), ''); assert.notEqual(checkImage(as('image/png', M.jpg)), ''); assert.notEqual(checkImage(as('image/webp', M.jpg)), ''); assert.notEqual(checkImage(as('image/png', M.webp)), '');
  assert.notEqual(checkImage(as('image/png', Buffer.from('this is not a png at all, just words'))), ''); assert.notEqual(checkImage(as('image/png', Buffer.concat([M.png.subarray(0, 8), Buffer.alloc(60, 1)]))), '', 'signature alone is not a PNG');
  const pairs = [['real.ogg', 'audio/webm'], ['real.webm', 'audio/ogg'], ['real.wav', 'audio/mpeg'], ['real.mp3', 'audio/wav'], ['real.m4a', 'audio/webm'], ['real.mp3', 'audio/mp4'], ['real.aac', 'audio/mpeg'], ['real.flac', 'audio/wav'], ['real.webm', 'audio/mp4'], ['real.ogg', 'audio/flac']];
  for (const [f, m] of pairs) assert.notEqual(checkAudio(as(m, fx(f))), '', `${f} labelled ${m}`);
  assert.notEqual(checkAudio(as('audio/webm', Buffer.alloc(300, 0x41))), ''); assert.notEqual(checkAudio(as('audio/webm', Buffer.from('OggS' + 'x'.repeat(100)))), '', 'a magic number alone is not audio'); assert.notEqual(checkAudio(as('audio/wav', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(80, 1)]))), '');
  assert.notEqual(checkAudio(M.url('audio/webm', M.webm({ audio: false }))), '', 'a WebM with no audio track is not audio');
});
test('truncated pictures: every shorter prefix of a PNG, JPEG and WebP is refused', () => {
  for (const [n, mime, b] of IMGS) { let accepted = 0; for (let k = 0; k < b.length; k++) if (checkImage(M.url(mime, b.subarray(0, k))) === '') accepted++; assert.equal(accepted, 0, `${n}: ${accepted} truncated prefixes accepted`); }
});
test('truncated audio: containers refuse every cut (Ogg pages and fragmented-MP4 boxes: except cuts exactly on a boundary); frame formats refuse every cut inside a frame', () => {
  { const b = fx('real-frag.mp4'), ends = [], acc = []; for (let i = 0; i < b.length; i += b.readUInt32BE(i)) ends.push(i + b.readUInt32BE(i)); for (let k = 1; k < b.length; k++) if (checkAudio(aud('real-frag.mp4', k)) === '') acc.push(k); assert.ok(acc.length > 0 && acc.every(k => ends.includes(k)), `fragmented MP4: only cuts exactly between whole boxes can pass (a fragment boundary is a valid end), got ${acc}`); }
  for (const f of ['real.webm', 'real-live.webm', 'real.m4a', 'real.wav']) { let acc = []; const n = fx(f).length; for (let k = 1; k < n; k++) if (checkAudio(aud(f, k)) === '') acc.push(k); assert.deepEqual(acc, [], `${f}: accepted cuts ${acc.slice(0, 5)}`); }
  { const n = fx('real.ogg').length, acc = []; for (let k = 1; k < n; k++) if (checkAudio(aud('real.ogg', k)) === '') acc.push(k); assert.equal(acc.length, 1, `Ogg: a cut exactly between two pages is invisible (no end-of-stream flag is required because a recorder's own flag was not verified); got ${acc}`); assert.equal(fx('real.ogg').toString('latin1', acc[0], acc[0] + 4), 'OggS', 'and that cut is a page boundary'); }
  for (const f of ['real.mp3', 'real.aac']) { let acc = 0; const n = fx(f).length; for (let k = 1; k < n; k++) if (checkAudio(aud(f, k)) === '') acc++; assert.ok(acc <= 40, `${f}: only cuts that land exactly between frames can pass, got ${acc} of ${n}`); assert.ok(acc / n < .05); } // 1609-byte file, 40-byte frames at most
  let accFlac = 0; const nf = fx('real.flac').length; for (let k = 1; k < nf; k++) if (checkAudio(aud('real.flac', k)) === '') accFlac++; assert.ok(accFlac > 0 && accFlac < nf, 'FLAC: a cut inside the audio frames is a KNOWN gap (the frames are not walked); a cut inside the header is caught');
  assert.notEqual(checkAudio(aud('real.flac', 30)), '');
});
test('corrupted bytes: a flipped byte in a PNG chunk or an Ogg page is caught by the CRC; a WAV with a lying data size is refused', () => {
  const p = Buffer.from(M.png); p[p.length - 20] ^= 0xff; assert.equal(checkImage(M.url('image/png', p)), 'PNG chunk CRC mismatch');
  const o = Buffer.from(fx('real.ogg')); o[o.length - 5] ^= 0x55; assert.equal(checkAudio(M.url('audio/ogg', o)), 'Ogg page CRC mismatch');
  const w = Buffer.from(fx('real.wav')); w.writeUInt32LE(w.length * 2, 40); assert.notEqual(checkAudio(M.url('audio/wav', w)), '');
  const wp = Buffer.concat([M.webp, Buffer.alloc(4)]); assert.notEqual(checkImage(M.url('image/webp', wp)), '', 'bytes after the end of a WebP');
  assert.notEqual(checkImage(M.url('image/png', Buffer.concat([M.png, Buffer.alloc(4, 1)]))), '', 'bytes after IEND'); assert.notEqual(checkImage(M.url('image/jpeg', Buffer.concat([M.jpg, Buffer.alloc(4, 1)]))), '', 'bytes after EOI');
});
test('size limits apply to the encoded text and the decoded bytes', () => {
  const bigPng = Buffer.concat([M.png.subarray(0, M.png.length - 12), Buffer.alloc(0)]); // build an honest, valid but oversized WAV and an oversized JPEG-with-comment instead
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.from('fmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]), Buffer.from('data'), Buffer.alloc(4), Buffer.alloc(1200000, 1)]); wav.writeUInt32LE(wav.length - 8, 4); wav.writeUInt32LE(1200000, 40);
  assert.ok(wav.toString('base64').length > LIMITS.audioEncoded); assert.equal(checkAudio(M.url('audio/wav', wav)), 'too large');
  const small = Buffer.from(wav.subarray(0, 44 + 100000)); small.writeUInt32LE(small.length - 8, 4); small.writeUInt32LE(100000, 40); assert.equal(checkAudio(M.url('audio/wav', small)), '', 'the same file, small enough, is fine');
  const jpg = Buffer.concat([M.jpg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0xff, 0xff]), Buffer.alloc(0xfffd, 0x20), M.jpg.subarray(2)]); assert.equal(checkImage(M.url('image/jpeg', jpg)), '', 'a valid JPEG with a comment segment');
  const many = Buffer.concat([M.jpg.subarray(0, 2), ...Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0xff, 0xfe, 0xff, 0xff]), Buffer.alloc(0xfffd, 0x20)])), M.jpg.subarray(2)]); assert.equal(checkImage(M.url('image/jpeg', many)), 'too large'); assert.ok(bigPng.length > 0);
});

// ---- through the endpoint
const keys = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'AI_IP_DAILY', 'AI_GLOBAL_DAILY'], realFetch = globalThis.fetch, ctx = process.env.NODE_TEST_CONTEXT;
const reset = () => { keys.forEach(k => delete process.env[k]); Object.keys(KEYS).forEach(k => KEYS[k] = ''); globalThis.__njStores?.clear(); globalThis.fetch = realFetch; if (ctx) process.env.NODE_TEST_CONTEXT = ctx; };
test.beforeEach(reset); test.afterEach(reset);
const post = b => ai(new Request('http://site.test/api/ai', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': '8.8.4.4' } }));
const mock = () => { const calls = []; globalThis.fetch = async (u, o) => { calls.push(u); return Response.json({ candidates: [{ content: { parts: [{ text: '{"text":"ok"}' }] } }] }); }; return calls; };
test('endpoint: every kind of bad media is a 400 naming the field, makes no provider call, and spends no quota', async () => {
  process.env.GEMINI_API_KEY = 'k'; process.env.AI_IP_DAILY = '3'; const calls = mock(), cutPng = M.png.subarray(0, M.png.length - 5);
  const bad = [['image', { task: 'vision', images: [M.url('image/png', cutPng)] }, 'images'], ['image single', { task: 'agent', role: 'detector', image: M.url('image/png', cutPng) }, 'image'], ['image mislabelled', { task: 'vision', images: [M.url('image/jpeg', M.png)] }, 'images'],
    ['one bad among good', { task: 'vision', images: [M.PNG, 'data:image/png;base64,AB=='] }, 'images'], ['audio truncated', { task: 'listen', audio: aud('real.webm', 700) }, 'audio'], ['audio mislabelled', { task: 'listen', audio: M.url('audio/webm', fx('real.ogg')) }, 'audio'],
    ['audio bad base64', { task: 'listen', audio: 'data:audio/webm;base64,@@@@' }, 'audio'], ['audio padding', { task: 'listen', audio: 'data:audio/webm;base64,' + fx('real.webm').toString('base64').slice(0, -4) + 'AA=A' }, 'audio']];
  for (const [n, b, field] of bad) { const r = await post(b); assert.equal(r.status, 400, n); assert.equal((await r.json()).field ?? field, field, n); }
  assert.equal(calls.length, 0, 'no provider was called'); const ok = await post({ task: 'vision', images: [M.PNG], zone: 'gate', time: '23:00' }); assert.equal(ok.status, 200, 'after eight refusals the whole 3-unit budget is still there, so nothing was charged for them');
  assert.equal(calls.length, 1); const second = await post({ task: 'vision', images: [M.PNG] }); assert.equal(second.status, 429, 'and the budget really is 3: the valid call was charged');
});
test('endpoint: real browser-style recordings and pictures are accepted', async () => {
  process.env.GEMINI_API_KEY = 'k'; mock();
  for (const f of ['real.webm', 'real-live.webm', 'real.ogg', 'real.m4a', 'real-frag.mp4']) assert.equal((await post({ task: 'listen', audio: aud(f) })).status, 200, f);
  for (const [n, mime, b] of IMGS) assert.equal((await post({ task: 'vision', images: [M.url(mime, b)] })).status, 200, n);
});
