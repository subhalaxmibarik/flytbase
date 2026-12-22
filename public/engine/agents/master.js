// Agent 5. Master: receives all four reports, decides, and keeps one alert per incident instead of one per frame.
import { RULES, SEV, MERGE, BASE, list, verification } from '../core.js';
import { ZONES } from '../scenario.js';
export function master(f, reports, mem) {
  const raised = [], updated = [];
  for (const x of reports.verifier.findings) {
    const key = x.rule + ':' + x.ents.map(e => e.id).join('+');
    const same = mem.byKey.get(key) || []; let old = null; for (let i = same.length - 1; i >= 0; i--) if (x.perEntity || f.t - same[i].last <= MERGE) { old = same[i]; break; }
    // smoke then flames in one place is one incident
    if (!old && x.rule === 'fire') old = mem.fire.find(a => a.zone === f.zone && f.t - a.last <= MERGE);
    if (old) {
      const grew = !old.frames.includes(f.id);
      if (grew) old.frames.push(f.id);
      old.last = f.t;
      for (const e of x.ents) if (!old.entities.includes(e.id)) { old.entities.push(e.id); x.reasons = [...old.reasons, ...x.reasons]; }
      if (x.rule !== 'fire' || x.reasons.length > old.reasons.length) old.reasons = x.reasons;
      if (!old.drones.includes(f.drone)) old.drones.push(f.drone);
      // two drones agreeing is stronger than one drone looking twice
      old.conf = Math.min(98, BASE[x.rule] + 4 * (old.frames.length - 1) + 6 * (old.drones.length - 1));
      if (old.drones.length > 1) old.reasons = [...old.reasons.filter(r => !r.startsWith('seen by')), `seen by ${old.drones.length} drones`];
      if (SEV.indexOf(x.sev) > SEV.indexOf(old.sev)) old.sev = x.sev;
      if (x.perEntity) old.text = x.text;
      if (x.action) old.action = x.action;
      old.verify = verification(old, ZONES[old.zone]);
      if (grew) updated.push(old);
    } else {
      const a = { id: key + '@' + f.id, key, rule: x.rule, sev: x.sev, t: f.t, last: f.t, zone: f.zone, text: x.text, reasons: x.reasons, frames: [f.id], drones: [f.drone], entities: x.ents.map(e => e.id), conf: BASE[x.rule], action: x.action || RULES[x.rule].action };
      a.verify = verification(a, ZONES[a.zone]);
      mem.alerts.push(a); (mem.byKey.get(key) || mem.byKey.set(key, []).get(key)).push(a); if (a.rule === 'fire') mem.fire.push(a); raised.push(a);
    }
  }
  const all = [...raised, ...updated].sort((a, b) => SEV.indexOf(b.sev) - SEV.indexOf(a.sev)), sev = all[0]?.sev || null;
  const decision = raised.length ? 'raise' : updated.length ? 'update' : reports.detector.objects.length ? 'log' : 'clear';
  return { tag: { raise: 'Alert', update: 'Same alert', log: 'Log only', clear: 'All clear' }[decision], decision, sev, raised, updated, top: all[0], say: { raise: `Raise ${raised.length === 1 ? 'alert' : raised.length + ' alerts'}, ${sev}`, update: `Same incident, still ${sev}`, log: 'No threat, log only', clear: 'All clear' }[decision] };
}
