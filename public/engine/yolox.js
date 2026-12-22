// YOLOX-nano pre- and post-processing. Pure functions, so the same code runs in the browser and in Node tests.
// Model: YOLOX-nano (Megvii, Apache-2.0), COCO classes, 416x416 input, raw (undecoded) output of shape [1, 3549, 85].
// Follows the official demo: BGR, 0..255, letterbox padded with 114 at the bottom and right, grid decode, then NMS.
export const INPUT = 416, STRIDES = [8, 16, 32], NC = 80;
/** COCO classes this watch cares about. Everything else is dropped. Birds are left out on purpose: on thermal frames the model reports birds that are not there. */
export const KEEP = { 0: 'Person', 1: 'Bicycle', 2: 'Car', 3: 'Motorcycle', 5: 'Bus', 7: 'Truck', 15: 'Cat', 16: 'Dog', 17: 'Horse', 18: 'Sheep', 19: 'Cow' };
export const ANCHORS = STRIDES.reduce((n, s) => n + (INPUT / s) ** 2, 0); // 3549

/** Size to resize a w x h picture to so it fits the square input without distortion. */
export const scaleFor = (w, h, size = INPUT) => { const r = Math.min(size / h, size / w); return { r, rw: Math.floor(w * r), rh: Math.floor(h * r) }; };

/** RGBA pixels (already resized to rw x rh) -> CHW float tensor, BGR order, padded with 114. */
export function letterbox(rgba, rw, rh, size = INPUT) {
  const S = size * size, out = new Float32Array(3 * S).fill(114);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const i = (y * rw + x) * 4, o = y * size + x; out[o] = rgba[i + 2]; out[S + o] = rgba[i + 1]; out[2 * S + o] = rgba[i]; }
  return out;
}

/** Raw network output -> candidate boxes in letterboxed pixels. One candidate per anchor that clears the score threshold. */
export function decode(out, { size = INPUT, score = .3, keep = KEEP } = {}) {
  const cands = []; let i = 0;
  for (const stride of STRIDES) {
    const n = size / stride;
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++, i++) {
      const o = i * (5 + NC), obj = out[o + 4]; if (obj < score) continue; // objectness alone already below the bar
      let best = 0, bs = 0; for (let c = 0; c < NC; c++) { const s = out[o + 5 + c]; if (s > bs) { bs = s; best = c; } } // argmax over ALL classes, so a chair is never relabelled as a person
      const sc = obj * bs; if (sc < score || !(best in keep)) continue;
      const cx = (out[o] + gx) * stride, cy = (out[o + 1] + gy) * stride, w = Math.exp(out[o + 2]) * stride, h = Math.exp(out[o + 3]) * stride;
      cands.push({ cls: best, score: sc, x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
    }
  }
  return cands;
}
const area = b => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const overlap = (a, b) => { const i = area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) }); return i / (area(a) + area(b) - i || 1); };
/** Class-agnostic non-maximum suppression, highest score first. */
export function nms(c, thr = .45) { const keep = []; for (const b of [...c].sort((a, d) => d.score - a.score)) if (keep.every(k => overlap(k, b) <= thr)) keep.push(b); return keep; }

/** Full post-processing. Returns boxes as fractions of the original picture: [x, y, w, h], with label and measured score. */
export function postprocess(out, w, h, opts = {}) {
  const { r } = scaleFor(w, h, opts.size || INPUT), keep = opts.keep || KEEP;
  return nms(decode(out, opts), opts.nms ?? .45).map(b => {
    const x0 = Math.max(0, b.x0 / r), y0 = Math.max(0, b.y0 / r), x1 = Math.min(w, b.x1 / r), y1 = Math.min(h, b.y1 / r);
    return { label: keep[b.cls], score: +b.score.toFixed(3), box: [x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h] };
  }).filter(d => d.box[2] > 0 && d.box[3] > 0);
}

/** Is this picture grey, with no colour at all (R = G = B)? Measured on this footage: the thermal stills score 0.01 to 0.05, every colour picture 2.1 or more.
 *  Anything below 0.5 counts as grey. A thermal camera with a colour palette will not match; that case is in docs/EVALUATION.md. */
export function isGreyscale(rgba, step = 7, tol = .5) {
  let spread = 0, n = 0; for (let i = 0; i + 2 < rgba.length; i += 4 * step) { spread += Math.abs(rgba[i] - rgba[i + 1]) + Math.abs(rgba[i + 1] - rgba[i + 2]); n++; }
  return n > 0 && spread / n < tol;
}
/** Flip brightness in place (255 - v). COCO-trained detectors have mostly seen dark people on light ground; a white-hot thermal frame is the opposite.
 *  Measured, not assumed: on the 20 labelled night stills it moved YOLOX-tiny person recall from 6% to 48% at 94% precision (docs/EVALUATION.md). */
export function invertRGB(rgba) { for (let i = 0; i + 2 < rgba.length; i += 4) { rgba[i] = 255 - rgba[i]; rgba[i + 1] = 255 - rgba[i + 1]; rgba[i + 2] = 255 - rgba[i + 2]; } return rgba; }
/** The rule the app ships: a grey picture is treated as white-hot thermal and inverted; a colour picture is left alone. polarity 'off' disables it. */
/** How much a set of boxes is worth: the sum of the scores of the confident ones. Used to choose between the two readings of a grey picture. */
export const confidence = boxes => boxes.reduce((n, b) => n + (b.score >= .3 ? b.score : 0), 0);
/** EXPERIMENTAL. For a grey picture whose polarity (white-hot or black-hot) is not known: run it both ways and keep the reading with more confident detections. A tie keeps the inverted one, as the older rule did.
 *  On the held-out HIT-UAV test split this matched the invert-everything rule on white-hot pictures and was about 11x better on a synthetic black-hot rendering, at twice the cost. Ceiling: see docs/EVALUATION.md. */
export const betterOf = (native, inverted) => confidence(native) > confidence(inverted) ? { boxes: native, inverted: false } : { boxes: inverted, inverted: true };
export function applyPolarity(rgba, polarity = 'auto') { const flip = polarity === 'invert' || (polarity === 'auto' && isGreyscale(rgba)); if (flip) invertRGB(rgba); return flip; }
