// Common points: where two drones saw the same thing, and which places they share.
export function commonPoints(state) {
  const out = [];
  for (const e of state.entities) {
    if (e.still || !['person', 'vehicle'].includes(e.group)) continue;
    const drones = [...new Set(e.sightings.map(s => s.drone))]; if (drones.length < 2) continue;
    let best = null; // the two sightings, from different drones, closest in time
    e.sightings.forEach((a, i) => e.sightings.slice(i + 1).forEach(b => { if (a.drone !== b.drone && (!best || b.t - a.t < best.gap)) best = { a, b, gap: Math.round(b.t - a.t) }; }));
    out.push({ id: e.id, label: e.label, group: e.group, drones, ...best, same: best.a.zone === best.b.zone, alert: state.alerts.some(x => x.entities.includes(e.id)) });
  }
  return out.sort((x, y) => y.alert - x.alert || y.b.t - x.b.t);
}
/** For each place: which drones cover it, and when it was last seen. */
export function coverage(state, zones) {
  const now = state.frames.at(-1)?.t ?? 0;
  return zones.map(z => { const f = state.frames.filter(x => x.zone === z); return { zone: z, drones: [...new Set(f.map(x => x.drone))], last: f.at(-1)?.t ?? null, ago: f.length ? Math.round(now - f.at(-1).t) : null }; });
}
