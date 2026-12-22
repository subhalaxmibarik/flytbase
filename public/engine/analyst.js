// Search, summary, Q&A and triage without any model. Also builds the context sent to one.
import { ZONES } from './scenario.js';
import { clock, RULES, SEV, VISIT_GAP } from './engine.js';
import { commonPoints } from './common.js';
import { understand, vocabOf, correct } from './query.js';
const vocabs = new WeakMap(); // one vocabulary per state object, extended as frames are added (the page keeps one state object and appends to it)
const vocabFor = st => {
  let x = vocabs.get(st);
  if (!x) { const v = vocabOf({ frames: [], entities: [] }); for (const w of [...STOP, ...COMMON, 'drone', 'drones', 'observed', 'appeared', 'visits', 'repeated', 'courier', 'activity']) if (w.length >= 4) v.add(w); x = { n: 0, ne: 0, v }; vocabs.set(st, x); }
  if (x.n < st.frames.length) { const add = t => { for (const w of String(t).toLowerCase().match(/[a-z]{4,}/g) || []) x.v.add(w); }; for (let i = x.n; i < st.frames.length; i++) add(st.frames[i].text); for (let i = x.ne; i < st.entities.length; i++) add(st.entities[i].label); x.n = st.frames.length; x.ne = st.entities.length; } // entities are only ever appended, and a renamed one only gains words that its frames' text already holds
  return x.v;
};
const OTHER_COLORS = new Set('purple pink violet cyan gold golden tan beige maroon navy teal lime turquoise indigo magenta khaki cream camouflage'.split(' ')); // real colours the footage may lack: they are looked for as written, never "corrected" into another word (purple is not people)
const skipWord = w => OTHER_COLORS.has(w) || STOP.has(w) || COMMON.has(w) || OBJ.some(([, re]) => re.test(w)) || ZONE.some(([, re]) => re.test(w)) || COLOR.test(w) || SUSPECT.test(w) || (SUSPECT.lastIndex = 0, false) || REPEAT.test(w) || COUNT.test(w);

const OBJ = [['sound', /\b(sounds?|noise|heard)\b/], ['vehicle', /\bvehicles?\b/], ['truck', /\btrucks?|f-?150|pickups?\b/], ['van', /\bvans?\b/], ['car', /\b(cars?|sedans?|suvs?)\b/], ['person', /\b(persons?|people|man|woman|intruders?|someone|anyone|humans?|loiter\w*)\b/], ['animal', /\b(animals?|wildlife)\b/], ['dog', /\bdogs?\b/], ['fox', /\bfox(es)?\b/], ['deer', /\bdeer\b/], ['hazard', /\b(fire|smoke|flames?|hazards?)\b/], ['package', /\b(packages?|parcels?|box(es)?)\b/], ['motion', /\bmotion\b/]];
const ZONE = [['gate', /\bgate\b/], ['garage', /\bgarage\b/], ['fence', /\b(fence|perimeter)\b/], ['dock', /\b(dock|docking|pad)\b/]];
const COLOR = /\b(blue|red|white|black|grey|gray|silver|green|yellow|orange|brown)\b/;
const STOP = new Set('show me everything anything all any the a an of in at on is was were are there did do does what which who when where how many times often event events frame frames video today near after before between and or nor plus from to with by see seen objects object list find get happened happen it they i you this that last first night midnight morning afternoon evening noon alert alerts time had been have has give tell about for around line spotted am pm go went gone going enter entered come came visit visited visits now any been ever anything anyone will its it\'s twice again property activity activities incident incidents suspicious suspect unusual abnormal dangerous same returned return returning stuff things thing something saw sees spot spotted observed observe observes appeared appear appears showed show spotted noticed detected captured recorded caught'.split(' '));
const COMMON = new Set('back long stay stayed leave left park parked enter walk walking arrive arrived leaving entering many times came come going'.split(' '));
const SUSPECT = /\b(suspicious|suspect|unusual|abnormal|anomal\w*|dangerous|threats?|incidents?|alerts?|warnings?|breach(?:es)?)\b/g; // all mean: show me what raised an alarm
const REPEAT = /\b(twice|again|more than once|multiple times|repeat\w*|came back|come back|came in again|return(?:s|ed|ing)?|revisit\w*|visits? again|(?:2|two|3|three|4|four) times)\b/;
const COUNT = /\bhow (?:many|often)\b/;
const TOGETHER = /\b(together|same frame|same time|at once|both|alongside|along with|with (?:a|an|the))\b/;
/** Does this word start a word in the text? ("or" is not found in "Ford".) */
const wordIn = (hay, w) => { let i = hay.indexOf(w); while (i >= 0) { if (i === 0 || !/[a-z0-9]/.test(hay[i - 1])) return true; i = hay.indexOf(w, i + 1); } return false; };

export function parseQuery(q, startT = 0, ctx = null) {
  // "not drone 2", "except drone 2": a drone can be left out too. Taken out before the drone words are read, so they do not also select that drone
  const notDrones = []; q = String(q).replace(/\b(?:not|except|excluding|exclude|without|other than|besides|apart from)\s+(?:(?:from|by)\s+)?(?:the\s+)?(?:drone\s*|d)(\d+)\b/gi, (_, n) => { if (!notDrones.includes('d' + n)) notDrones.push('d' + n); return ' '; });
  const u = understand(q, ctx ? { end: ctx.end, vocab: ctx.vocab, skip: skipWord } : {});
  let s = ' ' + u.text.replace(/[?!,;]|\.(?=\s|$)/g, ' ') + ' ';
  const r = { drone: u.drone, drones: u.drones || [], rules: u.rules, corrected: u.notes, unsupported: u.unsupported, relative: u.relative, objects: [], zones: [], zone: null, colors: [], color: null, not: { objects: [], zones: [], colors: [], drones: notDrones }, unclear: null, together: false, from: null, to: null, alertOnly: false, repeat: 0, count: false, words: [] };
  // "not the fence", "except the dog", "without ...": an object, place or colour can be left out. Anything else is said to be unsupported, never ignored
  s = s.replace(/\b(?:not|except|excluding|exclude|without|other than|besides|apart from)\s+(?:(?:a|an|the|any|in|at|on|near)\s+)*([a-z0-9-]+)/g, (all, w) => {
    const o = OBJ.find(([, re]) => re.test(w)), z = ZONE.find(([, re]) => re.test(w)); if (o) r.not.objects.push(o[0]); else if (z) r.not.zones.push(z[0]); else if (COLOR.test(w)) r.not.colors.push(w.replace('gray', 'grey')); else r.unclear = r.unclear || w; return ' ';
  });
  if (!r.unclear && /\b(?:not|except|excluding|exclude|without|other than|besides|apart from)\b/.test(s)) r.unclear = 'that'; // a negation word with nothing usable after it is said so, never left in as a word to look for
  // "person with a vehicle", "both", "in the same frame": the objects must be in one frame together. Otherwise several objects mean any of them
  if (TOGETHER.test(s)) { r.together = true; s = s.replace(new RegExp(TOGETHER.source, 'g'), ' '); }
  const T = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
  const toT = (h, m, ap) => { if (+h > 23 || +m > 59 || (ap && (+h < 1 || +h > 12))) { r.badTime = true; return null; } h = +h; if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; let t = h * 60 + (+m || 0); if (t < startT % 1440 - 30) t += 1440; return t; };
  let m;
  if ((m = s.match(new RegExp(`(?:between|from)\\s+${T}\\s+(?:and|to)\\s+${T}`)))) { r.from = toT(m[1], m[2], m[3]); r.to = toT(m[4], m[5], m[6]); if (r.badTime) r.from = r.to = null; s = s.replace(m[0], ' '); }
  else if ((m = s.match(new RegExp(`(after|before|at|around|since)\\s+${T}(?=\\s)`))) ) { const t = toT(m[2], m[3], m[4]); if (/after|since/.test(m[1])) r.from = t; else if (m[1] === 'before') r.to = t; else { r.from = t - 8; r.to = t + 8; } s = s.replace(m[0], ' '); }
  else if ((m = s.match(/\b(\d{1,2}):(\d{2})\b/))) { const t = toT(m[1], m[2]); r.from = t - 8; r.to = t + 8; s = s.replace(m[0], ' '); }
  else if (/after midnight/.test(s)) r.from = 1440;
  else if (/before midnight/.test(s)) r.to = 1439;
  else if (/midnight/.test(s)) { r.from = 1410; r.to = 1500; }
  else if (/\b(tonight|night)\b/.test(s)) r.from = 1320;
  else if (/\bevening\b/.test(s)) { r.from = 1020; r.to = 1320; }
  else if (/\bafternoon\b/.test(s)) { r.from = 720; r.to = 1020; }
  else if (/\bnoon\b/.test(s)) { r.from = 712; r.to = 735; }
  if (u.relative && r.from == null && r.to == null) { r.from = u.relative.from; r.to = u.relative.to; }
  if (SUSPECT.test(s)) { r.alertOnly = true; s = s.replace(SUSPECT, ' '); }
  SUSPECT.lastIndex = 0;
  r.repeat = REPEAT.test(s) ? (/\b(3|three)\b/.test(s) ? 3 : /\b(4|four)\b/.test(s) ? 4 : 2) : 0; r.count = COUNT.test(s); if (r.repeat) s = s.replace(new RegExp(REPEAT.source, 'g'), ' ');
  for (const [k, re] of OBJ) if (re.test(s)) { r.objects.push(k); s = s.replace(new RegExp(re.source, 'g'), k === 'truck' && /f-?150/.test(s) ? ' f150 ' : ' '); }
  for (const [k, re] of ZONE) if (re.test(s)) { r.zones.push(k); s = s.replace(new RegExp(re.source, 'g'), ' '); }
  if (r.zones.length) s = s.replace(/\bmain\b/, ' ');
  r.zone = r.zones.length === 1 ? r.zones[0] : null;
  for (const m of s.matchAll(new RegExp(COLOR.source, 'g'))) { const c = m[1].replace('gray', 'grey'); if (!r.colors.includes(c)) r.colors.push(c); }
  s = s.replace(new RegExp(COLOR.source, 'g'), ' '); r.color = r.colors.length === 1 ? r.colors[0] : null;
  r.words = s.split(/\s+/).filter(w => w.length > 1 && !STOP.has(w) && !/^(warnings?|threats?|tonight)$/.test(w));
  return r;
}

const startOf = state => state.index?.t0 ?? state.frames[0]?.t, endOf = state => state.index?.t1 ?? state.frames.at(-1)?.t;
const ctxOf = state => ({ end: endOf(state), vocab: vocabFor(state) });
const entLabel = (state, id) => (state.entById?.get(id) || state.entities.find(e => e.id === id))?.label || '';
const alertOf = (state, id) => state.alertById?.get(id) || state.alerts.find(a => a.id === id);
export function search(state, q) {
  const p = typeof q === 'string' ? parseQuery(q, startOf(state), ctxOf(state)) : q;
  if (p.unclear || p.unsupported || p.badTime) return []; // a question that could not be applied selects nothing: it must not quietly fall back to a wider one
  return searchWith(state, p, candidates(state, p));
}
/** The smallest list of frames that can possibly match: one of the object, zone, drone, alert or time indexes, whichever is shortest. Every frame in it is still checked against every condition. */
function candidates(state, p) {
  const ix = state.index, fr = state.frames; if (!ix || !fr.length) return fr;
  let best = null, size = fr.length;
  const consider = (n, get, listed = true) => { if (n < size && (!listed || n < fr.length * .25)) { size = n; best = get; } }; // looking frames up by id costs more than scanning, so an id list is used only when it is under a quarter of the watch
  if (p.objects.length) { const ls = p.objects.map(o => ix.object[o] || []); consider(ls.reduce((n, l) => n + l.length, 0), () => ls.length === 1 ? ls[0].map(id => state.byId[id]) : [...new Set(ls.flat())].map(id => state.byId[id]).sort((a, b) => a.n - b.n)); }
  if (p.zones?.length) { const ls = p.zones.map(z => ix.zone[z] || []); consider(ls.reduce((n, l) => n + l.length, 0), () => ls.length === 1 ? ls[0].map(id => state.byId[id]) : [...new Set(ls.flat())].map(id => state.byId[id]).sort((a, b) => a.n - b.n)); }
  if (p.drones?.length) { const ls = p.drones.map(d => ix.drone?.[d] || []); consider(ls.reduce((n, l) => n + l.length, 0), () => ls.length === 1 ? ls[0].map(id => state.byId[id]) : [...new Set(ls.flat())].map(id => state.byId[id]).sort((a, b) => a.n - b.n)); }
  if (p.alertOnly && ix.alerted) consider(ix.alerted.length, () => ix.alerted.map(id => state.byId[id]));
  if ((p.from != null || p.to != null) && ix.sorted) {
    const lo = p.from == null ? 0 : lower(fr, p.from), hi = p.to == null ? fr.length : upper(fr, p.to); consider(Math.max(0, hi - lo), () => fr.slice(lo, hi), false);
  }
  return best ? best() : fr;
}
const lower = (fr, t) => { let a = 0, b = fr.length; while (a < b) { const m = (a + b) >> 1; if (fr[m].t < t) a = m + 1; else b = m; } return a; }; // first frame at or after t
const upper = (fr, t) => { let a = 0, b = fr.length; while (a < b) { const m = (a + b) >> 1; if (fr[m].t <= t) a = m + 1; else b = m; } return a; }; // first frame after t
/** The reference scan: every condition, one frame at a time. search() feeds it a shorter list; tests feed it everything and compare. */
export function searchWith(state, p, list) {
  const ent = id => state.entById?.get(id) || state.entities.find(x => x.id === id), is = (e, o) => o === e.group || o === e.kind || o === e.id;
  // several objects mean ANY of them, unless the question says "together" / "with a" / "same frame": then every one must be in the frame
  const wantObj = f => { if (p.together && p.objects.length > 1) { const es = f.ents.map(ent).filter(Boolean); return p.objects.every(o => es.some(e => is(e, o))); } for (const id of f.ents) { const e = ent(id); if (e && p.objects.some(o => is(e, o))) return true; } return false; };
  const nObj = p.not?.objects || [], nZone = p.not?.zones || [], nCol = p.not?.colors || [], nDrone = p.not?.drones || [], cols = p.colors || (p.color ? [p.color] : []), zones = p.zones || (p.zone ? [p.zone] : []), drones = p.drones || (p.drone ? [p.drone] : []);
  const needText = cols.length || nCol.length || p.words.length;
  return list.filter(f => {
    if (p.objects.length && !wantObj(f)) return false;
    if (zones.length && !zones.includes(f.zone)) return false;
    if (nZone.includes(f.zone)) return false;
    if (p.from != null && f.t < p.from) return false;
    if (p.to != null && f.t > p.to) return false;
    if (p.alertOnly && !f.alerts.length) return false;
    if (drones.length && !drones.includes(f.drone)) return false;
    if (nDrone.includes(f.drone)) return false;
    if (p.rules?.length && !f.alerts.some(id => p.rules.includes(alertOf(state, id)?.rule))) return false;
    if (nObj.length && f.ents.some(id => { const e = ent(id); return e && nObj.some(o => is(e, o)); })) return false;
    if (!needText) return true; // the text is only assembled when the question has a colour or a word to look for
    const hay = (f.text + ' ' + f.ents.map(id => entLabel(state, id)).join(' ')).toLowerCase().replace(/gray/g, 'grey');
    if (cols.length && !cols.some(c => wordIn(hay, c))) return false;
    if (nCol.some(c => wordIn(hay, c))) return false;
    return p.words.every(w => wordIn(hay, w));
  });
}
const entityKind = (state, id) => { const e = state.entities.find(x => x.id === id); return e?.kind; };
const rank = a => SEV.indexOf(a.sev) * 1e5 + a.t;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const join = a => a.length < 2 ? a[0] || '' : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const lc = s => s.charAt(0).toLowerCase() + s.slice(1), cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const spanText = p => p.from != null && p.to != null ? `between ${clock(p.from)} and ${clock(p.to)}` : p.from != null ? `after ${clock(p.from)}` : `before ${clock(p.to)}`;


/** Only what happened inside a time window: frames, alerts that overlap it, entities seen in it. */
export function windowState(state, p) {
  const lo = p.from ?? -Infinity, hi = p.to ?? Infinity, inside = t => t >= lo && t <= hi;
  const frames = state.frames.filter(f => inside(f.t)), ids = new Set(frames.map(f => f.id));
  const alerts = state.alerts.filter(a => a.frames.some(id => ids.has(id)));
  const entities = state.entities.filter(e => e.sightings.some(x => ids.has(x.id)));
  return { ...state, frames, alerts, entities };
}
/** One entry per visit: unbroken stretches of sightings, in one zone if a zone is named, never more than VISIT_GAP apart. */
export function visitRuns(e, zone, p = {}) {
  const runs = []; let cur = null, prev = null;
  for (const s of e.sightings) {
    if (p.from != null && s.t < p.from || p.to != null && s.t > p.to) { cur = null; prev = s; continue; }
    const here = !zone || (Array.isArray(zone) ? !zone.length || zone.includes(s.zone) : s.zone === zone);
    if (here && cur && s.t - prev.t <= VISIT_GAP && (!zone || cur.zone === s.zone)) { cur.end = s.t; cur.ids.push(s.id); }
    else if (here) { cur = { zone: s.zone, start: s.t, end: s.t, ids: [s.id] }; runs.push(cur); } else cur = null;
    prev = s;
  }
  return runs;
}
/** Entities that fit the object, colour and words of a question. No time or zone filtering here. */
export function entityMatch(state, p) {
  const l = state.entities.filter(e => (!p.objects.length || p.objects.some(o => o === e.group || o === e.kind)) && (!p.colors?.length || p.colors.includes(e.color)) && p.words.every(w => wordIn(e.label.toLowerCase(), w)) && !(p.not?.objects || []).some(o => o === e.group || o === e.kind) && !(p.not?.colors || []).includes(e.color));
  return p.objects.length || p.words.length || p.colors?.length ? l : state.entities.filter(e => e.group === 'vehicle' && !e.still);
}

export function summarize(state) {
  const { frames, alerts, entities } = state;
  if (!frames.length) return 'The watch has not started.';
  const name = id => lc(entities.find(e => e.id === id)?.label || '');
  const has = r => alerts.filter(a => a.rule === r);
  const art = id => { const n = name(id).replace(/ \d+$/, ''); return n === 'people' ? n : 'a ' + n; };
  const parts = [], used = new Set();
  const intr = [...has('breach'), ...has('tamper')];
  if (intr.length) {
    const who = intr[0].entities[0]; used.add(who);
    const tam = has('tamper')[0], br = has('breach').find(a => a.entities[0] === who);
    parts.push(`${art(who)} ${[br && 'climbed the fence', tam && tam.entities[0] === who && `tried the ${ZONES[tam.zone]} door`].filter(Boolean).join(' and ')} at ${clock(intr.reduce((m, a) => Math.min(m, a.t), 1e9))}`);
  } else if (has('loiter').length) { const l = [...has('loiter')].sort((x, y) => x.t - y.t).filter((a, i, all) => all.findIndex(x => x.zone === a.zone) === i).slice(0, 2); l.forEach(a => used.add(a.entities[0])); parts.push(join(l.map(a => `${art(a.entities[0])} loitered at the ${ZONES[a.zone]} at ${clock(a.t)}`))); }
  else if (has('afterHours').length) { const a = has('afterHours')[0]; parts.push(`${art(a.entities[0])} is on site after hours at the ${ZONES[a.zone]}`); }
  if (has('group').length) { const a = has('group')[0]; parts.push(`a group gathered at the ${ZONES[a.zone]} at ${clock(a.t)}`); }
  const veh = has('repeat').sort((a, b) => b.last - a.last)[0];
  if (veh) { const e = entities.find(x => x.id === veh.entities[0]); parts.push(`a ${lc(e.label)} came by ${e.visits === 2 ? 'twice' : e.visits + ' times'}`); }
  if (has('fire').length) { const a = has('fire')[0]; parts.push(`${name(a.entities.at(-1)) === 'fire' ? 'fire' : 'smoke'} broke out at the ${ZONES[a.zone]}`); }
  if (!parts.length) {
    const top = [...alerts].sort((a, b) => rank(b) - rank(a))[0];
    const seen = entities.filter(e => e.group === 'vehicle' || e.group === 'person').map(e => lc(e.label));
    return top ? `Mostly quiet: ${lc(top.text)}, out of ${plural(frames.length, 'frame')}.` : seen.length ? `All quiet: ${join(seen.slice(0, 3))} seen, no alerts.` : 'All quiet, nothing seen yet.';
  }
  const s = join(parts); return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

/** What the footage can and cannot say, with the frames and times behind it. Wraps the rules below; adds spelling notes, evidence rows and the no-evidence statement. */
export function answer(state, q) {
  const r = answerCore(state, q), p = parseQuery(q, startOf(state), ctxOf(state));
  const evidence = (r.frames || []).filter(id => state.byId[id]).map(id => { const f = state.byId[id]; return { frame: id, time: clock(f.t), zone: ZONES[f.zone], drone: f.drone }; });
  const none = !evidence.length && /^(Nothing in the index|I could not|The footage)/.test(r.text);
  const notes = [...(p.corrected.length ? [`Read ${p.corrected.map(([a, b]) => `"${a}" as "${b}"`).join(', ')}.`] : []), ...(p.relative ? [`"${p.relative.used.trim()}" means ${p.relative.text} of the replay (${clock(p.from)} to ${clock(p.to)}).`] : [])];
  return { ...r, evidence, insufficient: none, notes, text: r.text + (none && !/enough evidence/.test(r.text) ? ' The footage does not provide enough evidence to say more.' : '') + (notes.length ? ' ' + notes.join(' ') : '') };
}
function answerCore(state, q) {
  const { entities, alerts, frames } = state, s = correct(q.toLowerCase().replace(/\s+/g, ' '), vocabFor(state), skipWord).text; // question words are spell-fixed before their shape is read ("whcih drone")
  const ids = l => [...new Set(l)].slice(0, 8);
  const p0 = parseQuery(q, startOf(state), ctxOf(state)), windowed = p0.from != null || p0.to != null;
  if (p0.unclear) return { text: `I can leave out an object, a place, a drone or a colour ("not the fence", "except the dog", "not drone 2", "not blue"), but I cannot leave out "${p0.unclear}". Say what to include instead.`, frames: [] };
  if (p0.unsupported) return { text: `I could not place "${p0.unsupported}": this footage has clock times, from ${clock(frames[0]?.t ?? 0)} to ${clock(frames.at(-1)?.t ?? 0)}, but no dates. Ask with a time instead, like "after 11 PM" or "in the last hour".`, frames: [] };
  if (p0.badTime) return { text: 'I could not read that time. Use 24-hour (23:00) or 11 PM, with hours 0 to 23 and minutes 0 to 59.', frames: [] };
  if (/\b(summar|overview|what happened(?! at)|recap)/.test(s) && !/at \d|gate|garage|fence|pad/.test(s)) {
    if (!windowed) return { text: summarize(state), frames: ids([...alerts].sort((a, b) => rank(b) - rank(a)).slice(0, 4).map(a => a.frames[0])) };
    // a time window: summarise only what happened inside it, never the whole watch
    const w = windowState(state, p0), top = [...w.alerts].sort((a, b) => rank(b) - rank(a)), span = spanText(p0);
    if (!w.frames.length) return { text: `Nothing in the index ${span}.`, frames: [] };
    return { text: top.length ? `${cap(span)}: ${lc(summarize(w))}` : `${cap(span)}: quiet, ${plural(w.frames.length, 'frame')} and no alerts.`, frames: ids(top.slice(0, 4).map(a => a.frames.find(id => w.frames.some(f => f.id === id)) || a.frames[0])) };
  }
  if (/\b(recommend|should i|should we|next step|what now|advice|respond)/.test(s)) {
    const top = [...alerts].sort((a, b) => rank(b) - rank(a)).filter((a, i, l) => l.findIndex(x => x.rule === a.rule) === i).slice(0, 3);
    return top.length ? { groups: [{ title: 'Do this, most urgent first', ordered: true, items: top.map(a => `${a.action} (${RULES[a.rule].name.toLowerCase()}, ${ZONES[a.zone]})`) }], text: top.map(a => `${RULES[a.rule].name}: ${a.action.charAt(0).toLowerCase() + a.action.slice(1)}`).join('. ') + '.', frames: ids(top.map(a => a.frames[0])) } : { text: 'Nothing needs action. Keep the patrol schedule.', frames: [] };
  }
  if (/\b(what|which|list)\b.*\b(objects?|things|entities|seen|detected|spotted)\b/.test(s) && !ZONE.some(([, r]) => r.test(s)) && !OBJ.some(([, r]) => r.test(s))) {
    const l = entities.filter(e => e.group !== 'motion' && !e.still).sort((a, b) => b.sightings.length - a.sightings.length);
    const by = (title, ...g) => ({ title, items: l.filter(e => g.includes(e.group)).sort((a, b) => a.first.t - b.first.t).map(e => `${clock(e.first.t)}  ${e.label}`) });
    return l.length ? { groups: [by('People', 'person'), by('Vehicles', 'vehicle'), by('Other', 'animal', 'hazard', 'item', 'sound')].filter(g => g.items.length), text: l.map(e => `${e.label} (${e.sightings.length}x)`).join(', ') + '.', frames: ids(l.map(e => e.sightings[0].id)) } : { text: 'No objects indexed yet.', frames: [] };
  }
  if (/\b(common|both drones|two drones|all drones|shared|same (?:person|vehicle|car|truck|van))\b/.test(s) && /\bdrones?\b/.test(s)) {
    const want = p0.objects.filter(o => ['person', 'vehicle', 'car', 'truck', 'van'].includes(o)), dn = d => /^d\d$/.test(d || '') ? 'Drone ' + d[1] : 'An added drone';
    const l = commonPoints(state).filter(c => (!want.length || want.some(o => o === c.group || entityKind(state, c.id) === o)) && (!p0.color || state.entities.find(e => e.id === c.id)?.color === p0.color));
    const line = c => `${c.label}: ${dn(c.a.drone)} at the ${ZONES[c.a.zone]} ${clock(c.a.t)} (${c.a.id}), then ${dn(c.b.drone)} at the ${ZONES[c.b.zone]} ${clock(c.b.t)} (${c.b.id})${c.same ? '' : ', a different place'}`;
    const noun = want.includes('person') ? 'person' : want.length ? 'vehicle' : 'person or vehicle';
    return l.length ? { groups: [{ title: 'Seen by more than one drone', items: l.map(line) }], text: `Seen by more than one drone: ${l.map(line).join('; ')}. The match is by description (same kind, colour and label), not by a face or a plate, so it is a likely match and not proof.`, frames: ids(l.flatMap(c => [c.a.id, c.b.id])) } : { text: `No ${noun} has been seen by two drones.`, frames: [] };
  }
  // "which drone saw the van": answer from what each drone actually saw, not from the battery
  if (/\bwhich drones?\b/.test(s) && (p0.objects.length || p0.color || p0.words.length)) {
    const hits = search(state, s.replace(/\bwhich drones?\b/g, ' ')).filter(f => f.drone), by = {};
    for (const f of hits) (by[f.drone] ||= []).push(f);
    const names = Object.keys(by), dn = d => /^d[12]$/.test(d) ? 'Drone ' + d[1] : 'An added drone';
    return names.length ? { text: names.map(d => `${dn(d)}: ${plural(by[d].length, 'frame')} (${by[d].slice(0, 3).map(f => `${f.id} at ${clock(f.t)}, ${ZONES[f.zone]}`).join('; ')}${by[d].length > 3 ? '; and more' : ''})`).join('. ') + '.', frames: ids(hits.map(f => f.id)) } : { text: `Nothing in the index matches "${q.trim().slice(0, 60)}", so no drone has seen it.`, frames: [] };
  }
  if (/\b(battery|altitude|telemetry|charge)\b/.test(s) || (/\bdrones?\b/.test(s) && /\b(status|state|doing|where|docked|flying|returning|now)\b/.test(s))) {
    const f = frames.at(-1), low = frames.reduce((m, x) => x.battery < m.battery ? x : m);
    return { text: `Drone is ${f.dock} at the ${ZONES[f.zone]}, ${f.battery}% battery, ${f.alt} m. Lowest charge was ${low.battery}% at ${clock(low.t)}.`, frames: ids([f.id, low.id]) };
  }
  const p = p0;
  if (p.count || p.repeat) {
    const named = p.words.length || p.color, definite = !named && /\bthe (?:same |that )?(?:person|man|woman|vehicle|car|truck|van)\b/.test(s) && !p.count;
    const need = p.count || definite ? 1 : p.repeat, where = p.zones.length ? ` to the ${p.zones.map(z => ZONES[z]).join(' or ')}` : '', span = windowed ? ' ' + spanText(p) : '';
    const pool = named || p.objects.length ? entityMatch(state, p) : state.entities.filter(e => e.group === 'person' || e.group === 'vehicle');
    const rows = pool.filter(e => !e.still).map(e => ({ e, runs: visitRuns(e, p.zones, p) })).filter(x => x.runs.length >= need).sort((a, b) => b.runs.length - a.runs.length || a.e.first.t - b.e.first.t);
    if (definite && rows.length > 1) { // "did the same vehicle return": several vehicles were seen, so say which came back and which did not, and ask which one was meant
      const back = rows.filter(x => x.runs.length >= 2), line = ({ e, runs }) => `${e.label}: ${runs.length >= 2 ? 'came back' : 'did not come back'} (${plural(runs.length, 'visit')}${where}: ${runs.map(r => clock(r.start)).join(', ')})`;
      return { groups: [{ title: 'Which one did you mean? Here is each', items: rows.map(line) }], text: `${rows.length} candidates, ${back.length} came back. ${rows.map(line).join('. ')}. Say which one you mean to narrow it down.`, frames: ids(rows.flatMap(x => x.runs.map(r => r.ids[0]))), clarify: rows.map(x => x.e.label) };
    }
    if (!rows.length) return { text: p.repeat ? `Nothing in the index shows ${p.objects.includes('person') ? 'anyone' : 'a vehicle'} coming back ${p.repeat > 2 ? p.repeat + ' times' : 'more than once'}${where}${span}.` : `Nothing in the index: no visits${where}${span} for that.`, frames: [] };
    const line = ({ e, runs }) => `${e.label}: ${plural(runs.length, 'visit')}${where} (${runs.map(r => clock(r.start)).join(', ')})`, total = rows.reduce((n, x) => n + x.runs.length, 0);
    return { groups: [{ title: `${plural(total, 'visit')}${where}${span}, ${plural(rows.length, 'visitor')}`, items: rows.map(line) }], text: rows.map(line).join('. ') + '.', frames: ids(rows.flatMap(x => x.runs.map(r => r.ids[0]))) };
  }
  if (p.alertOnly) {
    p.alertOnly = false; const pool = new Set(search(state, { ...p, words: [] }).map(f => f.id));
    const l = alerts.filter(a => a.frames.some(id => pool.has(id))).sort((a, b) => rank(b) - rank(a));
    return l.length ? { groups: [{ title: plural(l.length, 'alert'), items: [...l].sort((a, b) => a.t - b.t).map(a => `${clock(a.t)}  ${RULES[a.rule].name}, ${ZONES[a.zone]}`) }], text: `${plural(l.length, 'alert')}: ${l.slice(0, 4).map(a => a.text).join('; ')}${l.length > 4 ? '; and more' : ''}.`, frames: ids(l.flatMap(a => a.frames.filter(id => pool.has(id)))) } : { text: 'No alerts match.', frames: [] };
  }
  const open = !p.objects.length && !p.colors.length && !p.zones.length && !p.not.objects.length && !p.not.zones.length && !p.not.colors.length && !p.drones.length && !p.words.length && !windowed && !p.drone && !p.rules.length && !p.alertOnly && !p.count && !p.repeat;
  if (open && q.trim()) return { text: 'That is too open to answer from the footage. Name an object (car, person), a place (gate, fence, garage, pad), a time ("after midnight") or an alert type (loitering). For example: "white car at the gate".', frames: [] };
  const hits = search(state, p);
  if (!hits.length) {
    const objs = p.objects.map(o => o === 'hazard' ? 'fire or smoke' : o), dr = (p.drones?.length ? p.drones : p.drone ? [p.drone] : []).map(d => 'drone ' + String(d).replace(/^d/, ''));
    // said the way it was searched: "person and vehicle in the same frame", "person or vehicle", never the question's words reshuffled
    const want = [...(p.rules || []).map(r => RULES[r]?.name.toLowerCase() + ' alert'), objs.length > 1 ? objs.join(p.together ? ' and ' : ' or ') + (p.together ? ' in the same frame' : '') : objs[0], p.colors.join(' or '), p.zones.length && `at the ${p.zones.map(z => ZONES[z]).join(' or ')}`, dr.length && `from ${dr.join(' or ')}`, ...p.not.objects.map(o => 'not ' + o), ...p.not.zones.map(z => `not at the ${ZONES[z]}`), ...p.not.colors.map(c => 'not ' + c), ...(p.not.drones || []).map(d => 'not drone ' + d.slice(1)), ...p.words].filter(Boolean).join(' ') + (windowed ? ' ' + spanText(p) : ''), veh = entities.filter(e => e.group === 'vehicle' && !e.still).map(e => e.label), ppl = entities.filter(e => e.group === 'person').length;
    return { text: `Nothing in the index matches${want ? ` "${want}"` : ''}. It holds ${plural(frames.length, 'frame')}: ${veh.length ? `${plural(veh.length, 'vehicle')} (${join(veh.slice(0, 4).map(lc))})` : 'no vehicles'} and ${ppl === 1 ? '1 person' : ppl + ' people'}.`, frames: [] };
  }
  if (p.objects.length || p.colors.length || p.words.length) {
    const match = entities.filter(e => e.sightings.some(x => hits.some(h => h.id === x.id)) && (!p.objects.length || p.objects.some(o => o === e.group || o === e.kind)) && (!p.colors.length || p.colors.includes(e.color)) && p.words.filter(w => wordIn(e.label.toLowerCase(), w)).length >= (p.objects.length ? 0 : p.words.length ? 1 : 0));
    const best = p.words.length ? match.filter(e => p.words.some(w => wordIn(e.label.toLowerCase(), w))) : [];
    const l = (best.length ? best : match).slice(0, 3);
    if (l.length) {
      // the sentence is built from the sightings that are IN the returned frames, so what is said is exactly what is shown (a drone, place or time that was filtered out is never described)
      const hitIds = new Set(hits.map(f => f.id));
      const line = e => { const sg = e.sightings.filter(x => hitIds.has(x.id)), partial = sg.length < e.sightings.length, runs = p.zones.length || windowed || partial ? visitRuns({ sightings: sg }, p.zones, p) : null,
          at = runs ? runs.map(r => r.start === r.end ? clock(r.start) : clock(r.start) + ' to ' + clock(r.end)).join(', ') : e.first.t === e.last.t ? clock(e.first.t) : clock(e.first.t) + ' to ' + clock(e.last.t),
          where = p.zones.length ? ` at the ${p.zones.map(z => ZONES[z]).join(' or ')}` : runs ? ` at the ${join([...new Set(sg.map(x => ZONES[x.zone]))])}` : '';
        return `${e.label}: ${plural(runs ? runs.length : e.visits, 'visit')}${where}, ${runs ? at : (e.first.t === e.last.t ? 'at ' : '') + at}${runs ? '' : ', ' + join([...new Set(e.sightings.map(x => ZONES[x.zone]))])}`; };
      const definite = !p.color && !p.words.length && /\bthe (?:person|man|woman|vehicle|car|truck|van)\b/.test(s) && /\b(do|did|does|doing|done|happen\w*|go|went)\b/.test(s);
      return { text: l.map(line).join('. ') + '.' + (definite && l.length > 1 ? ` More than one matches, so each is shown. Say which one you mean.` : ''), frames: ids(hits.map(f => f.id)), ...(definite && l.length > 1 ? { clarify: l.map(e => e.label) } : {}) };
    }
  }
  return { groups: [{ title: plural(hits.length, 'frame'), items: hits.map(f => `${clock(f.t)}  ${f.text}`) }], text: `${plural(hits.length, 'frame')}: ${hits.slice(0, 3).map(f => `${f.text} (${clock(f.t)})`).join('; ')}${hits.length > 3 ? '; and more' : ''}.`, frames: ids(hits.map(f => f.id)) };
}

/** Is an AI sentence backed by the footage? Times, vehicles, animals and colours it names must exist in the index, the question or the rule answer.
 *  This is a check on the words, not proof the sentence is true: it catches invented subjects and times, not every wrong sentence. */
const CLAIM = /\b(truck|lorry|van|bus|motorcycle|motorbike|bicycle|cyclist|dog|cat|horse|helicopter|ambulance|police|taxi|f-?150|ford|gun|weapon|knife|red|blue|green|yellow|orange|black|white|silver|grey|gray|brown|pink|purple)\b/g;
export function grounded(text, state, question = '', factsText = '') {
  const t = String(text || '').toLowerCase();
  const seen = new Set([...state.frames.map(f => clock(f.t)), ...state.alerts.map(a => clock(a.t))]);
  const known = [question, factsText, ...state.frames.map(f => f.text), ...state.entities.map(e => e.label)].join(' ').toLowerCase();
  for (const [x] of t.matchAll(/\b\d{1,2}:\d{2}\b/g)) { const n = x.padStart(5, '0'); if (!seen.has(n) && !known.includes(x)) return false; }
  for (const [x] of t.matchAll(CLAIM)) if (!known.includes(x.replace('-', '')) && !known.includes(x)) return false;
  return true;
}
export function triage(state, a) {
  const n = a.frames.length, v = a.sev === 'critical' || n >= 2 ? 'Likely real' : 'Needs a look';
  return { verdict: v, reason: `${plural(n, 'frame')} of evidence, ${a.reasons[0]}`, action: a.action };
}

export function context(state) {
  const n = id => state.entities.find(e => e.id === id)?.label;
  const dn = d => /^d[12]$/.test(d || '') ? 'drone ' + d[1] : 'an added drone';
  return ['FRAMES (id, time, drone, place)', ...state.frames.map(f => `${f.id} ${clock(f.t)} ${dn(f.drone)} ${ZONES[f.zone]} alt ${f.alt}m bat ${f.battery}% ${f.dock} | ${f.text}`),
    'ALERTS', ...state.alerts.map(a => `${a.sev} ${a.rule} | ${a.text} | ${a.reasons.join(', ')} | ${a.frames.join(' ')} | do: ${a.action}`),
    'SEEN BY MORE THAN ONE DRONE', ...(commonPoints(state).map(c => `${c.label}: ${dn(c.a.drone)} at ${ZONES[c.a.zone]} ${clock(c.a.t)} (${c.a.id}), then ${dn(c.b.drone)} at ${ZONES[c.b.zone]} ${clock(c.b.t)} (${c.b.id})`)),
    'ENTITIES', ...state.entities.map(e => `${n(e.id)} | ${e.visits} visits | ${e.sightings.map(s => clock(s.t) + ' ' + s.zone).join(', ')}`)].join('\n').slice(0, 16000);
}
