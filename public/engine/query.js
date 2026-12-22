// Understanding a question before searching: synonyms, spelling, drone names, event words and "the last hour".
// Pure text in, plain facts out. Nothing here looks at the footage except the vocabulary and the watch clock it is handed.
const SYN = [
  [/\b(?:automobiles?|autos?|hatchbacks?|saloons?)\b/g, 'car'], [/\blorr(?:y|ies)\b/g, 'truck'],
  [/\b(?:trespassers?|pedestrians?|strangers?|individuals?|burglars?|thieves|thief|guys?|visitors?)\b/g, 'person'],
  [/\b(?:front |main )?(?:entrance|entry)\b/g, 'gate'], [/\b(?:parking(?: lot)?|car park)\b/g, 'garage'],
  [/\b(?:boundary|fencing|fence line)\b/g, 'fence'], [/\b(?:helipad|landing pad|launch pad|charging station)\b/g, 'dock'],
  [/\b(?:blaze|burning|on fire)\b/g, 'fire'],
];
/** Words that name an alert type, to the rule it is raised by. */
export const EVENTS = [
  ['loiter', /\b(?:loiter\w*|lurk\w*|hanging around|standing around)\b/], ['breach', /\b(?:climb\w*|jump\w*|scal\w*|breach\w*|cross\w* the fence|over the fence)\b/],
  ['tamper', /\b(?:tamper\w*|forc(?:e|ed|ing)|prying|break(?:ing)?[ -]?in)\b/], ['battery', /\blow battery\b/], ['group', /\b(?:groups?|crowds?|gathering)\b/],
  ['plate', /\b(?:copied plate|cloned plate|same plate)\b/], ['afterHours', /\bafter[- ]hours\b/], ['fire', /\b(?:fire|smoke|flames?)\b/], ['dock', /\b(?:pad intrusion)\b/],
];
const DAYS = /\b(yesterday|tomorrow|last (?:week|month|year)|next (?:week|month)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|last weekend)\b/;
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60 };

/** Optimal string alignment distance: insert, delete, replace, or swap two neighbours, each cost 1. */
export function distance(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 3;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
export const STATIC_WORDS = 'white black blue red silver grey green yellow orange brown gate garage fence perimeter dock docking person people vehicle vehicles truck trucks car cars van vans sedan hatchback fire smoke flames dog fox deer animal animals package motion sound loitering loiter battery drone drones midnight alerts alert suspicious visit visits climbing tamper tampering group plate morning afternoon evening night today hazard intruder'.split(' ');
/** Vocabulary of one watch: the fixed words plus every word its frame descriptions and entity labels use. */
export function vocabOf(state) {
  const v = new Set(STATIC_WORDS), add = s => { for (const w of String(s).toLowerCase().match(/[a-z]{4,}/g) || []) v.add(w); };
  for (const f of state.frames) add(f.text); for (const e of state.entities) add(e.label);
  return v;
}
/** Fix likely typos: a word that is not known, not a stop word and within 1 edit (4 to 5 letters) or 2 edits (6 or more) of a known word. Returns the new text and what changed. */
export function correct(s, vocab, skip = () => false) {
  const notes = [];
  const out = s.replace(/\b[a-z]{4,}\b/g, w => {
    if (vocab.has(w) || skip(w)) return w; const lim = w.length >= 6 ? 2 : 1; let best = null, bd = lim + 1;
    for (const v of vocab) { const d = distance(w, v); if (d < bd || (d === bd && best && STATIC_WORDS.includes(v) && !STATIC_WORDS.includes(best))) { bd = d; best = v; } }
    if (best && bd <= lim) { notes.push([w, best]); return best; } return w;
  });
  return { text: out, notes };
}
/** The watch clock is the last frame's time. "Last hour" means before that, never the wall clock. */
export function relative(s, end) {
  if (end == null) return null; let m;
  const unit = u => /^h/.test(u) ? 60 : 1, num = x => /^\d+$/.test(x) ? +x : NUM[x];
  if ((m = s.match(/\b(?:in |over |during |within )?the (?:last|past) (hour|half an? hour|minute)\b/))) { const n = /half/.test(m[1]) ? 30 : m[1] === 'hour' ? 60 : 1; return { from: end - n, to: end, text: `the last ${n === 60 ? 'hour' : n + ' min'}`, used: m[0] }; }
  if ((m = s.match(/\b(?:in |over |during |within )?the (?:last|past) (half an? hour|\d+|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty|sixty) ?(hours?|hrs?|h|minutes?|mins?|m)?\b/))) {
    const n = /half/.test(m[1]) ? 30 : num(m[1]), u = /half/.test(m[1]) ? 1 : m[2] ? unit(m[2]) : 60; if (n) return { from: end - n * u, to: end, text: `the last ${/half/.test(m[1]) ? 'half hour' : n * u >= 60 && n * u % 60 === 0 ? n * u / 60 + ' h' : n * u + ' min'}`, used: m[0] };
  }
  if ((m = s.match(/\b(\d+|an?|one|two|three|half an?) ?(hours?|hrs?|minutes?|mins?) ago\b/))) { const n = /half/.test(m[1]) ? 30 : num(m[1]), u = /half/.test(m[1]) ? 1 : unit(m[2]); if (n) { const at = end - n * u, w = Math.max(10, n * u * .15); return { from: at - w, to: at + w, text: `about ${m[0]}`, used: m[0] }; } }
  if ((m = s.match(/\b(?:recently|lately|just now|a moment ago|a few minutes ago)\b/))) return { from: end - 30, to: end, text: 'the last 30 min', used: m[0] };
  return null;
}
/** Everything the page needs to know about a question, beyond the words. */
export function understand(q, ctx = {}) {
  let s = String(q).toLowerCase().replace(/\s+/g, ' '), notes = [], unsupported = null, m;
  if ((m = s.match(DAYS))) unsupported = m[1];
  for (const [re, to] of SYN) s = s.replace(re, to);
  const rel = relative(s, ctx.end); if (rel) s = s.replace(rel.used, ' ');
  // every drone named: "drone 1 or drone 2", "drones 1 and 2" and "first drone" all mean the union of the drones named
  const drones = []; const addD = n => { if (!drones.includes('d' + n)) drones.push('d' + n); };
  s = s.replace(/\bdrones?\s*(?:no\.?\s*|number\s*|#)?([1-9])(?:\s*(?:,|and|or|&)\s*(?:drone\s*)?([1-9]))*/g, m => { for (const n of m.match(/[1-9]/g)) addD(n); return ' '; });
  s = s.replace(/\bd([1-9])\b/g, (m, n) => { addD(n); return ' '; });
  s = s.replace(/\b(first|second|third) drone\b/g, (m, w) => { addD({ first: 1, second: 2, third: 3 }[w]); return ' '; });
  const drone = drones.length === 1 ? drones[0] : null;
  const rules = []; for (const [k, re] of EVENTS) if (re.test(s)) { rules.push(k); if (k !== 'fire' && k !== 'loiter') s = s.replace(new RegExp(re.source, 'g'), ' '); } // the event word has done its job; it is not also a word to look for
  if (ctx.vocab) { const r = correct(s, ctx.vocab, w => ctx.skip?.(w)); s = r.text; notes = r.notes; }
  return { text: s, notes, unsupported, relative: rel, drone, drones, rules };
}
