// "Why was this raised?" Everything here is read from what the agents already recorded. Nothing is generated or guessed.
import { ZONES } from './scenario.js';
import { RULES, DEFAULTS, clock, incidentId, isAfterHours, plural } from './core.js';
import { SOURCES, detState } from './evidence.js';
import { assessAlert } from './assess.js';

const hh = h => String(h).padStart(2, '0') + ':00';
/** One reason code from the Verifier, as a sentence a property owner can read. */
export function reason(r, rules = DEFAULTS) {
  let m;
  if (r === 'after hours') return `It happened inside the after-hours window (${hh(rules.start)} to ${hh(rules.end)}).`;
  if ((m = r.match(/^(\d+) min in place$/))) return `The person stayed ${m[1]} min in one place. The loiter limit is ${rules.loiterMin} min.`;
  if (r === 'described as loitering') return 'The frame description says the person was loitering.';
  if ((m = r.match(/^(\d+) visits today$/))) return `The vehicle came ${m[1]} times. The repeat limit is ${rules.repeatMin}.`;
  if ((m = r.match(/^(\d+)% left$/))) return `Battery is at ${m[1]}%. The limit is ${rules.batteryMin}%.`;
  if (r === 'already returning to dock') return 'The drone is already flying home, so this is a heads-up, not an emergency.';
  if (r === 'still airborne') return 'The drone is still in the air.';
  if (r === 'several people') return 'Several people were in the same frame.';
  if ((m = r.match(/^(\d+) people boxed by the detector$/))) return `The detector drew boxes around ${m[1]} people, though the description did not say so.`;
  if ((m = r.match(/^seen by (\d+) drones$/))) return `${m[1]} drones reported it independently.`;
  if (r === 'restricted zone') return 'The docking pad is a restricted zone.';
  if (r === 'fence crossed') return 'The description says the fence line was crossed.';
  if (r === 'forced entry') return 'The description says someone was forcing an entry point.';
  if (r === 'audio') return 'The sound came from the drone microphone.';
  if (/^at /.test(r)) return `Location: ${r.slice(3)}.`;
  if (/^same zone, /.test(r)) return `Same zone as the vehicle, ${r.slice(11)}.`;
  if (/^also on /.test(r)) return `The same plate was also read on a ${r.slice(8)}.`;
  return r.charAt(0).toUpperCase() + r.slice(1) + '.';
}

export function explain(state, a, rules = DEFAULTS, status = '') {
  const rule = RULES[a.rule], byId = id => state.byId[id], zone = ZONES[a.zone];
  const ents = a.entities.map(id => state.entities.find(e => e.id === id)).filter(Boolean);
  const frames = a.frames.map(byId).filter(Boolean), raise = frames[0];
  const evidence = frames.map(f => ({ frame: f.id, t: f.t, clock: clock(f.t), drone: f.drone, zone: ZONES[f.zone], media: f.media || null, image: !!f.image, description: f.text, origin: f.origin || 'operator_text', detection: detState(f).state !== 'absent' ? (detState(f).state === 'invalid' ? { source: f.det.source ?? null, boxes: null, incomplete: true } : { source: f.det.source, boxes: detState(f).boxes.length, scores: detState(f).boxes.some(b => Number.isFinite(b.score)) }) : null }));

  const history = [];
  for (const e of ents) {
    const earlier = e.sightings.filter(s => s.t < a.t);
    history.push(earlier.length ? `${e.label}: seen before at ${earlier.slice(-4).map(s => `${ZONES[s.zone]} ${clock(s.t)}`).join(', ')}.` : `${e.label}: first time this entity has been seen.`);
    if (e.visits > 1) history.push(`${e.label}: ${plural(e.visits, 'visit')} so far today.`);
    if (new Set(e.sightings.map(s => s.drone)).size > 1) history.push(`${e.label}: seen by more than one drone.`);
  }
  const near = state.alerts.filter(x => x.id !== a.id && x.zone === a.zone && Math.abs(x.t - a.t) <= 60).map(x => `${RULES[x.rule].name} at ${clock(x.t)}`);
  if (near.length) history.push(`Other alerts at the ${zone} within an hour: ${near.join(', ')}.`);
  if (!history.length) history.push('No earlier sightings to compare against.');

  const rp = raise?.reports, said = k => rp?.[k]?.say || '';
  const agents = [
    { agent: 'Detector', did: 'Found what is in the frame', said: said('detector'), source: SOURCES[raise?.det?.source || raise?.origin || 'operator_text']?.label },
    { agent: 'Identifier', did: 'Checked whether it was seen before', said: said('identifier') },
    { agent: 'Movement', did: 'Measured where it went and how long it stayed', said: said('tracker') },
    { agent: 'Verifier', did: 'Applied the rules and cleared false alarms', said: said('verifier') },
    { agent: 'Master', did: a.drones.length > 1 ? `Merged reports from ${a.drones.length} drones into one incident` : 'Decided to raise one alert per incident', said: said('master') },
    { agent: 'Output', did: 'Wrote the alert and the next step', said: said('output') },
  ];
  const caveats = [...new Set(evidence.flatMap(e => [SOURCES[e.origin], e.detection && SOURCES[e.detection.source]]).filter(s => s && !s.real).map(s => `${s.label}: ${s.note}`))];
  const boxNotes = [...new Set(evidence.filter(e => e.detection && !e.detection.incomplete && !e.detection.scores).map(e => SOURCES[e.detection.source]).filter(Boolean).map(s => `${s.label}: ${s.note}`))];

  return {
    incident: incidentId(a.id), id: a.id, category: rule.cat, rule: rule.name, severity: a.sev, status: status || 'open',
    what: { summary: a.text.replace(/, \d\d:\d\d$/, ''), objects: ents.map(e => e.label) },
    where: { zone, drones: a.drones },
    when: { from: clock(a.t), to: clock(a.last), minutes: Math.round(a.last - a.t), afterHours: isAfterHours(a.t, rules) },
    score: { value: a.conf, basis: 'Rule score: a starting value for this rule, plus a little for every extra frame and drone. It is not a measured accuracy.' },
    verification: a.verify,
    decision: assessAlert(state, a),
    evidence,
    history,
    why: [rule.why, ...a.reasons.map(r => reason(r, rules))],
    agents,
    next: [...rule.steps.slice(0, 3), ...(a.verify?.need ? [a.verify.need] : []), 'If this is expected, mark it as a false positive or trust the visitor.'],
    limits: [...caveats, ...boxNotes],
  };
}
