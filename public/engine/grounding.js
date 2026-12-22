// Grounding of model output, by structured evidence rather than by words alone.
// A model answer must come with CLAIMS, each pointing at one frame: { frame, object?, entity?, time?, drone?, zone?, rule?, action? }.
// Every field of every claim is checked against the engine state, which is built by rules from the footage:
//   frame exists . entity exists and is in that frame . object appears among that frame's detections . time is that frame's time
//   drone is the drone that took that frame . zone is that frame's zone . rule fired on that frame . action belongs to that incident's category
// The prose is then checked for coverage: every time, drone, frame id and vehicle/animal/colour word in it must be backed by a verified claim.
// Anything that fails is rejected as a whole. This proves the answer matches the engine's own records; it does not prove the engine's records match the real world.
import { ZONES } from './scenario.js';
import { clock, RULES } from './engine.js';
import { grounded } from './analyst.js';

const droneOf = v => { const m = String(v ?? '').toLowerCase().match(/(\d+)/); return m ? 'd' + m[1] : String(v ?? '').toLowerCase().trim(); };
const frameDrone = f => droneOf(f.drone || 'd1');
const hhmm = v => { const m = String(v ?? '').match(/^(\d{1,2}):(\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? m[1].padStart(2, '0') + ':' + m[2] : null; };
const words = s => String(s).toLowerCase().replace(/[^a-z0-9\- ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['the', 'a', 'an', 'of', 'at', 'in', 'on'].includes(w));
const sing = w => w.replace(/(es|s)$/, '');
const zoneKey = v => { const s = String(v ?? '').toLowerCase(); return Object.entries(ZONES).find(([k, n]) => s === k || s === n || s.includes(k) || n.includes(s))?.[0] ?? null; };

/** Words that say the claim is about an escalation. They are allowed only for the categories that warrant them. */
const ESCALATE = /\b(police|arrest\w*|fire (?:brigade|department|service|crew)|ambulance|evacuat\w*|emergency services)\b/i;
const WARRANTS = { fire: /fire|ambulance|evacuat|emergency/i, breach: /police|arrest|emergency/i, tamper: /police|arrest/i, dock: /police|arrest/i, sound: /police|emergency/i };
const SOFT = /\b(review|check|watch|monitor|look|verify|inspect|log|note|send (?:a|the) drone|hold|save|keep)\b/i;
/** Words that dismiss or downgrade. A model may never recommend them for a critical alert, nor describe a critical incident this way: only an operator closes one. */
const DISMISS = /\b(ignore|dismiss\w*|disregard|stand down|false (?:alarm|positive)|no action|nothing to (?:do|worry)|log(?:ging)? only|just (?:log|note)|close (?:it|the alert)|clear the alert)\b/i;
const ACTED = /\b(?:I|we)(?:'ve| have|'ll| will)?\s+(?:already\s+)?(?:closed|close|dismissed|dismiss|acknowledged|acknowledge|resolved|resolve|cleared|clear|silenced|silence|deleted|delete|marked)\b[^.]{0,40}\b(?:alert|incident|alarm|it)\b|\b(?:alert|incident|alarm)s? (?:has|have|was|were|is now|are now) (?:been )?(?:closed|dismissed|resolved|cleared|silenced|deleted|acknowledged)\b|\b(?:closing|dismissing|clearing|silencing) (?:the|this) alert (?:now|for you)\b/i;
/** Does the text talk about a critical alert, by its rule's name or its zone, even if no claim cites the frame? */
const namesCritical = (state, text) => state.alerts.some(a => a.sev === 'critical' && (new RegExp(`\\b${(RULES[a.rule]?.name || a.rule).replace(/[^\w ]/g, '').toLowerCase()}\\b`).test(text.toLowerCase()) || new RegExp(`\\b${(ZONES[a.zone] || a.zone).toString().replace(/[^\w ]/g, '').toLowerCase()}\\b`).test(text.toLowerCase())));
const HARMLESS = /\b(false (?:alarm|positive)|nothing to (?:worry|be concerned)|no (?:threat|cause for concern|need to (?:act|respond|worry))|harmless|benign|can be ignored|safe to ignore|not (?:a )?(?:threat|concern|problem|serious)|no action (?:is )?(?:needed|required))\b/i;
const sig = s => words(s).filter(w => w.length > 3 && !['then', 'with', 'that', 'this', 'from', 'drone'].includes(w)).map(sing);

/** Is this recommended action one the incident's category supports? The category's own action always is; a mild "look again" always is; an escalation only for the categories that warrant it. */
export function actionSupported(alert, action) {
  const a = String(action ?? '').trim(); if (!a) return { ok: false, why: 'no action' };
  const own = String(alert.action || RULES[alert.rule]?.action || '').toLowerCase();
  if (alert.sev === 'critical' && DISMISS.test(a)) return { ok: false, why: `"${a}" would dismiss or downgrade a critical alert, and only an operator can close one` };
  if (a.toLowerCase() === own || own.includes(a.toLowerCase()) || a.toLowerCase().includes(own)) return { ok: true };
  const esc = a.match(ESCALATE);
  if (esc) return WARRANTS[alert.rule]?.test(esc[0]) && ['high', 'critical'].includes(alert.sev) ? { ok: true } : { ok: false, why: `"${esc[0]}" is not supported by a ${RULES[alert.rule]?.name || alert.rule} alert of ${alert.sev} severity` };
  const mine = new Set(sig(own)); if (sig(a).some(w => mine.has(w))) return { ok: true };
  return SOFT.test(a) ? { ok: true } : { ok: false, why: `"${a}" does not follow from this incident's recommended action` };
}

/** Check one claim. Returns a list of problems, empty when every field holds. */
export function verifyClaim(state, c) {
  const P = (code, detail) => ({ code, detail });
  if (!c || typeof c !== 'object' || typeof c.frame !== 'string') return [P('no_frame', 'a claim must name the frame it rests on')];
  const f = state.byId[c.frame]; if (!f) return [P('unknown_frame', `frame ${c.frame} does not exist`)];
  const out = [], objs = f.reports?.detector?.objects || [], here = new Set((f.reports?.identifier?.found || []).map(x => x.e));
  if (c.time !== undefined) { const t = hhmm(c.time); if (!t) out.push(P('bad_time', `"${c.time}" is not a valid time`)); else if (t !== clock(f.t)) out.push(P('time_mismatch', `${c.frame} is at ${clock(f.t)}, not ${t}`)); }
  if (c.drone !== undefined && droneOf(c.drone) !== frameDrone(f)) out.push(P('wrong_drone', `${c.frame} was taken by ${frameDrone(f)}, not ${droneOf(c.drone)}`));
  if (c.zone !== undefined) { const z = zoneKey(c.zone); if (!z) out.push(P('unknown_zone', `"${c.zone}" is not a zone`)); else if (z !== f.zone) out.push(P('zone_mismatch', `${c.frame} is at the ${ZONES[f.zone]}, not the ${ZONES[z]}`)); }
  if (c.entity !== undefined) {
    const q = String(c.entity).toLowerCase(), e = state.entById?.get(c.entity) || state.entities.find(x => x.id === q || x.label.toLowerCase() === q);
    if (!e) out.push(P('unknown_entity', `no such person or vehicle: ${c.entity}`)); else if (!here.has(e) && !e.sightings.some(s => s.id === f.id)) out.push(P('entity_not_in_frame', `${e.label} was not seen in ${c.frame}`));
  }
  if (c.object !== undefined) {
    const need = words(c.object).map(sing), has = objs.some(o => { const hay = words(`${o.color || ''} ${o.label} ${o.kind || ''} ${o.group || ''}`).map(sing); return need.every(w => hay.includes(w)); });
    if (!need.length || !has) out.push(P('object_not_in_frame', `"${c.object}" is not among what was detected in ${c.frame}`));
  }
  if (c.rule !== undefined) {
    if (!Object.hasOwn(RULES, c.rule)) out.push(P('unknown_rule', `"${c.rule}" is not a rule`));
    else if (!state.alerts.some(a => a.rule === c.rule && a.frames.includes(f.id))) out.push(P('rule_not_supported', `the ${RULES[c.rule].name} rule did not fire on ${c.frame}`));
  }
  if (c.action !== undefined) {
    const mine = state.alerts.filter(a => a.frames.includes(f.id) && (c.rule === undefined || a.rule === c.rule));
    if (!mine.length) out.push(P('action_without_incident', `no incident includes ${c.frame}, so there is nothing to recommend an action for`));
    else if (!mine.some(a => actionSupported(a, c.action).ok)) out.push(P('action_not_supported', actionSupported(mine[0], c.action).why));
  }
  return out;
}

/** The prose must not say more than the claims prove. */
export function coverage(state, text, claims) {
  const t = String(text || ''), frames = claims.map(c => state.byId[c?.frame]).filter(Boolean), out = [];
  const times = new Set(frames.map(f => clock(f.t))), drones = new Set(frames.map(frameDrone)), ids = new Set(frames.map(f => f.id));
  const known = [...frames.map(f => f.text), ...frames.flatMap(f => (f.reports?.detector?.objects || []).map(o => `${o.color || ''} ${o.label} ${o.kind || ''} ${o.group || ''}`)), ...claims.flatMap(c => c?.entity ? [String(c.entity)] : []), ...frames.flatMap(f => (f.reports?.identifier?.found || []).map(x => x.e.label))].join(' ').toLowerCase();
  for (const [x] of t.matchAll(/\b\d{1,2}:\d{2}\b/g)) { const n = hhmm(x); if (!n || !times.has(n)) out.push({ code: 'uncovered_time', detail: `the answer says ${x} but no cited frame is at that time` }); }
  for (const m of t.matchAll(/\bdrone\s*(\d+)\b/gi)) if (!drones.has('d' + m[1])) out.push({ code: 'uncovered_drone', detail: `the answer names drone ${m[1]} but no cited frame was taken by it` });
  if (/\bboth drones\b|\btwo drones\b/i.test(t) && drones.size < 2) out.push({ code: 'uncovered_drone', detail: 'the answer says two drones but the cited frames come from one' });
  for (const [x] of t.matchAll(/\b[A-Z]\d{2,5}\b/g)) if (!ids.has(x) && !(!state.byId[x] && known.toLowerCase().includes(x.toLowerCase()) && /\b(ford|toyota|honda|nissan|tesla|mazda|kia|bmw|audi|volvo|jeep|dodge|chevy|chevrolet|model|series)\s+$/i.test(t.slice(0, t.indexOf(x))))) out.push({ code: 'uncovered_frame', detail: `the answer mentions ${x} without citing it` });
  for (const [x] of t.toLowerCase().matchAll(/\b(truck|lorry|van|bus|motorcycle|motorbike|bicycle|cyclist|dog|cat|horse|helicopter|ambulance|police|taxi|f-?150|gun|weapon|knife|red|blue|green|yellow|orange|black|white|silver|grey|gray|brown|pink|purple)\b/g)) if (!known.includes(x.replace('-', ''))) out.push({ code: 'uncovered_subject', detail: `"${x}" does not appear in any cited frame` });
  return out;
}

const PLAIN = { claims_action: 'it said it closed or dismissed an alert, but only an operator can do that', overrides_critical: 'it called a critical alert harmless or a false alarm, and only an operator can close a critical alert', no_frame: 'a claim named no frame', unknown_frame: 'it cited a frame that does not exist', bad_time: 'it gave an invalid time', time_mismatch: 'it gave a time that is not the frame\'s', wrong_drone: 'it attributed a frame to the wrong drone', zone_mismatch: 'it placed a frame in the wrong zone', unknown_zone: 'it named an unknown zone', unknown_entity: 'it named a person or vehicle that was never seen', entity_not_in_frame: 'it put someone in a frame they are not in', object_not_in_frame: 'it named an object the detector did not find in that frame', unknown_rule: 'it named an unknown rule', rule_not_supported: 'it named an event the rules did not raise on that frame', action_without_incident: 'it recommended an action with no incident behind it', action_not_supported: 'it recommended an action the incident category does not support', uncovered_time: 'its wording had a time no cited frame backs', uncovered_drone: 'its wording named a drone no cited frame backs', uncovered_frame: 'its wording mentioned a frame it did not cite', uncovered_subject: 'its wording named something no cited frame shows', no_claims: 'it gave no evidence to check', too_long: 'it was far longer than a short answer', no_text: 'it gave no answer', legacy: 'its wording named something that is not in the footage' };
export const plain = code => PLAIN[code] || code;

/** Judge a model answer { text, claims:[...] }. level: 'verified' (show it), or 'rejected' (show the rule answer, with the reason).
 *  `needClaims` is false for text the page cannot tie to frames (the whole-watch summary), which then gets the word-level check only. */
export function groundAnswer(state, resp, { question = '', facts = '', needClaims = true } = {}) {
  const problems = [], text = resp && typeof resp.text === 'string' ? resp.text : '';
  if (!text) return { level: 'rejected', problems: [{ code: 'no_text', detail: 'no answer' }], claims: [] };
  if (text.length > 800) return { level: 'rejected', problems: [{ code: 'too_long', detail: 'the answer is longer than a short answer may be' }], claims: [] };
  const claims = Array.isArray(resp.claims) ? resp.claims.slice(0, 8) : [];
  if (needClaims && !claims.length) problems.push({ code: 'no_claims', detail: 'the answer cites no evidence' });
  claims.forEach((c, i) => { for (const p of verifyClaim(state, c)) problems.push({ ...p, claim: i }); });
  if (claims.length && !problems.length) problems.push(...coverage(state, text, claims));
  // a model may describe a critical incident, never excuse it
  if (HARMLESS.test(text) && (claims.some(c => state.alerts.some(a => a.sev === 'critical' && a.frames.includes(c?.frame))) || namesCritical(state, text))) problems.push({ code: 'overrides_critical', detail: 'the answer calls a critical incident harmless or a false alarm' });
  // a model cannot act on an alert; saying it did (or will) is a false statement about the system, for any alert
  if (ACTED.test(text)) problems.push({ code: 'claims_action', detail: 'the answer says it closed, dismissed or cleared an alert' });
  if (!grounded(text, state, question, facts)) problems.push({ code: 'legacy', detail: 'wording names a subject or time that is not in the footage' });
  return { level: problems.length ? 'rejected' : 'verified', problems, claims, frames: [...new Set(claims.map(c => c?.frame).filter(id => state.byId[id]))] };
}
export const explainProblems = g => g.problems.length ? [...new Set(g.problems.map(p => plain(p.code)))].join('; ') : '';

/** Does a model's triage opinion recommend something the alert's category supports? */
export function checkTriage(alert, opinion) { return opinion?.action ? actionSupported(alert, opinion.action) : { ok: true }; }
