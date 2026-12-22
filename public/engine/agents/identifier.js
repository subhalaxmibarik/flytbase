// Agent 2. Identifier: have we met this person or vehicle before? Owns the registry of entities.
// Strongest clue first: number plate, then what they look like, then place and time.
import { VISIT_GAP, list } from '../core.js';
import { plateKey } from '../extract.js';
const BODY = /sedan|hatchback|suv|sports/i; // different body shapes are different cars
const PLATE_FADES = 60; // minutes a car keeps its identity when the plate cannot be read
const body = s => BODY.exec(s)?.[0].toLowerCase(), differ = (a, b) => !!a && !!b && a !== b;
const samePlate = (a, b) => a && b && plateKey(a) === plateKey(b);

/** -1: cannot be the same person. 0 or more: how much of what was seen agrees. */
export function likeness(a = {}, b = {}) {
  if (differ(a.top, b.top) || differ(a.bottom, b.bottom)) return -1;
  let n = 0;
  if (a.height && b.height) {
    if (typeof a.height === typeof b.height ? typeof a.height === 'number' ? Math.abs(a.height - b.height) > 12 : a.height !== b.height : false) return -1;
    if (a.height === b.height || Math.abs(a.height - b.height) <= 6) n++;
  }
  for (const k of ['top', 'bottom']) if (a[k] && a[k] === b[k]) n += 2;
  for (const k of ['build', 'head', 'hair', 'carry']) if (a[k] && a[k] === b[k]) n++;
  return n;
}

function match(d, f, ix, claimed) {
  // nothing can be in two places within the same minute, whichever drone saw it; and one entity cannot be two objects of the same frame
  const possible = e => !claimed.has(e) && !(e.last && e.last.zone !== f.zone && f.t - e.last.t < 1);
  if (d.plate) { const e = ix.withPlate(d.plate).find(e => !differ(e.color, d.color) && !differ(body(e.look), body(d.look)) && possible(e)); if (e) return { hit: e, by: 'same number plate' }; }
  const entities = ix.recent(d.group, f.t); // only what was seen lately: the candidates are bounded by activity, not by history
  const same = entities.filter(e => e.group === d.group && !claimed.has(e) && (d.group === 'vehicle' ? !(e.plate && (d.plate || f.t - e.last.t > PLATE_FADES)) : likeness(e.traits, d.traits) >= 0));
  const near = e => e.last.zone === f.zone && f.t - e.last.t <= VISIT_GAP;
  // a bare "person" or "car" is only the same one if it was seen minutes ago
  const vague = /^(Person|People|Car)$/.test(d.look);
  let hit = vague ? [...same].reverse().find(e => e.look === d.look && f.t - e.last.t <= 12 && possible(e)) : same.find(e => e.look === d.look && possible(e));
  if (!hit && d.group === 'person') hit = same.filter(e => possible(e) && likeness(e.traits, d.traits) >= 3).sort((a, b) => likeness(b.traits, d.traits) - likeness(a.traits, d.traits))[0];
  if (hit && d.group === 'person') { const n = likeness(hit.traits, d.traits); return { hit, by: n >= 2 ? 'same clothes and build' : '' }; }
  if (!hit && d.group === 'vehicle' && !d.still) hit = [...same].reverse().find(e => !e.emergency && !d.emergency && !e.still &&
    (e.color && d.color ? e.color === d.color : near(e)) && !differ(body(e.look), body(d.look)) && (e.kind === d.kind || [e.kind, d.kind].includes('vehicle')) &&
    // two specific, different makes are two vehicles
    (e.look.toLowerCase().includes(d.kind) || d.look.split(' ').length <= 2 || e.look.split(' ').length <= 2));
  // several numbered cars look like this one: without a plate there is no telling which
  if (hit && d.group === 'vehicle' && !d.plate && hit.plate && same.filter(e => e.plate && e.look === hit.look).length > 1) hit = null;
  if (!hit && d.look === 'Person') hit = [...same].reverse().find(e => near(e) && !/cyclist|people/i.test(e.look));
  return { hit, by: hit && d.group === 'vehicle' ? 'by its look' : '' };
}
const rename = e => { e.label = e.look + (e.n ? ' ' + (e.n + 1) : '') + (e.plate ? ' ' + e.plate : ''); };
export function identifier(f, { objects }, mem, trusted) {
  const ix = mem.ix, claimed = new Set(); ix.expire(f.t);
  const found = objects.map(o => {
    const d = { ...o, look: o.label }; let { hit: e, by } = match(d, f, ix, claimed); const isNew = !e;
    if (isNew) {
      const numbered = /^(Person|People|Car)$/.test(d.look) || d.group === 'person' || d.group === 'vehicle' && !d.plate && !d.still, n = numbered ? ix.lookCount(d.look) : 0, label = d.look + (n ? ' ' + (n + 1) : '');
      // one plate on two cars that look different: a misread, or a copied plate
      const twin = d.plate && ix.withPlate(d.plate)[0];
      e = { ...d, n, id: label.toLowerCase().replace(/\W+/g, '-') + (d.plate ? '-' + d.plate.toLowerCase() : ''), sightings: [], visits: 0 };
      if (ix.has(e.id)) e.id += '-' + f.id.toLowerCase();
      if (twin) e.twin = twin.label;
      mem.entities.push(e); ix.add(e);
    } else {
      if (d.group === 'vehicle' && d.look.length > e.look.length) ix.setLook(e, d.look);
      if (!e.plate && d.plate) { e.plate = d.plate; ix.setPlate(e, d.plate); } e.color ||= d.color; e.traits = { ...d.traits, ...e.traits };
    }
    rename(e); claimed.add(e); ix.touch(e, f.t);
    return { e, isNew, by };
  });
  const tag = !found.length ? 'No one' : trusted.has(found[0].e.id) ? 'Trusted' : found[0].isNew ? 'New' : /plate/.test(found[0].by) ? 'Same plate' : /clothes/.test(found[0].by) ? 'Same clothes' : found[0].e.last && found[0].e.last.drone !== f.drone ? 'Same one' : 'Seen before';
  return { found, tag, say: found.length ? list(found.map(({ e, isNew, by }) => `${e.label}, ${trusted.has(e.id) ? 'trusted' : isNew ? 'first time seen' : 'seen before'}${by ? ', ' + by : ''}${e.last && e.last.drone !== f.drone ? ' by another drone' : ''}`)) : 'No one to identify' };
}
