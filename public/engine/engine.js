// Runs the agent team over every frame.
//   detector -> identifier -> tracker -> verifier   (each adds a report)
//                    all four reports -> master -> output
// Pure function of its inputs, so scrubbing and rule changes always re-evaluate cleanly.
import { ZONES } from './scenario.js';
import { DEFAULTS, SEV } from './core.js';
import { detector } from './agents/detector.js';
import { identifier } from './agents/identifier.js';
import { tracker } from './agents/tracker.js';
import { verifier } from './agents/verifier.js';
import { master } from './agents/master.js';
import { output } from './agents/output.js';
import { trace } from './trace.js';
import { assessFrame } from './assess.js';
import { createIndex } from './entity-index.js';
export * from './core.js';
export const CREW = [
  { id: 'detector', name: 'Detector', job: 'Finds what is in the frame' },
  { id: 'identifier', name: 'Identifier', job: 'Works out who or what it is' },
  { id: 'tracker', name: 'Movement', job: 'Follows where they go' },
  { id: 'verifier', name: 'Verifier', job: 'Confirms or throws out' },
  { id: 'master', name: 'Master', job: 'Takes all reports and decides' },
  { id: 'output', name: 'Output', job: 'Tells the owner' },
];

/** The six-agent trace is derived from the reports when someone asks for it (the explanation drawer, the JSON download), not stored for every frame.
 *  Most of what it says is fixed when the frame is processed. A few values belong to things that keep changing afterwards (an entity's label, visit count and last drone;
 *  an alert's confidence and action), so those are copied at push time (a few dozen bytes) and put back when the trace is built. Tested equal to the eager trace. */
function lazyTrace(f, r) {
  const found = r.identifier.found.map(x => ({ id: x.e.id, label: x.e.label, last: { drone: x.e.last?.drone ?? null } })), tracks = r.tracker.tracks.map(t => ({ id: t.e.id, visits: t.e.visits })), top = r.master.top ? { conf: r.master.top.conf, action: r.master.top.action } : null;
  Object.defineProperty(f, 'trace', { configurable: true, enumerable: false, get() {
    return trace(f, { ...r, identifier: { ...r.identifier, found: r.identifier.found.map((x, i) => ({ ...x, e: found[i] })) }, tracker: { ...r.tracker, tracks: r.tracker.tracks.map((t, i) => ({ ...t, e: tracks[i] })) }, master: { ...r.master, top } });
  } });
}
/** One frame at a time. push(f) runs the six agents and updates the index, so a new frame costs one frame, not the whole watch.
 *  build() below is push() over a list: same output, same code path. */
export function createBuilder(rules = DEFAULTS, trusted = new Set(), { eagerTrace = false } = {}) {
  const mem = { entities: [], alerts: [], logs: [], ix: createIndex(), byKey: new Map(), fire: [] }, { entities, alerts, logs } = mem;
  const frames = [], byId = {}, index = { object: {}, zone: {}, drone: {}, alerted: [], sorted: true }, entById = new Map(), alertById = new Map(), seq = new Map(), sevSeen = new Map();
  const W = { low: .4, medium: .58, high: .8, critical: 1 }; let version = 0, heatAt = -1, heatCache = null;
  const add = (map, k, id) => { const l = (map[k] ||= []); if (l[l.length - 1] !== id) l.push(id); }; // frames arrive in order, so a repeat can only be the last entry
  /** how hot a frame is: its alerts, else what is in it */
  const fin = f => {
    const a = f.alerts.map(id => alertById.get(id)); f.sev = a.reduce((m, x) => Math.max(m, SEV.indexOf(x.sev)), -1);
    const groups = f.ents.map(id => entById.get(id).group);
    f.heat = a.length ? Math.max(...a.map(x => W[x.sev])) : groups.some(g => g === 'person' || g === 'vehicle' || g === 'hazard') ? .3 : groups.length ? .2 : .06;
  };
  function push(f) {
    const r = f.reports = {};
    r.detector = detector(f);
    r.identifier = identifier(f, r.detector, mem, trusted);
    r.tracker = tracker(f, r.identifier);
    r.verifier = verifier(f, r.tracker, mem, rules, trusted, r.detector);
    r.master = master(f, r, mem);
    r.output = output(f, r, mem);
    f.assess = assessFrame(f, r);
    if (eagerTrace) f.trace = trace(f, r);
    else lazyTrace(f, r);
    index.t0 = Math.min(index.t0 ?? f.t, f.t); index.t1 = Math.max(index.t1 ?? f.t, f.t); // the real start and end of the footage, even when frames arrive out of order
    if (frames.length && f.t < frames[frames.length - 1].t) index.sorted = false; // search uses binary search on time only while frames arrive in time order
    f.n = frames.length; frames.push(f); byId[f.id] = f; add(index.zone, f.zone, f.id); add(index.drone, f.drone || 'd1', f.id);
    f.ents = r.tracker.tracks.map(({ e }) => { [e.group, e.kind, e.id].forEach(k => add(index.object, k, f.id)); entById.set(e.id, e); return e.id; });
    const touched = [...new Set([...r.master.raised, ...r.master.updated])];
    for (const a of touched) if (!seq.has(a)) { seq.set(a, seq.size); alertById.set(a.id, a); }
    f.alerts = touched.sort((x, y) => seq.get(x) - seq.get(y)).map(a => a.id); if (f.alerts.length) index.alerted.push(f.id);
    fin(f);
    // an alert that escalated changes the heat of every frame behind it; nothing else can
    for (const a of touched) { if (sevSeen.has(a) && sevSeen.get(a) !== a.sev) for (const id of a.frames) if (id !== f.id) fin(byId[id]); sevSeen.set(a, a.sev); }
    version++;
  }
  /** how that heat lingers in each zone: the agent's memory of the watch. Computed when asked for, then kept until a frame is added. */
  const heat = () => {
    if (heatAt === version) return heatCache; const out = {};
    for (const z of Object.keys(ZONES)) { let h = .04, pt = frames[0]?.t ?? 0; out[z] = frames.map(f => { h = Math.max(.04, h * Math.exp(-(f.t - pt) / 55)); pt = f.t; if (f.zone === z) h = Math.max(h, f.heat); return h; }); }
    heatAt = version; return heatCache = out;
  };
  const state = { frames, byId, entities, alerts, logs, index, entById, alertById, get heat() { return heat(); } };
  return { push, state, rules, trusted, get n() { return frames.length; }, mem };
}
export function build(frames, rules = DEFAULTS, trusted = new Set(), opts) { const b = createBuilder(rules, trusted, opts); for (const f of frames) b.push(f); return b.state; }

const sig = (rules, trusted) => JSON.stringify(rules) + '|' + [...trusted].sort().join(',');
/** Bring a builder up to date with the first n frames of `frames`. Appending is incremental. Anything else (new rules, a trusted visitor,
 *  a different or shorter list) starts again, because the agents keep memory that cannot be rolled back. Returns the builder. */
export function sync(prev, frames, n, rules = DEFAULTS, trusted = new Set()) {
  let b = prev, ok = b && b.sig === sig(rules, trusted) && b.n <= n;
  if (ok) for (let i = 0; i < b.n; i++) if (b.state.frames[i] !== frames[i]) { ok = false; break; }
  if (!ok) { b = createBuilder(rules, trusted); b.sig = sig(rules, trusted); }
  for (let i = b.n; i < n; i++) b.push(frames[i]);
  return b;
}
