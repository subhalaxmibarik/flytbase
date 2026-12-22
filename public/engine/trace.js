// The six agents' reports as plain JSON. Every agent returns the same eight fields, so any of them can be read, logged or checked the same way:
//   agent, task, input, findings, confidence, frames, reasoning, action
// `confidence` is a number only where something measured it (a detector score); otherwise null. `confidence_basis` says which kind it is.
// Older keys of each report are kept next to the eight, so nothing that read them breaks. No object references, safe to export.
import { RULES } from './core.js';
import { detState } from './evidence.js';
const env = (f, agent, task, input, findings, confidence, basis, reasoning, action) => ({ agent, task, input, findings, confidence, confidence_basis: basis, frames: [f.id], reasoning, action });
export function trace(f, r) {
  const d = r.detector, v = r.verifier, m = r.master, A = f.assess, top = m.top;
  const objs = d.objects.map(o => ({ label: o.label, group: o.group, source: o.source }));
  const finds = v.findings.map(x => ({ rule: x.rule, name: RULES[x.rule].name, severity: x.sev, reasons: x.reasons, entities: x.ents.map(e => e.id) }));
  return {
    detector: { ...env(f, 'detector', 'Say what is in the frame', { description: f.text, boxes: detState(f).boxes.length, source: d.source }, objs, d.confidence ?? null, d.confidence != null ? 'detector score' : null, d.say, null),
      source: d.source, objects: objs, counts: d.counts, conflicts: d.conflicts },
    identifier: { ...env(f, 'identifier', 'Say who or what it is, and whether it was seen before', { objects: objs.length }, r.identifier.found.map(({ e, isNew, by }) => ({ entity: e.id, label: e.label, new: isNew, by: by || null })), null, null, r.identifier.say, null),
      matches: r.identifier.found.map(({ e, isNew, by }) => ({ entity: e.id, label: e.label, new: isNew, by: by || null, lastDrone: e.last?.drone || null })) },
    movement: { ...env(f, 'movement', 'Say where it came from and how long it stayed', { entities: r.tracker.tracks.length }, r.tracker.tracks.map(t => ({ entity: t.e.id, motion: t.motion, dwellMin: t.dwell, newVisit: t.newVisit, visits: t.e.visits })), null, null, r.tracker.say, null),
      tracks: r.tracker.tracks.map(t => ({ entity: t.e.id, motion: t.motion, dwellMin: t.dwell, newVisit: t.newVisit, visits: t.e.visits })) },
    verifier: { ...env(f, 'verifier', 'Apply the rules; clear what is not a threat', { reports: ['detector', 'identifier', 'movement'] }, finds, null, null, v.say, finds.length ? RULES[v.findings[0].rule].action : null),
      findings: finds, cleared: v.cleared },
    master: { ...env(f, 'master', 'Compare the four reports, settle disagreements, decide', { reports: ['detector', 'identifier', 'movement', 'verifier'], conflicts: A.conflicts.length }, { decision: m.decision, severity: m.sev, level: A.level }, top ? top.conf / 100 : null, top ? 'rule score (0 to 1), not a measured accuracy' : null, A.why, top?.action || null),
      decision: m.decision, severity: m.sev, raised: m.raised.map(a => a.id), updated: m.updated.map(a => a.id),
      assessment: { level: A.level, label: A.label, locked: A.locked, evidence: A.quality, conflicts: A.conflicts, source: 'deterministic rules' } },
    output: { ...env(f, 'output', 'Tell the owner, once, in plain words', { decision: m.decision }, { say: r.output.say }, null, null, r.output.say, r.output.speak || null),
      say: r.output.say, speak: r.output.speak },
  };
}
