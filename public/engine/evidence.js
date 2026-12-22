// Where each detection came from, and how far it can be trusted. Pure data, no browser APIs.
// A confidence number is only ever carried when a model produced one. Otherwise it is null, never a guess.
export const SOURCES = {
  scenario_text: { label: 'Scripted description', real: false, note: 'Hand-written text that matches the shot. Simulated input.' },
  operator_text: { label: 'Typed by operator', real: false, note: 'Free text typed into Add a frame.' },
  vlm_caption: { label: 'Vision-language model caption', real: true, note: 'A cloud model looked at the picture. Text is then parsed by rules.' },
  yolox_upload: { label: 'YOLOX-tiny (this browser)', real: true, note: 'Object detector run on the uploaded frame. Boxes and scores are measured.' },
  motion_only: { label: 'Motion only', real: true, note: 'Pixel difference between sampled frames. Nothing is identified.' },
  precomputed_yolox: { label: 'YOLOX-s (precomputed)', real: true, note: 'Detector run offline on this clip. Boxes are stored, not computed live. No scores kept.' },
  dataset_label: { label: 'Dataset annotation', real: true, note: 'Human-drawn boxes from the HIT-UAV dataset, not a model output.' },
  live_yolox: { label: 'YOLOX-tiny (live)', real: true, note: 'Detector run in this browser on the frame you are looking at.' },
};
export const GROUP = { Person: 'person', Car: 'vehicle', Truck: 'vehicle', Bus: 'vehicle', Motorcycle: 'vehicle', Bicycle: 'vehicle', Dog: 'animal', Cat: 'animal', Bird: 'animal', Horse: 'animal', Cow: 'animal', Sheep: 'animal' };

/** Boxes of one stored footage entry at time t (seconds). Fixed stills have no time. Fractions of the picture. */
export function boxesAt(m, t = 0) {
  if (!m) return [];
  if (!m.v) return m.b || [];
  return m.tr.flatMap(({ k, p }) => {
    const i = p.findIndex(q => q[0] >= t); if (i < 0 || (i === 0 && p[0][0] - t > .05)) return [];
    const b = p[i], a = p[Math.max(0, i - 1)], u = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    return [{ k, b: [1, 2, 3, 4].map(j => a[j] + (b[j] - a[j]) * u) }];
  });
}
/** A usable box: a non-empty label (not blank or whitespace-only; it is not trimmed or normalised, class names are matched exactly) and `box` = [x, y, w, h], four finite numbers with w > 0 and h > 0. No coordinate range is imposed: the live and uploaded YOLOX
 *  boxes and the stored footage boxes are fractions of the picture (stored ones reach 1.006 at the far edge), and other fixtures use pixels. A score is not required
 *  (stored and annotated boxes carry null). A label alone, with no geometry, is not a detection. */
export const validBox = b => !!b && typeof b === 'object' && typeof b.label === 'string' && b.label.trim().length > 0 && Array.isArray(b.box) && b.box.length === 4
  && b.box.every(n => typeof n === 'number' && Number.isFinite(n)) && b.box[2] > 0 && b.box[3] > 0;
/** The state of a frame's detector result `f.det`. 'absent': `f.det` is undefined or null (no detector output). 'empty': it ran and boxed nothing. 'boxes': it ran and boxed something (`boxes` holds them).
 *  'invalid': a result is attached but `boxes` is missing or malformed, or ANY entry has no usable geometry. That is NOT "the detector never ran" and NOT "it boxed nothing":
 *  it is unusable as a whole, so none of it is read as a measurement (not even its well-formed entries) or as an absence. */
export function detState(f) {
  const d = f.det; if (d === undefined || d === null) return { state: 'absent', boxes: [] }; // only a missing or null result is "no detector output"; false, 0, '' and the like are malformed
  const bs = typeof d === 'object' && !Array.isArray(d) ? d.boxes : undefined;
  if (!Array.isArray(bs) || !bs.every(validBox)) return { state: 'invalid', boxes: [] };
  return { state: bs.length ? 'boxes' : 'empty', boxes: bs };
}
export const countBoxes = boxes => { const n = { person: 0, vehicle: 0, animal: 0 }; for (const b of boxes) { const g = GROUP[b.label]; if (g) n[g]++; } return n; };

/** Give every footage frame its stored detections, labelled with their source. Uploaded frames keep theirs, valid or not. */
export function attach(frames, FOOTAGE = {}) {
  for (const f of frames) {
    // Fill only where there is no detector output at all (undefined or null, the same rule as detState). A malformed value (false, 0, '', an array, a bad object) is left as it is, so it stays visible as invalid.
    if ((f.det !== undefined && f.det !== null) || f.image || !f.media || !FOOTAGE[f.media]) continue;
    const m = FOOTAGE[f.media], at = m.v ? m.pt ?? 0 : null;
    f.det = { source: m.v ? 'precomputed_yolox' : 'dataset_label', at, boxes: boxesAt(m, at ?? 0).map(({ k, b }) => ({ label: k, box: b, score: null })) };
  }
  return frames;
}
/** Mean model score, or null when no box carries one. */
export const meanScore = boxes => { const s = boxes.map(b => b.score).filter(Number.isFinite); return s.length ? +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) : null; };
/** Intersection over union of two [x, y, w, h] boxes. */
export const iou = (a, b) => { const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1]), X = Math.min(a[0] + a[2], b[0] + b[2]), Y = Math.min(a[1] + a[3], b[1] + b[3]), i = Math.max(0, X - x) * Math.max(0, Y - y), u = a[2] * a[3] + b[2] * b[3] - i; return u > 0 ? i / u : 0; };
/** Greedy one-to-one matching of two box lists by IoU. Returns matched pairs and what is left over on each side. */
export function compare(live, stored, thr = .3) {
  const pairs = [], used = new Set();
  for (const a of live) { let best = -1, bi = 0; stored.forEach((b, i) => { if (used.has(i) || GROUP[a.label] !== GROUP[b.label]) return; const v = iou(a.box, b.box); if (v > bi) { bi = v; best = i; } }); if (best >= 0 && bi >= thr) { used.add(best); pairs.push({ live: a, stored: stored[best], iou: +bi.toFixed(2) }); } }
  const matched = new Set(pairs.map(p => p.live));
  return { pairs, onlyLive: live.filter(a => !matched.has(a)), onlyStored: stored.filter((_, i) => !used.has(i)) };
}

/** Words for what a detector boxed, in the vocabulary the rules already read. Used only when nobody typed or captioned the picture. */
export function textFromBoxes(boxes = []) {
  const n = {}; for (const b of boxes) n[b.label] = (n[b.label] || 0) + 1; const out = [];
  if (n.Person) out.push(n.Person === 1 ? 'Person' : n.Person >= 3 ? `Group of ${n.Person} people` : 'Two people');
  for (const [k, v] of Object.entries(n)) if (k !== 'Person') for (let i = 0; i < v; i++) out.push(k);
  return out.length ? out.join(', ') + ' detected' : '';
}
