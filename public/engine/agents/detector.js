// Agent 1. Detector: what is in this frame? It has no memory on purpose.
// Two kinds of evidence, never mixed up: words (a description) and boxes (a detector). Each object says where it came from.
import { extract } from '../extract.js';
import { plural, list } from '../core.js';
import { countBoxes, meanScore, detState } from '../evidence.js';
export function detector(f) {
  const source = f.origin || 'operator_text', objects = extract(f.text).map(o => ({ ...o, source })), n = {};
  for (const o of objects) { const k = o.group === 'animal' ? 'animal' : o.group; n[k] = (n[k] || 0) + 1; }
  // how many people the text implies: "People" is at least two, a group at least three
  const crowd = /\b(group|crowd)\b/i.test(f.text), tp = objects.filter(o => o.group === 'person').reduce((s, o) => s + (/^people$/i.test(o.label) ? 2 : 1), 0), tv = objects.filter(o => o.group === 'vehicle').length;
  const ds = detState(f), usable = ds.state === 'empty' || ds.state === 'boxes', bx = usable ? countBoxes(ds.boxes) : null, conflicts = [];
  if (bx) {
    if (!crowd && bx.person !== tp && (tp > 0 || bx.person > 0)) conflicts.push(tp ? `description names ${plural(tp, 'person')}, detector boxed ${bx.person}` : `detector boxed ${plural(bx.person, 'person')}, description names none`);
    if (!tv && bx.vehicle) conflicts.push(`detector boxed ${plural(bx.vehicle, 'vehicle')}, description names none`);
    if (!n.animal && bx.animal) conflicts.push(`detector boxed ${plural(bx.animal, 'animal')}, description names none`);
  }
  // how many people to say: the boxes when the words came from the boxes, otherwise what the words imply (a crowd is at least three)
  const pc = f.origin === 'yolox_upload' && bx ? bx.person : crowd ? Math.max(tp, 3) : tp;
  const say = objects.length ? list(Object.entries(n).map(([k, v]) => k === 'hazard' ? 'fire or smoke' : k === 'motion' ? 'motion' : k === 'sound' ? 'a sound' : plural(k === 'person' ? pc : v, k))) : 'Nothing in view';
  return { objects, say: conflicts.length ? `${say}; ${conflicts[0]}` : say, tag: say, source, det: ds.state === 'absent' ? null : usable ? { source: f.det.source, boxes: ds.boxes.length } : { source: f.det?.source ?? null, boxes: null, incomplete: true },
    counts: { text: { person: tp, vehicle: tv }, boxes: bx }, conflicts, confidence: usable ? meanScore(ds.boxes) : null };
}
