// Agent 4. Verifier: cross-checks the first three against the rules. Confirms threats and throws out false alarms.
import { ZONES } from '../scenario.js';
import { RULES, LINK_WINDOW, clock, isAfterHours, list } from '../core.js';
export function verifier(f, { tracks }, mem, rules, trusted, det = {}) {
  const z = ZONES[f.zone], low = f.text.toLowerCase(), c = clock(f.t), night = isAfterHours(f.t, rules), n = night ? ['after hours'] : [];
  const findings = [], cleared = [];
  const raise = (rule, sev, ents, text, reasons, perEntity = false, action) => findings.push({ rule, sev, ents, text, reasons, perEntity, action });
  const boxedPeople = det.counts?.boxes?.person || 0; // people drawn by the box detector, not described in text

  if (rules.battery && f.battery <= rules.batteryMin && f.dock !== 'docked') {
    // a drone that is already flying home is doing the right thing: tell the owner, but do not raise the alarm
    const home = f.dock === 'returning', crit = f.battery <= 10, pct = Math.round(f.battery);
    raise('battery', crit ? 'critical' : home ? 'low' : 'medium', [], `Battery at ${pct}% ${home ? 'while returning to dock' : 'in flight'}, ${c}`, [`${pct}% left`, home ? 'already returning to dock' : 'still airborne'], false,
      home && !crit ? 'Watch the return, hold the next launch until charged' : undefined);
  }

  for (const { e, dwell } of tracks) {
    const start = findings.length;
    if (trusted.has(e.id)) { cleared.push(`${e.label} is trusted`); continue; }
    if (e.group === 'animal') { cleared.push(`${e.label} is an animal`); continue; }
    if (e.group === 'hazard' && rules.fire) raise('fire', 'critical', [e], `${e.label} at ${z}, ${c}`, [e.label.toLowerCase()]);
    if (e.group === 'sound' && rules.sound && (night || /glass|gunshot|scream/i.test(e.label))) raise('sound', /glass|gunshot|scream/i.test(e.label) ? 'high' : 'medium', [e], `${e.label} heard at ${z}, ${c}`, ['audio', ...n]);
    if (e.twin && rules.plate && !e.sightings[1]) raise('plate', 'high', [e], `Plate ${e.plate} on two different cars, ${c}`, [`also on ${e.twin.toLowerCase().replace(/ \S+$/, '')}`]);
    if (e.group === 'vehicle' && !e.emergency && !e.still && rules.repeat && e.visits >= rules.repeatMin)
      raise('repeat', 'medium', [e], `${e.label} back at ${z}, ${c}`, [`${e.visits} visits today`], true);
    if (e.group === 'person') {
      const climbing = f.zone === 'fence' && /climb|jump|cutting|breach|squeez|crossing|scal/.test(low);
      if (rules.breach && climbing) raise('breach', 'critical', [e], `${e.label} climbing perimeter fence, ${c}`, ['fence crossed', ...n]);
      if (rules.breach && /trying|forcing|prying|breaking|picking|tamper|smash/.test(low)) raise('tamper', 'critical', [e], `${e.label} tampering at ${z}, ${c}`, ['forced entry', ...n]);
      if (rules.loiter && !climbing && (dwell >= rules.loiterMin || /loiter/.test(low))) raise('loiter', 'high', [e], `${e.label} loitering at ${z}, ${c}`, [dwell ? `${dwell} min in place` : 'described as loitering', ...n]);
      if (rules.group && night && (/group|crowd/.test(low) || boxedPeople >= 3)) raise('group', 'critical', [e], `Group at ${z}, ${c}`, [boxedPeople >= 3 && !/group|crowd/.test(low) ? `${boxedPeople} people boxed by the detector` : 'several people', ...n]);
      if (rules.dock && f.zone === 'dock') raise('dock', night ? 'high' : 'medium', [e], `${e.label} on docking pad, ${c}`, ['restricted zone', ...n]);
      if (rules.afterHours && night) raise('afterHours', 'high', [e], `${e.label} on site after hours, ${c}`, [`at ${z}`]);
      if (rules.link && night) for (const v of mem.ix.recent('vehicle', f.t, LINK_WINDOW)) {
        if (v.emergency || v.still || v.visits < 2 || trusted.has(v.id)) continue;
        let seen = null; for (let i = v.sightings.length - 1; i >= 0 && f.t - v.sightings[i].t <= LINK_WINDOW; i--) if (v.sightings[i].zone === f.zone) { seen = v.sightings[i]; break; }
        if (seen) raise('link', 'high', [e, v], `${e.label} and ${v.label.toLowerCase()} look connected, ${c}`, [`same zone, ${Math.round(f.t - seen.t)} min apart`, `${v.visits} visits today`]);
      }
    }
    if (findings.length === start) cleared.push(`${e.label}: no rule broken`);
  }
  const names = [...new Set(findings.map(x => RULES[x.rule].name.toLowerCase()))];
  return { findings, cleared, tag: findings.length ? 'Threat' : cleared.length ? 'Safe' : 'Nothing', say: names.length ? `Confirmed: ${list(names)}` : cleared.length ? `Cleared: ${list(cleared)}` : 'Nothing to check' };
}
