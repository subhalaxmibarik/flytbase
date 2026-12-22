// Tiny but GENUINE media files for tests, built byte by byte (the endpoint checks structure, CRCs and sizes, not just labels).
// The three pictures were produced once with sharp from a 4x2 RGB buffer; every audio container is assembled here.
export const hexBuf = h => Buffer.from(h, 'hex');
export const png = hexBuf('89504e470d0a1a0a0000000d4948445200000004000000020802000000f0caea340000000970485973000003e8000003e801b57b526b000000224944415408996390b389aa98b6e5d2072e11390d06231bb780a894bc8aa69e690b0076260989678727740000000049454e44ae426082'), jpg = hexBuf('ffd8ffdb00430006040506050406060506070706080a100a0a09090a140e0f0c1017141818171416161a1d251f1a1b231c1616202c20232627292a29191f2d302d283025282928ffdb0043010707070a080a130a0a13281a161a2828282828282828282828282828282828282828282828282828282828282828282828282828282828282828282828282828ffc00011080002000403012200021101031101ffc4001500010100000000000000000000000000000004ffc4001e10000104020301000000000000000000000100020304052106111361ffc40014010100000000000000000000000000000003ffc4001911010002030000000000000000000000000100310371b1ffda000c03010002110311003f008b8ce3e964b054e4c8d4af6e48d9e4c74f13642d60d8682468764ebe94444b8e9dbd60153fffd9'), webp = hexBuf('524946464600000057454250565038203a000000b001009d012a0400020001402625900274010efe02ec00fede37e8269adfa21bf39b1315b61774ff8f8fb4bc99d93517e3ed20f411bc060f7000'), webpLossless = hexBuf('5249464644000000574542505650384c370000002f034000003f40906d339222dc1feb3884d946268318c2f9bf8e6310428234d4cd66e63ffe6e801a03400d020132b6a0c98b0211fd8f3100');
export const url = (mime, b) => `data:${mime};base64,${b.toString('base64')}`;
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, le32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, le16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
// EBML / WebM
const sz = n => n < 127 ? Buffer.from([0x80 | n]) : Buffer.from([0x40 | (n >> 8), n & 255]);
const el = (id, body) => Buffer.concat([hexBuf(id), sz(body.length), body]);
export function webm({ unknownCluster = false, audio = true } = {}) {
  const hdr = el('1a45dfa3', Buffer.concat([el('4282', Buffer.from('webm')), el('4287', Buffer.from([4]))]));
  const info = el('1549a966', el('2ad7b1', Buffer.from([0x0f, 0x42, 0x40])));
  const tracks = el('1654ae6b', el('ae', Buffer.concat([el('d7', Buffer.from([1])), el('83', Buffer.from([audio ? 2 : 1])), el('86', Buffer.from('A_OPUS'))])));
  const blocks = Buffer.concat([el('e7', Buffer.from([0])), el('a3', Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(60, 7)]))]);
  const cluster = unknownCluster ? Buffer.concat([hexBuf('1f43b675'), hexBuf('01ffffffffffffff'), blocks]) : el('1f43b675', blocks);
  return Buffer.concat([hdr, hexBuf('18538067'), hexBuf('01ffffffffffffff'), info, tracks, cluster]);
}
// Ogg / Opus
const OGGT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; t[n] = c >>> 0; } return t; })();
function oggPage(flags, seq, body, serial = 7) {
  const segs = []; let r = body.length; while (r >= 255) { segs.push(255); r -= 255; } segs.push(r);
  const h = Buffer.concat([Buffer.from('OggS'), Buffer.from([0, flags]), Buffer.alloc(8), le32(serial), le32(seq), Buffer.alloc(4), Buffer.from([segs.length]), Buffer.from(segs)]), page = Buffer.concat([h, body]);
  let c = 0; for (const x of page) c = ((c << 8) ^ OGGT[((c >>> 24) ^ x) & 255]) >>> 0; page.writeUInt32LE(c, 22); return page;
}
export const ogg = () => Buffer.concat([oggPage(2, 0, Buffer.concat([Buffer.from('OpusHead'), Buffer.from([1, 1, 0, 0]), le32(48000), Buffer.from([0, 0, 0])])), oggPage(0, 1, Buffer.concat([Buffer.from('OpusTags'), le32(0), le32(0)])), oggPage(4, 2, Buffer.alloc(80, 3))]);
export const wav = () => { const data = Buffer.alloc(200, 1), fmt = Buffer.concat([le16(1), le16(1), le32(8000), le32(16000), le16(2), le16(16)]); return Buffer.concat([Buffer.from('RIFF'), le32(4 + 8 + 16 + 8 + data.length), Buffer.from('WAVE'), Buffer.from('fmt '), le32(16), fmt, Buffer.from('data'), le32(data.length), data]); };
export const mp3 = (frames = 4) => Buffer.concat(Array.from({ length: frames }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)]))); // MPEG1 layer III 128 kbps 44.1 kHz = 417 bytes
export const aac = (frames = 4) => Buffer.concat(Array.from({ length: frames }, () => { const n = 40, h = Buffer.from([0xff, 0xf1, 0x50, 0x80 | (n >> 11), (n >> 3) & 255, ((n & 7) << 5) | 0x1f, 0xfc]); return Buffer.concat([h, Buffer.alloc(n - 7, 5)]); }));
const box = (t, body) => Buffer.concat([u32(8 + body.length), Buffer.from(t), body]);
export const mp4 = () => Buffer.concat([box('ftyp', Buffer.concat([Buffer.from('M4A '), u32(0), Buffer.from('M4A isom')])), box('moov', box('trak', box('mdia', box('hdlr', Buffer.concat([u32(0), u32(0), Buffer.from('soun'), Buffer.alloc(12)]))))), box('mdat', Buffer.alloc(100, 9))]);
export const flac = () => Buffer.concat([Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), Buffer.from([0x10, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0, 0, 0, 0, 0]), Buffer.alloc(16, 1), Buffer.from([0xff, 0xf8]), Buffer.alloc(60, 2)]);
export const PNG = url('image/png', png), JPG = url('image/jpeg', jpg), WEBP = url('image/webp', webp);
export const WEBM = url('audio/webm', webm()), WEBM_OPUS = url('audio/webm;codecs=opus', webm());
