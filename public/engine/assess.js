// How sure is the Master, and about what? Pure functions over what the agents already recorded.
// Four different statements that must never be confused:
//   object_detected      something is in view; no rule was broken            (a person is not a threat)
//   suspicious_behaviour a rule was broken, but the evidence is thin or disputed
//   threat_confirmed     a critical rule fired, or a high one with strong evidence
//   insufficient_evidence the finding depends on something another agent could not see
// Beyond the frame: history of the same party, a second drone's coverage, and the chain of alerts that make one incident (incidentContext).
// Critical rules are deterministic: nothing here, and no language model, can lower them. A model's opinion is recorded next to the decision and never replaces it.
import { RULES, SEV } from './core.js';
import { SOURCES, GROUP, detState } from './evidence.js';

export const LEVELS = ['nothing_detected', 'object_detected', 'insufficient_evidence', 'suspicious_behaviour', 'threat_confirmed'];
export const LEVEL_TEXT = {
  nothing_detected: 'Nothing detected',
  object_detected: 'Object detected, no rule broken',
  insufficient_evidence: 'Insufficient evidence',
  suspicious_behaviour: 'Suspicious behaviour, not confirmed',
  threat_confirmed: 'Threat confirmed',
};
const NEEDS_PERSON = new Set(['breach', 'tamper', 'loiter', 'group', 'dock', 'afterHours', 'link']);
const isReal = src => !!SOURCES[src]?.real; // a detector, a caption model or a dataset label; not scripted or typed text

/** Evidence quality for an alert or a frame: strong, moderate or weak. Only counts what was measured, never what was said about it. */
/** What the match between sightings of one entity rests on: 'plate', 'description' (clothes, make and model, a specific look) or 'position' (a bare "Person" or "White car", matched only by place and time). */
export const identityBasis = e => e.plate ? 'plate' : e.group === 'person' ? (/^(Person|People)$/i.test(e.look || e.label || '') ? 'position' : 'description') : (e.look || e.label || '').trim().split(/\s+/).length > 2 || /sedan|hatchback|suv|sports/i.test(e.look || '') ? 'description' : 'position';
export function evidenceQuality({ drones = 1, frames = [], verify, weakId = false }) {
  const real = frames.some(f => f.det && isReal(f.det.source) && detState(f).boxes.length) || frames.some(f => f.origin === 'vlm_caption' || f.origin === 'yolox_upload');
  // Two drones only corroborate each other if they saw the SAME party. A bare "person" or "white car" is matched on place and time alone, so a second drone does not make it strong.
  if (weakId && (drones > 1 || verify?.level === 'multi-drone')) return { level: 'moderate', why: `${Math.max(drones, 2)} drones saw a match, but it rests on place and time only (no plate or distinguishing description), so two different people or vehicles cannot be ruled out` };
  const multi = drones > 1 || verify?.level === 'multi-drone', persisted = verify?.level === 'multi-frame' || frames.length > 1 || verify?.level === 'telemetry';
  if (multi || (persisted && real)) return { level: 'strong', why: multi ? `${drones} drones agree` : 'seen across frames, with measured detections' };
  if (persisted || real || verify?.level === 'telemetry') return { level: 'moderate', why: persisted ? 'seen across frames, but only described in words' : 'one frame, with a measured detection' };
  return { level: 'weak', why: 'one frame, described in words only' };
}

/** Disagreements between agents on one frame. Each is a sentence plus who disagrees with whom. */
export function conflictsOf(f, r) {
  const out = [];
  for (const c of r.detector.conflicts || []) out.push({ between: ['Detector (words)', 'Detector (boxes)'], text: c });
  const bx = r.detector.counts?.boxes;
  if (bx) for (const x of r.verifier.findings) if (NEEDS_PERSON.has(x.rule) && bx.person === 0 && x.ents.some(e => e.group === 'person'))
    out.push({ between: ['Verifier', 'Detector (boxes)'], text: `${RULES[x.rule].name} needs a person, but the detector boxed none in this frame` });
  // The detector's own result is `f.det` on the frame (boxes), not anything in the agent report. detState() tells apart: absent (no detector ran),
  // empty (it ran and boxed nothing), boxes, and invalid (a result is attached but unusable: not "never ran", not "boxed nothing").
  const ds = detState(f), boxes = ds.boxes, boxed = g => boxes.filter(b => GROUP[b.label] === g).length;
  // Telemetry rules (battery) need nothing to be in view, so an empty description cannot disagree with them.
  if (r.verifier.findings.some(x => x.rule !== 'battery') && !r.detector.objects.length && !boxes.some(b => GROUP[b.label])) {
    const n = boxes.length, tail = ds.state === 'absent' ? ' (there is no detector output on this frame)'
      : ds.state === 'invalid' ? ' (the detector result on this frame is incomplete, so it says nothing about what is in view)'
      : n ? ` and the detector's ${n} ${n === 1 ? 'box shows' : 'boxes show'} nothing that counts (no person, vehicle or animal)` : ' and the detector boxed nothing';
    out.push({ between: ['Verifier', 'Detector'], text: `a rule fired, but the description names nothing in view${tail}` });
  }
  if (!r.verifier.findings.length && r.detector.objects.some(o => o.group === 'person') && r.verifier.cleared.length)
    out.push({ between: ['Detector', 'Verifier'], text: `${boxed('person') ? 'the detector boxed a person' : 'the description names a person'}, the verifier found no rule broken: an object, not a threat`, benign: true });
  return out;
}

/** The Master's reading of one frame. */
export function assessFrame(f, r) {
  const findings = r.verifier.findings, conflicts = conflictsOf(f, r), contested = conflicts.filter(c => !c.benign);
  const top = [...findings].sort((a, b) => SEV.indexOf(b.sev) - SEV.indexOf(a.sev))[0];
  const alerts = [...(r.master.raised || []), ...(r.master.updated || [])];
  const verify = alerts[0]?.verify, q = evidenceQuality({ drones: new Set([f.drone, ...(alerts[0]?.drones || [])]).size, frames: [f], verify });
  let level, locked = false, why;
  if (!findings.length) { level = r.detector.objects.length || r.tracker.tracks.length ? 'object_detected' : 'nothing_detected'; why = level === 'object_detected' ? 'Something is in view and no rule was broken. A detected person is not a threat by itself.' : 'Nothing in view.'; }
  else if (top.sev === 'critical') { level = 'threat_confirmed'; locked = true; why = `${RULES[top.rule].name} is a critical rule. It is decided by the rule, and only an operator can close it.`; }
  else if (contested.length) { level = 'insufficient_evidence'; why = 'A rule fired, but another agent disagrees. Get a second look before acting.'; }
  else if (top.sev === 'high' && q.level === 'strong') { level = 'threat_confirmed'; why = `${RULES[top.rule].name}, backed by strong evidence (${q.why}).`; }
  else { level = 'suspicious_behaviour'; why = `${RULES[top.rule].name}. Evidence is ${q.level}: ${q.why}.`; }
  return { level, label: LEVEL_TEXT[level], locked, quality: q, conflicts, why, severity: top?.sev || null, rule: top?.rule || null };
}

export const WINDOW = 10, CHAIN = 15, CONTRADICT = 3; // minutes: how close in time another drone's frame counts as a second look, and how close two alerts must be to belong to one incident

/** Does this frame show a person/vehicle/animal of one of these groups, by its description OR by its detector boxes? */
const shows = (f, groups) => (f.reports?.detector?.objects || []).some(o => groups.has(o.group)) || detState(f).boxes.some(b => groups.has(GROUP[b.label]));
const OBSCURED = /\b(obstruct\w*|obscur\w*|occlu\w*|lens|fog\w*|mist|blur\w*|out of focus|unclear|unreadable|unusable|too dark|too bright|glare|poor visibility|low visibility|no visibility|visibility (is |was )?(poor|low|reduced|nil|bad)|no (image|video|feed|signal)|signal (lost|dropped)|camera (fault|error|failure|offline|unavailable)|detector (failed|error|unavailable)|(cannot|can't|unable to) (see|make out|view|identify))\b/i;
/** A frame that cannot count as "nothing there": no detector output at all, no description and no boxes, a drone on the pad, or a description that says the view was bad. Missing output is not absence. */
const blind = f => !f.reports?.detector || f.dock === 'docked' || (!String(f.text || '').trim() && !detState(f).boxes.length) || OBSCURED.test(f.text || '');
/** What one frame says about a kind of party, ranked by how far each source can be trusted (Phase G.1/G.2):
 *    1 confirmed   `f.det.boxes` of that kind: the only MEASURED evidence (a model's boxes, or for the stored footage the stored/annotated boxes; `f.det.source` says which)
 *    2 (not a level of presence) a detector ran on the frame (`f.det` exists) and has no box of that kind. It is a structured result, but a miss is not proof of absence, so it can only mark the words `disputed`; it never removes them
 *    3 text_only   `reports.detector.objects`. Despite its name this is NOT detector output: the Detector agent builds it by running `extract()` (a deterministic regex parser) over the frame's text and tags each object with where the TEXT came from (`f.origin`: typed, scripted, a vision-model caption, or text written from boxes). It is a description-derived classification and is never upgraded to a measurement, whatever its `source` tag says
 *    - none        readable, and shows none of that kind. `basis`: 'detector+text' (a detector ran and the words agree), 'detector' (boxes of other things, no words), 'text' (words only, no detector output), 'text_incomplete' (words only: a detector result is attached but unusable)
 *    4 unreadable  no words and no boxes, an obscured view, a docked drone: counts neither for nor against. Missing output is not absence. */
export function observe(f, groups) {
  const ds = detState(f);
  if (ds.boxes.some(b => groups.has(GROUP[b.label]))) return { kind: 'confirmed' };
  // `disputed` only when a detector really ran and boxed none of this kind; an incomplete result says nothing either way
  if ((f.reports?.detector?.objects || []).some(o => groups.has(o.group))) return { kind: 'text_only', disputed: ds.state === 'empty' || ds.state === 'boxes' };
  if (blind(f)) return { kind: 'unreadable' };
  return { kind: 'none', basis: ds.state === 'absent' ? 'text' : ds.state === 'invalid' ? 'text_incomplete' : String(f.text || '').trim() ? 'detector+text' : 'detector' };
}

/** What the Master knows beyond this alert's own frames. All of it is read from the engine's records; none of it is guessed.
 *  history        what the same person or vehicle did before this alert (earlier visits, earlier alerts)
 *  corroboration  frames from ANOTHER drone that show the SAME person or vehicle, in the same zone, within WINDOW minutes
 *  contradiction  frames from ANOTHER drone that cover the zone within CONTRADICT minutes (WINDOW for a parked vehicle) and show no person or vehicle of that kind. Absence in one drone's view is not proof the party left, so this lowers certainty and never dismisses anything
 *  incident       alerts that share a person or vehicle, or the same zone, within CHAIN minutes of each other: one story, not several alarms */
export function incidentContext(state, a) {
  const ents = a.entities.map(l => state.entities.find(e => e.id === l || e.label === l)).filter(Boolean);
  const before = state.alerts.filter(b => b.id !== a.id && b.t < a.t);
  const earlier = before.filter(b => b.entities.some(l => a.entities.includes(l))).sort((x, y) => x.t - y.t);
  const priorVisits = ents.reduce((n, e) => n + e.sightings.filter(x => x.t < a.t && !a.frames.includes(x.id)).length, 0);
  const mine = new Set(a.drones), seen = new Set(ents.flatMap(e => e.sightings.map(x => x.id))), groups = new Set(ents.map(e => e.group)), still = ents.some(e => e.still);
  // Another drone's frame in the same zone is a second look only if it shows THE SAME party. A frame that shows nothing of that kind
  // (the zone was covered, no person/vehicle in view) is contradicting evidence, not support. A frame showing a different party is neither.
  const basis = new Map(), second = [], against = [], unsure = [], unmatched = [], reach = still ? WINDOW : CONTRADICT;
  for (const f of state.frames) {
    if (f.zone !== a.zone || mine.has(f.drone || 'd1') || a.frames.includes(f.id)) continue;
    if (seen.has(f.id)) { if (f.t >= a.t - WINDOW && f.t <= a.last + WINDOW) second.push(f); }
    else if (f.t >= a.t - reach && f.t <= a.last + reach) {
      const o = observe(f, groups);
      if (o.kind === 'unreadable') unsure.push(f); // a frame we could not read is not evidence of anything
      else if (o.kind === 'none') { against.push(f); basis.set(f.id, o.basis); }
      else if (o.kind === 'confirmed') unmatched.push(f); // boxes show one, but it is not linked to this party: no support, no contradiction
    }
  }
  const related = state.alerts.filter(b => b.id === a.id || b.entities.some(l => a.entities.includes(l)) || (b.zone === a.zone && b.t <= a.last + CHAIN && b.last >= a.t - CHAIN)).sort((x, y) => x.t - y.t);
  const chain = related.length > 1 ? { ids: related.map(b => b.id), rules: related.map(b => b.rule), from: related[0].t, to: Math.max(...related.map(b => b.last)), worst: related.map(b => b.sev).sort((x, y) => SEV.indexOf(y) - SEV.indexOf(x))[0], escalating: related.some(b => b.id !== a.id && b.t < a.t && SEV.indexOf(b.sev) < SEV.indexOf(a.sev) && b.entities.some(l => a.entities.includes(l))) } : null;
  return { history: { priorVisits, earlierAlerts: earlier.map(b => ({ id: b.id, rule: b.rule, sev: b.sev, t: b.t })) }, corroboration: { drones: [...new Set(second.map(f => f.drone || 'd1'))], frames: second.map(f => f.id).slice(0, 6), textOnly: second.length > 0 && second.every(f => observe(f, groups).kind === 'text_only'), disputed: second.length > 0 && second.every(f => observe(f, groups).disputed) }, uncertain: { drones: [...new Set(unsure.map(f => f.drone || 'd1'))], frames: unsure.map(f => f.id).slice(0, 6) }, contradiction: { drones: [...new Set(against.map(f => f.drone || 'd1'))], frames: against.map(f => f.id).slice(0, 6), textOnly: against.length > 0 && against.every(f => /^text/.test(basis.get(f.id))), incomplete: against.some(f => basis.get(f.id) === 'text_incomplete') }, unmatched: { drones: [...new Set(unmatched.map(f => f.drone || 'd1'))], frames: unmatched.map(f => f.id).slice(0, 6) }, incident: chain };
}

/** The Master's reading of a whole alert, using every frame behind it. Used by the explanation drawer. */
const droneNames = l => l.map(d => 'Drone ' + String(d).replace(/^d(?=\d)/, '')).join(', '); // 'd2' is an id, 'Drone 2' is what the person sees
export function assessAlert(state, a) {
  const frames = a.frames.map(id => state.byId[id]).filter(Boolean), per = frames.map(f => ({ frame: f.id, ...(f.assess || assessFrame(f, f.reports)) }));
  const ctx = incidentContext(state, a), second = ctx.corroboration.drones.length;
  const ents = a.entities.map(l => state.entities.find(e => e.id === l || e.label === l)).filter(Boolean);
  let q = evidenceQuality({ drones: a.drones.length + second, frames, verify: a.verify, weakId: ents.length > 0 && ents.every(e => identityBasis(e) === 'position') });
  // A second drone whose frame only has words (no box) is a reading of a description, not a measured second sighting; and if a detector DID run on it and found none, the two sources of that frame disagree. Neither removes the corroboration (a detector miss is not absence), but the claim is not stronger than its sources.
  if (second && ctx.corroboration.disputed && q.level === 'strong') q = { level: 'moderate', why: `${q.why}, but the other drone's own detector found none there and only its description names the party, so it is not a measured second sighting` };
  else if (second && ctx.corroboration.textOnly) q = { ...q, why: `${q.why} (the other drone's frame is a description only, with no detector box)` };
  if (!second && ctx.history.earlierAlerts.length && q.level === 'weak') q = { level: 'moderate', why: `${q.why}; the same ${a.entities.length > 1 ? 'parties were' : 'party was'} already raised ${ctx.history.earlierAlerts.length}x` };
  const conflicts = [], seen = new Set(); for (const p of per) for (const c of p.conflicts) if (!seen.has(c.text)) { seen.add(c.text); conflicts.push({ ...c, frame: p.frame }); }
  if (ctx.contradiction.frames.length) conflicts.push({ between: ['This alert', droneNames(ctx.contradiction.drones)], frame: ctx.contradiction.frames[0], text: `${ctx.contradiction.drones.length > 1 ? 'Other drones' : 'Another drone'} was in this zone at the same time and its frame showed no ${[...new Set(a.entities.map(l => state.entities.find(e => e.id === l || e.label === l)?.group).filter(Boolean))].join(' or ') || 'matching object'} (frames ${ctx.contradiction.frames.join(', ')}), ${ctx.contradiction.textOnly ? (ctx.contradiction.incomplete ? 'judged from its description alone: its detector result is incomplete, so there is no usable detector output to check it against' : 'judged from its description alone: it has no detector output to check it against') : 'by its description and its detector'}. That does not prove nobody was there: its view may differ or ${ctx.contradiction.textOnly ? 'the description may be incomplete' : 'the detector may have missed them'}. Nothing confirms it either` });
  if (ctx.uncertain.frames.length && !ctx.contradiction.frames.length) conflicts.push({ between: ['This alert', droneNames(ctx.uncertain.drones)], frame: ctx.uncertain.frames[0], benign: true, text: `${ctx.uncertain.drones.length > 1 ? 'Other drones were' : 'Another drone was'} in this zone at the time but ${ctx.uncertain.drones.length > 1 ? 'their' : 'its'} view could not be read (no detector output, a bad view, or on the pad), so it counts neither for nor against (frames ${ctx.uncertain.frames.join(', ')})` });
  if (ctx.unmatched.frames.length) conflicts.push({ between: ['This alert', droneNames(ctx.unmatched.drones)], frame: ctx.unmatched.frames[0], benign: true, text: `${ctx.unmatched.drones.length > 1 ? 'Other drones' : 'Another drone'} boxed one of the same kind in this zone (frames ${ctx.unmatched.frames.join(', ')}) but it is not linked to this alert's party (its own description does not match), so it counts neither for nor against.` });
  const contested = conflicts.filter(c => !c.benign), crit = a.sev === 'critical';
  let level, why;
  if (crit) { level = 'threat_confirmed'; why = `${RULES[a.rule].name} is a critical rule, so it stays raised until an operator closes it.`; }
  else if (contested.length && q.level !== 'strong') { level = 'insufficient_evidence'; why = `Agents disagree and the evidence is ${q.level}.${ctx.contradiction.frames.length ? ' Another drone covering the zone did not see the same ' + 'party, so this needs a second look before it is treated as confirmed.' : ''}`; }
  else if (a.sev === 'high' && q.level === 'strong') { level = 'threat_confirmed'; why = `High severity with strong evidence (${q.why}).`; }
  else if (ctx.incident?.escalating && SEV.indexOf(a.sev) >= SEV.indexOf('high') && !contested.length) { level = 'threat_confirmed'; why = `Part of an escalating incident: ${ctx.incident.rules.map(r => RULES[r]?.name || r).join(', then ')}.`; }
  else { level = 'suspicious_behaviour'; why = `A rule was broken. Evidence is ${q.level}: ${q.why}.`; }
  if (second && contested.length && !crit) why += ` A second drone (${ctx.corroboration.drones.join(', ')}) also covered this zone, so the disagreement can be checked on its frames.`;
  return { level, label: LEVEL_TEXT[level], locked: crit, quality: q, conflicts, why, context: ctx, perFrame: per.map(p => ({ frame: p.frame, level: p.level })) };
}

/** A language model's opinion about an alert, set against the rules. The rules always win; the opinion is kept and shown.
 *  Returns what the page may do with it. `dismissal` is never applied here: closing an alert is an operator action. */
export function reconcile(a, ai) {
  if (!ai || typeof ai !== 'object') return { agrees: null, note: 'No model opinion.', applied: false };
  const v = String(ai.verdict || ai.decision || '').toLowerCase(), says = /false|clear|\blog|dismiss|ignore|harmless|benign|\bsafe\b|no (threat|action|risk)|not (a |an )?(real|threat|issue)/.test(v) ? 'dismiss' : /real|confirm|raise/.test(v) ? 'keep' : 'unsure'; // "not real" must be read before "real"
  if (says === 'dismiss') return { agrees: false, applied: false, note: a.sev === 'critical' ? 'The model suggests dismissing a critical alert. Refused: critical alerts are decided by rules and only an operator can close them.' : 'The model suggests this may be a false alarm. The rule result stands; an operator can mark it a false positive.' };
  if (says === 'keep') return { agrees: true, applied: false, note: 'The model agrees with the rule result.' };
  return { agrees: null, applied: false, note: 'The model was unsure.' };
}
