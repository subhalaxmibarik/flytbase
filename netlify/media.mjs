// Strict checks on media sent to /api/ai, run before any quota is charged or provider is called.
// What this proves: the text is exact base64, the label matches the container, and the container is structurally intact (chunk/box/page sizes add up, CRCs match where the format has them).
// What it does NOT prove: that the audio can be decoded or contains speech, or that the picture shows anything. Nothing here decodes samples or pixels. A stream cut off at a clean page or cluster boundary, or inside a live WebM cluster of unknown size, cannot be told from a complete one.
// Every validator returns '' when fine, otherwise a short reason (used by tests, never sent to the client).
export const LIMITS = { imageEncoded: 450000, audioEncoded: 1500000, imageMin: 16, audioMin: 64 };
const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const DATA = /^data:([a-z]+\/[a-z0-9.+-]+)((?:;[a-z0-9.-]+=[^;,]*)*);base64,([^,]*)$/;
/** -> { mime, params, bytes } or { error }. Lower-case MIME only, no whitespace in the payload, canonical padding (re-encoding must give the same text, which also rejects stray bits in the last character). */
export function parseDataUrl(u) {
  if (typeof u !== 'string') return { error: 'not a string' };
  const m = DATA.exec(u); if (!m) return { error: 'not a base64 data URL' };
  const p = m[3]; if (!p) return { error: 'empty payload' }; if (p.length % 4 || !B64.test(p)) return { error: 'invalid base64' };
  const bytes = Buffer.from(p, 'base64'); if (!bytes.length) return { error: 'empty payload' }; if (bytes.toString('base64') !== p) return { error: 'non-canonical base64' };
  return { mime: m[1], params: m[2], bytes };
}
// ---- images
const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b, s, e) => { let c = 0xffffffff; for (let i = s; i < e; i++) c = CRCT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function checkPng(b) {
  if (b.length < 45 || b.compare(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 0, 8, 0, 8) !== 0) return 'not a PNG'; // 8 signature + IHDR(25) + IEND(12)
  let i = 8, first = true, idat = false;
  while (i < b.length) {
    if (i + 12 > b.length) return 'truncated PNG chunk'; const len = b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8), end = i + 12 + len;
    if (len > 0x7fffffff || end > b.length) return 'truncated PNG chunk';
    if (b.readUInt32BE(end - 4) !== crc32(b, i + 4, end - 4)) return 'PNG chunk CRC mismatch';
    if (first) { if (type !== 'IHDR' || len !== 13 || !b.readUInt32BE(i + 8) || !b.readUInt32BE(i + 12)) return 'bad PNG header'; first = false; }
    if (type === 'IDAT') idat = true;
    if (type === 'IEND') return end === b.length && idat && len === 0 ? '' : 'PNG data after IEND or no image data';
    i = end;
  }
  return 'PNG has no IEND';
}
export function checkJpeg(b) {
  if (b.length < 20 || b[0] !== 0xff || b[1] !== 0xd8) return 'not a JPEG';
  let i = 2, sof = false, scan = false;
  while (i < b.length) {
    if (b[i] !== 0xff) return 'bad JPEG marker'; while (b[i] === 0xff && i < b.length) i++; if (i >= b.length) return 'truncated JPEG'; const m = b[i++];
    if (m === 0xd9) return scan && i === b.length ? '' : scan ? 'data after JPEG end' : 'JPEG ends before any scan';
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
    if (i + 2 > b.length) return 'truncated JPEG'; const L = b.readUInt16BE(i); if (L < 2 || i + L > b.length) return 'truncated JPEG segment';
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { if (L < 8 || !b.readUInt16BE(i + 3) || !b.readUInt16BE(i + 5) || !b[i + 7]) return 'bad JPEG frame header'; sof = true; }
    i += L;
    if (m === 0xda) { if (!sof) return 'JPEG scan before frame header'; scan = true; // entropy-coded data: skip to the next real marker
      while (i < b.length) { if (b[i] === 0xff && i + 1 < b.length && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7) && b[i + 1] !== 0xff) break; i++; }
      if (i >= b.length) return 'truncated JPEG (no end marker)'; }
  }
  return 'truncated JPEG';
}
export function checkWebp(b) {
  if (b.length < 20 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return 'not a WebP';
  if (b.readUInt32LE(4) + 8 !== b.length) return 'WebP size field does not match the data (truncated or padded)';
  if (b.length & 1) return 'WebP length is odd (every chunk is padded to an even size)';
  let i = 12, first = true, image = false;
  while (i < b.length) {
    if (i + 8 > b.length) return 'truncated WebP chunk'; const t = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4), e = i + 8 + n;
    if (!/^[ -~]{4}$/.test(t)) return 'bad WebP chunk id'; if (e > b.length) return 'truncated WebP chunk'; if (e + (n & 1) > b.length) return 'WebP chunk padding missing';
    if (first && !['VP8 ', 'VP8L', 'VP8X'].includes(t)) return 'bad first WebP chunk'; first = false;
    if (t === 'VP8 ') { // key frame tag (bit 0 clear), a first partition that fits in the chunk, start code, non-zero size
      if (n < 10 || b[i + 11] !== 0x9d || b[i + 12] !== 0x01 || b[i + 13] !== 0x2a || (b[i + 8] & 1)) return 'bad VP8 frame';
      const part = (b[i + 8] | b[i + 9] << 8 | b[i + 10] << 16) >>> 5; if (!part || part > n - 10) return 'VP8 first partition does not fit its chunk';
      if (!(b.readUInt16LE(i + 14) & 0x3fff) || !(b.readUInt16LE(i + 16) & 0x3fff)) return 'VP8 frame has zero size'; image = true;
    }
    if (t === 'VP8L') { if (n < 5 || b[i + 8] !== 0x2f) return 'bad VP8L frame'; if (b[i + 12] >> 5) return 'bad VP8L version'; image = true; }
    if (t === 'ANMF') image = true;
    i = e + (n & 1);
  }
  return image ? '' : 'WebP has no image data';
}
export const IMAGE = { jpeg: checkJpeg, png: checkPng, webp: checkWebp };
/** A data URL that must be a JPEG, PNG or WebP picture whose label matches its bytes. */
export function checkImage(u) {
  const d = parseDataUrl(u); if (d.error) return d.error; const kind = d.mime.startsWith('image/') ? d.mime.slice(6) : ''; if (!IMAGE[kind] || d.params) return 'unsupported image type';
  if (u.length > LIMITS.imageEncoded) return 'too large'; if (d.bytes.length < LIMITS.imageMin) return 'too small'; return IMAGE[kind](d.bytes);
}
// ---- audio
function vint(b, i, id) { // EBML: element IDs keep their length-marker bits, sizes drop them. -> [value|null (unknown), length] or null
  if (i >= b.length) return null; let n = 1, m = 0x80; while (n <= 8 && !(b[i] & m)) { n++; m >>= 1; } if (n > (id ? 4 : 8) || i + n > b.length) return null;
  let v = id ? b[i] : b[i] & (m - 1), allOnes = !id && (b[i] & (m - 1)) === m - 1; for (let k = 1; k < n; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 255) allOnes = false; }
  return [allOnes ? null : v, n];
}
function ebmlKids(b, s, e, stop) { // list the elements in [s,e); stops (ok) at an unknown-size element, fails if a sized element overruns
  const out = []; let i = s;
  while (i < e) { const id = vint(b, i, true); if (!id) return { error: 'bad EBML id' }; const sz = vint(b, i + id[1], false); if (!sz) return { error: 'bad EBML size' }; const h = i + id[1] + sz[1];
    if (sz[0] === null) { out.push({ id: id[0], s: h, e: e, unknown: true }); return { kids: out }; }
    if (h + sz[0] > e) return { error: 'truncated EBML element' }; out.push({ id: id[0], s: h, e: h + sz[0] }); i = h + sz[0]; }
  return { kids: out };
}
export function checkWebm(b) {
  if (b.length < 32 || b.readUInt32BE(0) !== 0x1a45dfa3) return 'not WebM';
  const top = ebmlKids(b, 0, b.length); if (top.error) return top.error; const [hdr, seg] = top.kids; if (!hdr || hdr.id !== 0x1a45dfa3 || !seg || seg.id !== 0x18538067) return 'no EBML header and Segment';
  const h = ebmlKids(b, hdr.s, hdr.e); if (h.error) return h.error; const dt = h.kids.find(k => k.id === 0x4282); if (!dt || !['webm', 'matroska'].includes(b.toString('latin1', dt.s, dt.e))) return 'bad DocType';
  const ch = ebmlKids(b, seg.s, seg.e); if (ch.error) return ch.error; const tracks = ch.kids.find(k => k.id === 0x1654ae6b); if (!tracks) return 'no Tracks'; if (!ch.kids.some(k => k.id === 0x1f43b675)) return 'no audio data (Cluster)';
  const te = ebmlKids(b, tracks.s, tracks.e); if (te.error) return te.error; let audio = false;
  for (const t of te.kids.filter(k => k.id === 0xae)) { const f = ebmlKids(b, t.s, t.e); if (f.error) return f.error; const ty = f.kids.find(k => k.id === 0x83); if (ty && ty.e - ty.s === 1 && b[ty.s] === 2) audio = true; }
  return audio ? '' : 'no audio track';
}
const OGGCRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; t[n] = c >>> 0; } return t; })();
export function checkOgg(b) {
  let i = 0, pages = 0, seq = -1, serial = null;
  while (i < b.length) {
    if (i + 27 > b.length || b.toString('latin1', i, i + 4) !== 'OggS' || b[i + 4] !== 0) return 'bad Ogg page'; const ns = b[i + 26]; if (i + 27 + ns > b.length) return 'truncated Ogg page';
    let body = 0; for (let k = 0; k < ns; k++) body += b[i + 27 + k]; const end = i + 27 + ns + body; if (end > b.length) return 'truncated Ogg page';
    const want = b.readUInt32LE(i + 22); let c = 0; for (let k = i; k < end; k++) c = ((c << 8) ^ OGGCRC[((c >>> 24) ^ (k >= i + 22 && k < i + 26 ? 0 : b[k])) & 255]) >>> 0; if (c !== want) return 'Ogg page CRC mismatch';
    const sn = b.readUInt32LE(i + 14), sq = b.readUInt32LE(i + 18);
    if (!pages) { const p = b.toString('latin1', i + 27 + ns, i + 27 + ns + 8); if (!(b[i + 5] & 2) || !(p === 'OpusHead' || /^\x01vorbis|^\x7fFLAC|^Speex/.test(p))) return 'Ogg stream is not Opus/Vorbis/FLAC/Speex'; serial = sn; } else if (sn !== serial || sq !== seq + 1) return 'Ogg pages out of order';
    seq = sq; pages++; i = end;
  }
  return pages >= 2 ? '' : 'Ogg stream too short';
}
/** Child boxes of b[s..e). They must tile the range exactly; returns [{t, s, e}] (s = start of the body) or a string. */
function boxes(b, s, e) {
  const out = []; let i = s; while (i < e) { if (i + 8 > e) return 'truncated MP4 box'; const sz = b.readUInt32BE(i), t = b.toString('latin1', i + 4, i + 8); if (!/^[ -~]{4}$/.test(t)) return 'bad MP4 box type'; if (sz < 8 || sz === 1 || i + sz > e) return 'MP4 box size does not fit its parent'; out.push({ t, s: i + 8, e: i + sz }); i += sz; }
  return out;
}
export function checkMp4(b) {
  // top level: boxes tile the file exactly (a size of 0 means "to the end", a size of 1 a 64-bit size), ftyp first
  let i = 0; const top = [];
  while (i < b.length) { if (i + 8 > b.length) return 'truncated MP4 box'; let sz = b.readUInt32BE(i), h = 8; const t = b.toString('latin1', i + 4, i + 8); if (!/^[ -~]{4}$/.test(t)) return 'bad MP4 box type';
    if (sz === 1) { if (i + 16 > b.length) return 'truncated MP4 box'; const big = b.readBigUInt64BE(i + 8); if (big < 16n || big > BigInt(b.length)) return 'bad MP4 box size'; sz = Number(big); h = 16; } else if (sz === 0) sz = b.length - i;
    if (sz < h || i + sz > b.length) return 'truncated MP4 box'; if (!top.length && (t !== 'ftyp' || sz < 16)) return 'MP4 does not start with a valid ftyp'; top.push({ t, s: i + h, e: i + sz }); i += sz; }
  const moov = top.find(x => x.t === 'moov'); if (!moov || !top.some(x => x.t === 'mdat' && x.e > x.s)) return 'MP4 lacks moov or media data';
  // the audio track is read from the moov box itself (moov > trak > mdia > hdlr, handler "soun"), never searched for in the file's bytes
  const kids = boxes(b, moov.s, moov.e); if (typeof kids === 'string') return kids;
  for (const trak of kids.filter(x => x.t === 'trak')) { const tk = boxes(b, trak.s, trak.e); if (typeof tk === 'string') return tk; const mdia = tk.find(x => x.t === 'mdia'); if (!mdia) continue;
    const md = boxes(b, mdia.s, mdia.e); if (typeof md === 'string') return md; const hd = md.find(x => x.t === 'hdlr'); if (hd && hd.e - hd.s >= 12 && b.toString('latin1', hd.s + 8, hd.s + 12) === 'soun') return ''; }
  return 'MP4 has no audio track';
}
const BR = { '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256] };
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
function mp3Frame(b, i) { // -> frame length or 0
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return 0; const v = (b[i + 1] >> 3) & 3, l = (b[i + 1] >> 1) & 3, bi = b[i + 2] >> 4, si = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (v === 1 || !l || bi === 0 || bi === 15 || si === 3) return 0; const layer = 4 - l, mp = v === 3 ? 1 : 2, br = (BR[`${mp}-${layer}`] || BR[`2-${layer === 1 ? 1 : 3}`])[bi] * 1000, sr = SR[v][si];
  return layer === 1 ? (Math.floor(12 * br / sr) + pad) * 4 : Math.floor((layer === 3 && mp === 2 ? 72 : 144) * br / sr) + pad;
}
export function checkMp3(b) { // every frame must chain to the end of the file (an ID3v1 or APE tag may follow); a cut inside a frame is rejected, a cut exactly between frames cannot be seen
  let i = 0; if (b.toString('latin1', 0, 3) === 'ID3') { if (b.length < 10) return 'truncated ID3'; i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127)); if (i > b.length) return 'truncated ID3'; }
  let ok = 0; while (i < b.length) { if (b.length - i >= 128 && b.toString('latin1', i, i + 3) === 'TAG' && b.length - i === 128) break; if (b.toString('latin1', i, i + 8) === 'APETAGEX') break; const n = mp3Frame(b, i); if (!n) return ok ? 'MP3 frame chain broken' : 'no valid MP3 frames'; if (i + n > b.length) return 'truncated MP3 frame'; ok++; i += n; }
  return ok >= 2 ? '' : 'MP3 too short';
}
export function checkAdts(b) { // same rule as MP3: all frames chain exactly to the end
  let i = 0, ok = 0; while (i < b.length) { if (i + 7 > b.length || b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0 || ((b[i + 2] >> 2) & 15) > 12) return ok ? 'AAC frame chain broken' : 'no valid AAC frames';
    const n = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5); if (n < 7) return 'bad AAC frame'; if (i + n > b.length) return 'truncated AAC frame'; ok++; i += n; }
  return ok >= 2 ? '' : 'AAC too short';
}
const WAV_TAGS = new Set([1, 2, 3, 6, 7, 0x11, 0x31, 0x55, 0xfffe]); // PCM, MS ADPCM, float, A-law, mu-law, IMA ADPCM, GSM, MP3, extensible
export function checkWav(b) {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return 'not WAV';
  if (b.readUInt32LE(4) + 8 !== b.length) return 'WAV size field does not match the data (truncated or padded)'; // streamed WAVs with 0xFFFFFFFF sizes are refused on purpose
  let i = 12, fmt = null, data = false;
  while (i < b.length) {
    if (i + 8 > b.length) return 'truncated WAV chunk'; const t = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4), e = i + 8 + n;
    if (!/^[ -~]{4}$/.test(t)) return 'bad WAV chunk id'; if (e > b.length) return 'truncated WAV chunk'; if (e + (n & 1) > b.length) return 'WAV chunk padding missing';
    if (t === 'fmt ') {
      if (n < 16) return 'bad WAV fmt'; const tag = b.readUInt16LE(i + 8), ch = b.readUInt16LE(i + 10), sr = b.readUInt32LE(i + 12), br = b.readUInt32LE(i + 16), al = b.readUInt16LE(i + 20), bits = b.readUInt16LE(i + 22);
      if (!WAV_TAGS.has(tag) || ch < 1 || ch > 32 || sr < 1 || sr > 768000) return 'bad WAV fmt';
      if ([1, 3, 6, 7, 0xfffe].includes(tag)) { if (tag === 1 && ![8, 16, 24, 32].includes(bits) || tag === 3 && ![32, 64].includes(bits) || (tag === 6 || tag === 7) && bits !== 8 || !bits || bits > 64) return 'bad WAV sample size'; if (al !== ch * Math.ceil(bits / 8) || br !== sr * al) return 'WAV fmt numbers disagree'; }
      fmt = { al, pcm: [1, 3, 6, 7, 0xfffe].includes(tag) };
    }
    if (t === 'data') { if (!fmt) return 'WAV data before fmt'; if (!n) return 'WAV has no samples'; if (fmt.pcm && n % fmt.al) return 'WAV data is not a whole number of samples'; data = true; }
    i = e + (n & 1);
  }
  return fmt && data ? '' : data ? 'WAV has no fmt' : 'WAV has no data';
}
export function checkFlac(b) { // metadata blocks must end inside the data and a frame sync must follow; frames themselves are not walked, so a cut inside the audio frames is NOT detected
  if (b.length < 42 || b.toString('latin1', 0, 4) !== 'fLaC' || (b[4] & 127) !== 0 || b.readUIntBE(5, 3) !== 34 || (b.readUInt32BE(18) >>> 12) === 0) return 'not FLAC';
  let i = 4, last = false; while (!last) { if (i + 4 > b.length) return 'truncated FLAC metadata'; last = !!(b[i] & 128); const e = i + 4 + b.readUIntBE(i + 1, 3); if (e > b.length) return 'truncated FLAC metadata'; i = e; }
  return i + 2 <= b.length && b[i] === 0xff && (b[i + 1] & 0xfe) === 0xf8 ? '' : 'FLAC has no audio frame';
}
const AUDIO = { webm: [checkWebm], ogg: [checkOgg], opus: [checkOgg], mpeg: [checkMp3], mp3: [checkMp3], mp4: [checkMp4], m4a: [checkMp4], 'x-m4a': [checkMp4], '3gpp': [checkMp4], aac: [checkAdts], wav: [checkWav], 'x-wav': [checkWav], wave: [checkWav], flac: [checkFlac] };
/** A data URL whose label is a supported audio type and whose bytes are a structurally intact file of that type. Not a decode. */
export function checkAudio(u) {
  const d = parseDataUrl(u); if (d.error) return d.error; const sub = d.mime.startsWith('audio/') ? d.mime.slice(6) : ''; if (!AUDIO[sub]) return 'unsupported audio type';
  if (!/^(;codecs=[a-z0-9.,"+ -]+)?$/.test(d.params)) return 'unsupported MIME parameter'; if (u.length > LIMITS.audioEncoded) return 'too large'; if (d.bytes.length < LIMITS.audioMin) return 'too small';
  return AUDIO[sub][0](d.bytes);
}
