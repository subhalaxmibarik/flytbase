// Run one model over one split in the given modes and save the raw detections (score >= 0.1) for scripts/select-thermal.mjs. No scoring happens here.
//   node scripts/infer-cache.mjs <manifest-dir> <model.onnx> <val|test> <native,invert,tile2,tile3> [tag]
// The model's input size comes from its name (tiny and nano 416, others 640), as in the app. Output: <manifest-dir>/x-<model>-<split>.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { ort, sharp, invert, detect, detectTiles } from './lib/thermal-lib.mjs';
const [DIR, MODEL, SPLIT, MODES] = process.argv.slice(2); if (!MODES) { console.error('usage: node scripts/infer-cache.mjs <manifest-dir> <model.onnx> <val|test> <native,invert,tile2,tile3>'); process.exit(1); }
const name = MODEL.split('/').pop().replace('.onnx', ''), size = /tiny|nano/.test(name) ? 416 : 640, file = `${DIR}/x-${name}-${SPLIT}.json`, modes = MODES.split(',');
const items = JSON.parse(readFileSync(`${DIR}/${SPLIT}.json`, 'utf8')), sess = await ort.InferenceSession.create(MODEL), out = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { model: name, size, split: SPLIT, ms: {} };
for (const mode of modes) {
  if (out[mode]) { console.error(`${name} ${SPLIT} ${mode}: cached`); continue; }
  const t0 = performance.now(), res = [];
  for (const it of items) {
    const { data, info } = await sharp(it.file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), inv = invert(data);
    res.push(mode === 'native' ? await detect(sess, size, data, info.width, info.height) : mode === 'invert' ? await detect(sess, size, inv, info.width, info.height)
      : mode === 'tile2' ? await detectTiles(sess, size, inv, info.width, info.height, 2, .6) : await detectTiles(sess, size, inv, info.width, info.height, 3, .4));
  }
  out[mode] = res; out.ms[mode] = +((performance.now() - t0) / items.length).toFixed(1); writeFileSync(file, JSON.stringify(out)); console.error(`${name} ${SPLIT} ${mode}: ${items.length} pictures, ${out.ms[mode]} ms per picture`);
}
