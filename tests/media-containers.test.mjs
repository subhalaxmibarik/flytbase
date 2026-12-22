// Phase G.1: container edge cases for WebP, WAV and MP4. Each "rejected" case was ACCEPTED by the Phase G validator (reproduced by hand-built files);
// the controls prove the same builders still produce accepted files, so a rejection is about the one thing that was broken.
// Structural validity is NOT decodability: nothing here decodes a sample or a pixel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkWebp, checkWav, checkMp4, checkImage, checkAudio } from '../netlify/media.mjs';
import { wav, mp4, webp, webpLossless, url } from './media.mjs';

const le32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, be32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (t, p, pad = true) => Buffer.concat([Buffer.from(t, 'latin1'), le32(p.length), p, pad && p.length & 1 ? Buffer.from([0]) : Buffer.alloc(0)]);
const riff = (form, body, size) => Buffer.concat([Buffer.from('RIFF'), le32(size ?? body.length + 4), Buffer.from(form), body]);
const bad = (r, re, why) => { assert.ok(r, `${why}: was accepted`); if (re) assert.match(r, re, why); };

// ---------- WebP ----------
const vp8l = Buffer.concat([Buffer.from([0x2f, 0, 0, 0, 0]), Buffer.alloc(8, 7)]); // 13 bytes: an odd-sized chunk
const vp8 = (tag = [0x10, 0x02, 0], dims = [0x10, 0, 0x10, 0]) => chunk('VP8 ', Buffer.concat([Buffer.from([...tag, 0x9d, 0x01, 0x2a, ...dims]), Buffer.alloc(30, 1)]));
test('WebP controls: real lossy and lossless files, an odd-sized chunk with valid padding, a lossy chunk', () => {
  assert.equal(checkWebp(webp), ''); assert.equal(checkWebp(webpLossless), ''); assert.equal(checkWebp(riff('WEBP', chunk('VP8L', vp8l))), ''); assert.equal(checkWebp(riff('WEBP', vp8())), '');
  assert.equal(checkWebp(riff('WEBP', Buffer.concat([chunk('VP8L', vp8l), chunk('EXIF', Buffer.alloc(7, 1))]))), '', 'a well-formed odd metadata chunk after the image is fine');
});
test('WebP: a final odd-sized chunk with its padding byte missing is refused (and so is any odd-length file)', () => {
  bad(checkWebp(riff('WEBP', chunk('VP8L', vp8l, false))), /odd|padding/, 'missing pad'); bad(checkWebp(riff('WEBP', Buffer.concat([chunk('VP8L', vp8l, false), chunk('EXIF', Buffer.alloc(8))]))), /./, 'missing pad in the middle');
});
test('WebP: RIFF length too small, too large, bytes after the last chunk, junk that is not a chunk', () => {
  const ok = riff('WEBP', chunk('VP8L', vp8l)); bad(checkWebp(riff('WEBP', chunk('VP8L', vp8l), 20)), /size field/, 'small'); bad(checkWebp(riff('WEBP', chunk('VP8L', vp8l), 4000)), /size field/, 'large');
  bad(checkWebp(Buffer.concat([ok, Buffer.from('trailing')])), /size field/, 'bytes after the declared end');
  bad(checkWebp(riff('WEBP', Buffer.concat([chunk('VP8L', vp8l), Buffer.from('\x01\x02\x03\x04\x05\x00\x00\x00abcdefgh', 'latin1')]))), /chunk id/, 'binary junk inside the declared size');
  bad(checkWebp(riff('WEBP', Buffer.concat([chunk('VP8L', vp8l), chunk('\x01\x02\x03\x04', Buffer.alloc(4))]))), /chunk id/, 'non-ASCII FourCC');
});
test('WebP: truncated or inconsistent image chunks (a chunk longer than the file, a VP8 partition larger than its chunk, zero size, bad VP8L version)', () => {
  const ok = riff('WEBP', chunk('VP8L', vp8l)); bad(checkWebp(ok.subarray(0, ok.length - 6)), /size field/, 'cut'); 
  const lie = riff('WEBP', chunk('VP8L', vp8l)); lie.writeUInt32LE(900, 16); bad(checkWebp(lie), /truncated/, 'chunk size larger than the file');
  bad(checkWebp(riff('WEBP', vp8([0x10, 0xff, 0xff]))), /partition/, 'partition bigger than the chunk'); bad(checkWebp(riff('WEBP', vp8([0x10, 0x02, 0], [0, 0, 0, 0]))), /zero size/, 'zero width and height');
  bad(checkWebp(riff('WEBP', vp8([0x11, 0x02, 0]))), /bad VP8/, 'inter-frame tag'); bad(checkWebp(riff('WEBP', chunk('VP8L', Buffer.concat([Buffer.from([0x2f, 0, 0, 0, 0xe0]), Buffer.alloc(8, 7)])))), /version/, 'VP8L version bits');
  bad(checkWebp(riff('WEBP', chunk('VP8X', Buffer.alloc(10)))), /no image/, 'VP8X with no image chunk');
});

// ---------- WAV ----------
const fmt = (o = {}) => { const b = Buffer.alloc(16), sr = o.sr ?? 8000, bits = o.bits ?? 16, ba = o.ba ?? (o.ch ?? 1) * bits / 8; b.writeUInt16LE(o.tag ?? 1, 0); b.writeUInt16LE(o.ch ?? 1, 2); b.writeUInt32LE(sr, 4); b.writeUInt32LE(o.br ?? sr * ba, 8); b.writeUInt16LE(ba, 12); b.writeUInt16LE(bits, 14); return b; };
const pcm = Buffer.alloc(400, 3), W = (fm, dat, extra = Buffer.alloc(0), size) => riff('WAVE', Buffer.concat([chunk('fmt ', fm), dat, extra]), size);
test('WAV controls: the ffmpeg file, the builder, a hand-built file, a well-formed LIST chunk after data, odd-sized 8-bit data with its pad', () => {
  assert.equal(checkWav(readFileSync(new URL('./fixtures/media/real.wav', import.meta.url))), ''); assert.equal(checkWav(wav()), ''); assert.equal(checkWav(W(fmt(), chunk('data', pcm))), '');
  assert.equal(checkWav(W(fmt(), chunk('data', pcm), chunk('LIST', Buffer.from('INFOabcd')))), '');
  assert.equal(checkWav(W(fmt({ bits: 8 }), chunk('data', Buffer.alloc(401, 3)))), '', 'odd data size is whole samples at 8 bits and is padded');
});
test('WAV: RIFF size smaller or larger than the file, bytes after it, a data chunk larger than the file', () => {
  bad(checkWav(W(fmt(), chunk('data', pcm), Buffer.alloc(0), 100)), /size field/, 'RIFF smaller'); bad(checkWav(W(fmt(), chunk('data', pcm), Buffer.alloc(0), 9999)), /size field/, 'RIFF larger');
  bad(checkWav(Buffer.concat([W(fmt(), chunk('data', pcm)), Buffer.from('JUNKJUNKJUNK')])), /size field/, 'junk after the RIFF');
  const d = chunk('data', pcm); d.writeUInt32LE(5000, 4); bad(checkWav(W(fmt(), d)), /truncated/, 'data bigger than the file');
  const s = W(fmt(), chunk('data', pcm)); s.writeUInt32LE(0xffffffff, s.indexOf('data') + 4); bad(checkWav(s), /truncated/, 'streamed WAV with an unknown data size is refused on purpose');
});
test('WAV: junk inside the RIFF after data, odd-sized data without padding, a data chunk that is not whole samples', () => {
  bad(checkWav(W(fmt(), chunk('data', pcm), Buffer.from('\x00\x01garbage-bytes!', 'latin1'))), /chunk id/, 'binary junk where a chunk should start');
  bad(checkWav(riff('WAVE', Buffer.concat([chunk('fmt ', fmt({ bits: 8 })), chunk('data', Buffer.alloc(401, 3), false)]))), /padding/, 'missing pad on odd data');
  bad(checkWav(W(fmt(), chunk('data', Buffer.alloc(399, 3)))), /whole number of samples/, '16-bit data of odd length'); bad(checkWav(W(fmt(), chunk('data', Buffer.alloc(0)))), /no samples/, 'empty data');
});
test('WAV: missing, malformed or inconsistent fmt chunk, fmt after data', () => {
  bad(checkWav(riff('WAVE', Buffer.concat([chunk('junk', Buffer.alloc(16)), chunk('data', pcm)]))), /before fmt/, 'no fmt'); bad(checkWav(riff('WAVE', Buffer.concat([chunk('fmt ', Buffer.alloc(8, 1)), chunk('data', pcm)]))), /fmt/, 'short fmt');
  bad(checkWav(riff('WAVE', Buffer.concat([chunk('data', pcm), chunk('fmt ', fmt())]))), /before fmt/, 'fmt after data');
  bad(checkWav(W(fmt({ ch: 0 }), chunk('data', pcm))), /fmt/, 'zero channels'); bad(checkWav(W(fmt({ sr: 0 }), chunk('data', pcm))), /fmt/, 'zero sample rate'); bad(checkWav(W(fmt({ tag: 0x1234 }), chunk('data', pcm))), /fmt/, 'unknown format tag');
  bad(checkWav(W(fmt({ bits: 7 }), chunk('data', pcm))), /sample size/, '7-bit PCM'); bad(checkWav(W(fmt({ ba: 3 }), chunk('data', pcm))), /disagree/, 'block align'); bad(checkWav(W(fmt({ br: 1 }), chunk('data', pcm))), /disagree/, 'byte rate');
});

// ---------- MP4 ----------
const box = (t, p) => Buffer.concat([be32(8 + p.length), Buffer.from(t, 'latin1'), p]);
const hdlr = h => box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from(h), Buffer.alloc(13)])), moov = h => box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), box('trak', box('mdia', Buffer.concat([box('mdhd', Buffer.alloc(24)), hdlr(h)])))]));
const ftyp = box('ftyp', Buffer.from([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32])), mdat = n => box('mdat', Buffer.alloc(n, 5));
test('MP4 controls: the ffmpeg m4a and fragmented files, the builder, a hand-built audio file', () => {
  for (const f of ['real.m4a', 'real-frag.mp4']) assert.equal(checkMp4(readFileSync(new URL('./fixtures/media/' + f, import.meta.url))), '', f); assert.equal(checkMp4(mp4()), ''); assert.equal(checkMp4(Buffer.concat([ftyp, moov('soun'), mdat(200)])), '');
});
test('MP4: the audio track is read from the moov box, not found by searching the bytes: a video-only file with "soun" inside mdat is refused', () => {
  bad(checkMp4(Buffer.concat([ftyp, moov('vide'), box('mdat', Buffer.from('xxxxsounxxxx' + 'a'.repeat(200)))])), /no audio track/, 'video-only with soun in the payload');
  bad(checkMp4(Buffer.concat([ftyp, box('moov', Buffer.alloc(20)), box('mdat', Buffer.from('soun' + 'a'.repeat(200)))])), /./, 'moov with no tracks, soun in the payload');
});
test('MP4: declared lengths must hold at every level (children tile their parent, a 64-bit size at least 16, ftyp valid, media data present)', () => {
  bad(checkMp4(Buffer.concat([ftyp, box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), (() => { const t = box('trak', box('mdia', hdlr('soun'))); t.writeUInt32BE(9999, 0); return t; })()])), mdat(200)])), /does not fit/, 'child larger than moov');
  bad(checkMp4(Buffer.concat([ftyp, (() => { const m = moov('soun'); m.writeUInt32BE(m.length - 30, 0); return m; })(), mdat(300)])), /./, 'moov shorter than its children');
  bad(checkMp4(Buffer.concat([ftyp, moov('soun'), Buffer.concat([be32(1), Buffer.from('mdat'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 9]), Buffer.alloc(50)])])), /size/, 'largesize below 16');
  bad(checkMp4(Buffer.concat([box('ftyp', Buffer.alloc(2)), moov('soun'), mdat(200)])), /ftyp/, 'ftyp too small'); bad(checkMp4(Buffer.concat([ftyp, moov('soun'), mdat(0)])), /lacks/, 'empty mdat');
  bad(checkMp4(Buffer.concat([ftyp, moov('soun')])), /lacks/, 'no media data'); const ok = Buffer.concat([ftyp, moov('soun'), mdat(200)]); bad(checkMp4(ok.subarray(0, ok.length - 20)), /truncated/, 'cut inside mdat');
});

// ---------- what this does NOT prove ----------
test('structure is not decodability: files that pass every structural check but carry no real picture or sound are still accepted (documented limit)', () => {
  assert.equal(checkWav(W(fmt(), chunk('data', Buffer.alloc(400, 0x7f)))), '', 'a WAV of constant bytes is structurally valid');
  assert.equal(checkMp4(Buffer.concat([ftyp, moov('soun'), mdat(200)])), '', 'an MP4 whose mdat is filler is structurally valid');
  assert.equal(checkWebp(riff('WEBP', vp8())), '', 'a VP8 chunk of filler bytes is structurally valid');
});
test('the label must match the container: a valid WAV sent as audio/mp4, a valid MP4 sent as audio/wav, a WebP sent as image/png', () => {
  assert.ok(checkAudio(url('audio/mp4', wav()))); assert.ok(checkAudio(url('audio/wav', mp4()))); assert.ok(checkImage(url('image/png', webp)));
  assert.equal(checkAudio(url('audio/wav', wav())), ''); assert.equal(checkAudio(url('audio/mp4', mp4())), ''); assert.equal(checkImage(url('image/webp', webp)), '');
});
