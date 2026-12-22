// Builds the manifests the held-out evaluation reads, from a local clone of the HIT-UAV dataset (CC BY 4.0, Suo Jiashun).
//   git clone --depth 1 https://github.com/suojiashun/HIT-UAV-Infrared-Thermal-Dataset <dir>        (not part of this repo)
//   node scripts/make-heldout-manifest.mjs <dir> <out-dir>        -> <out-dir>/val.json, <out-dir>/test.json
// Splits are the dataset's own (train 2029, val 290, test 579 pictures); nothing here re-splits them.
// "polarity" is derived from the LABELS, never from the pixels alone: the mean of (person-box brightness minus brightness of an 8 px ring around the box), over the picture's people.
//   > 0  white-hot-looking (people brighter than the ground) | < 0  black-hot-looking (people darker than the ground) | no people: "none"
// It describes the scene as labelled. A sunlit-ground picture from a white-hot camera also lands in "black-hot-looking", so treat it as a stratum, not as camera metadata.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
const [root, out] = process.argv.slice(2); if (!root || !out) { console.error('usage: make-heldout-manifest.mjs <dataset-dir> <out-dir>'); process.exit(1); }
const NAMES = { 0: 'person', 1: 'car', 2: 'bike', 3: 'car', 4: 'dontcare' }; // OtherVehicle is scored with Car; DontCare boxes are ignored when scoring
mkdirSync(out, { recursive: true });
for (const split of ['val', 'test']) {
  const J = JSON.parse(readFileSync(`${root}/normal_json/annotations/${split}.json`, 'utf8')), by = new Map(J.images.map(i => [i.id, { ...i, boxes: [] }]));
  for (const a of J.annotation) by.get(a.image_id)?.boxes.push({ c: NAMES[a.category_id], b: a.bbox });
  const items = [];
  for (const im of by.values()) {
    const file = `${root}/normal_xml/JPEGImages/${im.filename}`, { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true }), W = info.width, H = info.height, diffs = [];
    for (const { c, b: [x, y, w, h] } of im.boxes) { if (c !== 'person') continue;
      const m = (x0, y0, x1, y1) => { let s = 0, n = 0; for (let j = Math.max(0, y0); j < Math.min(H, y1); j++) for (let i = Math.max(0, x0); i < Math.min(W, x1); i++) { s += data[j * W + i]; n++; } return [s, n]; };
      const [si, ni] = m(x, y, x + w, y + h), [so, no] = m(x - 8, y - 8, x + w + 8, y + h + 8); if (ni && no > ni) diffs.push(si / ni - (so - si) / (no - ni)); }
    const contrast = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
    const [lead, alt] = im.filename.split('_');
    items.push({ file, name: im.filename, alt: +alt, lead, polarity: contrast === null ? 'none' : contrast > 0 ? 'white-hot' : 'black-hot', contrast, boxes: im.boxes });
  }
  writeFileSync(`${out}/${split}.json`, JSON.stringify(items)); console.log(split, items.length, 'pictures', JSON.stringify(items.reduce((o, i) => (o[i.polarity] = (o[i.polarity] || 0) + 1, o), {})));
}
