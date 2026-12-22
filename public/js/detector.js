// Object detection in the browser: YOLOX-tiny (Apache-2.0) on onnxruntime-web (WASM, one thread).
// Model, runtime and weights are all served from this site. No API key, no third-party CDN, nothing leaves the device.
// Measured on this footage (scripts/eval-detector.mjs, scripts/eval-thermal.mjs): good on people and cars seen from the side, weak on top-down cars.
// Thermal: grey pictures are inverted first, which moved person recall on the 20 labelled night stills from 6% to 48% (docs/EVALUATION.md). Still weak at 80 m.
import { scaleFor, letterbox, postprocess, applyPolarity, isGreyscale, invertRGB, betterOf, INPUT } from '../engine/yolox.js';
export const MODEL = { name: 'YOLOX-tiny', file: 'models/yolox_tiny.onnx', mb: 20, runtime: 'onnxruntime-web (WASM)' };
export const state = { status: 'idle', error: '', ms: null }; // idle | loading | ready | failed
let ort, sess, loading, canvas;
const listeners = new Set(); export const onState = f => (listeners.add(f), () => listeners.delete(f)); const set = (s, e = '') => { state.status = s; state.error = e; listeners.forEach(f => f(state)); };
/** Load once, on first use. A failure is remembered so the page can say so and fall back. */
export function load() {
  return loading ||= (async () => {
    set('loading');
    ort = await import('../vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href; ort.env.wasm.numThreads = 1; // one thread: no cross-origin isolation headers needed
    sess = await ort.InferenceSession.create(new URL('../' + MODEL.file, import.meta.url).href, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    set('ready');
  })().catch(e => { set('failed', e?.message || String(e)); loading = null; throw e; });
}
/** Detect in an <img>, <video> or <canvas>. Returns boxes as fractions of the picture, each with its measured score. */
export async function detect(source, { score = .3, polarity = 'auto' } = {}) {
  await load();
  const w = source.videoWidth || source.naturalWidth || source.width, h = source.videoHeight || source.naturalHeight || source.height; if (!w || !h) throw new Error('Picture not ready');
  const { rw, rh } = scaleFor(w, h); canvas ||= document.createElement('canvas'); canvas.width = rw; canvas.height = rh;
  const g = canvas.getContext('2d', { willReadFrequently: true }); g.drawImage(source, 0, 0, rw, rh);
  const px = g.getImageData(0, 0, rw, rh).data, run = async data => postprocess((await sess.run({ images: new ort.Tensor('float32', letterbox(data, rw, rh), [1, 3, INPUT, INPUT]) })).output.data, w, h, { score });
  const t0 = performance.now(); let boxes, inverted = false, tries = 1;
  if (polarity === 'auto' && isGreyscale(px)) { // a grey picture may be white-hot or black-hot, and nothing in the pixels says which: read it both ways and keep the better one (experimental)
    const both = betterOf(await run(px), await run(invertRGB(px.slice()))); boxes = both.boxes; inverted = both.inverted; tries = 2;
  } else { inverted = applyPolarity(px, polarity); boxes = await run(px); } // 'invert' forces the older rule, 'off' leaves the picture alone
  return { boxes, ms: Math.round(performance.now() - t0), w, h, score, inverted, tries };
}
