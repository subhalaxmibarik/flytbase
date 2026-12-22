// Frame description -> typed entities. Deterministic, no network.
const COLORS = 'blue|red|white|black|grey|gray|silver|green|yellow|orange|brown';
const MAKES = 'ford|toyota|honda|tesla|chevy|chevrolet|bmw|nissan|jeep|tata|mahindra|delivery|unmarked|old|large|small|dark|parked';
const VEH = new RegExp(`\\b(?:(${COLORS})\\s+)?((?:(?:${MAKES})\\s+)*)(fire (?:truck|engine)|police car|ambulance|f-?150|pickup(?: truck)?|truck|lorry|bus|van|sedan|suv|hatchback|sports car|car|motorcycle|motorbike|bicycle|vehicle)(s?)\\b`, 'g');
const PER = /\b(?:(hooded|masked|armed|unknown|unidentified|elderly)\s+)?(person|man|woman|intruder|courier|guard|jogger|cyclist|pedestrian|worker|figure|people|child|kid)\b(?:\s+in\s+(?:an?\s+)?((?:[\w-]+\s+){0,2}(?:vest|jacket|uniform|coat|hoodie|cap|shirt|t-shirt|kurta|saree|dress|sweater)))?/g;
const ANI = /\b(dog|fox|deer|cat|raccoon|coyote|bird|cow|monkey|horse|sheep)s?\b/g;
const KIND = { f150: 'truck', pickup: 'truck', truck: 'truck', lorry: 'truck', bus: 'bus', van: 'van', sedan: 'car', suv: 'car', hatchback: 'car', sports: 'car', car: 'car', motorcycle: 'motorcycle', motorbike: 'motorcycle', bicycle: 'bicycle', vehicle: 'vehicle' };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// "no person", "no tall person", and "no person or vehicle" (the "no" covers the whole or-list)
const negated = (s, i) => /\b(no|without|zero)\s+(?:[\w-]+\s+(?:or|nor)\s+)*(?:\w+\s+)?$/.test(s.slice(0, i));


/* ---------- number plates ---------- */
const PLATE = [/\b([A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{1,3}[ -]?\d{4})\b/gi, /\bplates?(?:\s+(?:number|no|is|reads))*[:\s#]+([A-Z0-9]+(?:[ -][A-Z0-9]+){0,3})\b/g];
function plates(text) {
  const out = [];
  for (const re of PLATE) for (const m of text.matchAll(re)) { const p = m[1].replace(/[ -]/g, '').toUpperCase(); if (p.length >= 4 && p.length <= 11 && /\d/.test(p) && !out.some(o => o.p === p)) out.push({ p, i: m.index }); }
  return out;
}
/** Letters and digits a camera mixes up count as the same when two plates are compared. */
export const plateKey = p => p.replace(/[OQ]/g, '0').replace(/I/g, '1').replace(/B/g, '8').replace(/S/g, '5').replace(/Z/g, '2');

/* ---------- what a person looks like ---------- */
const COL = COLORS + '|dark|light|navy|pink|purple|beige|maroon';
const first = (s, re) => s.match(re)?.[1];
function traits(s) {
  const cm = first(s, /\b(1\d\d|2[01]\d) ?cm\b/), t = {
    height: cm ? +cm : first(s, /\b(tall|short)(?! (?:hair|sleeve|beard))\b/), build: first(s, /\b(slim|thin|heavy|broad|stocky)\b/),
    top: first(s, new RegExp(`\\b(${COL}) (?:[\\w-]+ )?(?:jacket|shirt|t-shirt|hoodie|coat|vest|top|sweater|kurta|dress|saree|uniform|clothing|clothes)\\b`)),
    bottom: first(s, new RegExp(`\\b(${COL}) (?:[\\w-]+ )?(?:jeans|trousers|pants|shorts|skirt|leggings)\\b`)),
    head: first(s, /\b(cap|hat|helmet|hood|hooded|turban|masked|mask)\b/), hair: first(s, /\b(long hair|short hair|bald|beard)\b/), carry: first(s, /\b(backpack|suitcase|handbag|bag|ladder|umbrella)\b/) };
  return Object.fromEntries(Object.entries(t).filter(([, v]) => v));
}
export const TRAITS = { height: v => typeof v === 'number' ? `${v} cm` : v, build: v => v, top: v => `${v} top`, bottom: v => `${v} bottoms`, head: v => ({ hooded: 'hood', masked: 'mask' }[v] || v), hair: v => v, carry: v => v };
export const look = e => Object.entries(e.traits || {}).map(([k, v]) => TRAITS[k](v)).join(', ');

export function extract(text) {
  const s = String(text || '').toLowerCase().replace(/gray/g, 'grey');
  const out = [], put = e => { if (!out.some(o => o.label === e.label)) out.push(e); }, cars = [], plate = plates(String(text || ''));
  for (const m of s.matchAll(VEH)) {
    if (negated(s, m.index)) continue;
    const type = m[3].replace('-', ''), color = m[1] || '';
    const emergency = /^(fire|police|ambulance)/.test(type);
    const words = [color, ...m[2].trim().split(/\s+/), type].filter(Boolean)
      .map(w => w === 'f150' ? 'F150' : /^(ford|toyota|honda|tesla|chevy|chevrolet|nissan|jeep|tata|mahindra)$/.test(w) ? cap(w) : w === 'bmw' || w === 'suv' ? w.toUpperCase() : w);
    cars.push({ at: m.index, group: 'vehicle', kind: type.startsWith('fire') ? 'truck' : KIND[type.split(' ')[0]] || 'vehicle', color, emergency, still: m[2].includes('parked'), label: cap(words.join(' ') + (m[2].includes('parked') ? m[4] : '')) });
  }
  // each plate belongs to the vehicle named just before it
  for (const { p, i } of plate) { const c = cars.findLast(c => c.at < i && !c.plate) || cars.find(c => !c.plate); if (c) c.plate = p; }
  for (const { at, ...c } of cars) if (!out.some(o => o.label === c.label && o.plate === c.plate)) out.push(c);
  const people = [...s.matchAll(PER)].filter(m => !negated(s, m.index)), from = m => m.index - (s.slice(0, m.index).match(/(?:(?:tall|short|slim|thin|heavy|broad|stocky|bald)[,\s]+)+$/)?.[0].length || 0);
  for (const [i, m] of people.entries()) {
    const noun = { people: 'people', man: 'person', woman: 'person', figure: 'person' }[m[2]] || m[2];
    put({ group: 'person', kind: 'person', color: '', label: cap([m[1], noun, m[3] && 'in ' + m[3]].filter(Boolean).join(' ')), traits: noun === 'people' ? {} : traits(s.slice(from(m), people[i + 1] ? from(people[i + 1]) : s.length)) });
  }
  for (const m of s.matchAll(ANI)) if (!negated(s, m.index)) put({ group: 'animal', kind: m[1], color: '', label: cap(m[1]) });
  // "fire truck" is a vehicle, not a fire
  const hz = s.replace(/fire (truck|engine|hydrant|station|alarm|exit)/g, ' ');
  for (const m of hz.matchAll(/\b(smoke|flames?|fire|explosion)\b/g)) if (!negated(hz, m.index)) put({ group: 'hazard', kind: 'hazard', color: '', label: m[1] === 'smoke' ? 'Smoke' : m[1] === 'explosion' ? 'Explosion' : 'Fire' });
  if (/\b(package|parcel|bag|boxes)\b/.test(s)) put({ group: 'item', kind: 'package', color: '', label: 'Package' });
  if (/\bmotion detected\b/.test(s)) put({ group: 'motion', kind: 'motion', color: '', label: 'Motion' });
  const snd = s.match(/\b(glass breaking|breaking glass|gunshots?|scream(?:ing)?|shouting|loud (?:sound|noise|bang)|alarm ringing)\b/);
  if (snd) put({ group: 'sound', kind: 'sound', color: '', label: /glass/.test(snd[1]) ? 'Glass breaking' : /loud/.test(snd[1]) ? 'Loud sound' : cap(snd[1]) });
  return out;
}
