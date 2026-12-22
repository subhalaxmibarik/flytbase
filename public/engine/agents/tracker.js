// Agent 3. Movement: where did they come from, how long have they stayed, how often do they return?
import { ZONES } from '../scenario.js';
import { VISIT_GAP, list } from '../core.js';
export function tracker(f, { found }) {
  const tracks = found.map(({ e }) => {
    const before = e.last; let newVisit = false;
    if (!before || f.t - before.t > VISIT_GAP) { e.visits++; newVisit = true; }
    e.last = { t: f.t, zone: f.zone, drone: f.drone }; e.first ||= { t: f.t, zone: f.zone };
    e.sightings.push({ id: f.id, t: f.t, zone: f.zone, drone: f.drone });
    let start = f.t, prev = f.t;
    for (let i = e.sightings.length - 1; i >= 0; i--) { const s = e.sightings[i]; if (s.zone !== f.zone || prev - s.t > VISIT_GAP) break; start = prev = s.t; }
    const dwell = Math.floor(f.t - start);
    const motion = !before ? `arrived at ${ZONES[f.zone]}` : newVisit ? `came back, visit ${e.visits}` : before.zone !== f.zone ? `moved from ${ZONES[before.zone]} to ${ZONES[f.zone]}` : dwell ? `stayed ${dwell} min at ${ZONES[f.zone]}` : `at ${ZONES[f.zone]}`;
    const tag = e.still ? 'Parked' : !before ? 'Just arrived' : newVisit ? `Visit ${e.visits}` : before.zone !== f.zone ? 'Moved here' : dwell ? `${dwell} min here` : 'Still here';
    return { e, dwell, newVisit, motion, tag };
  }), shown = tracks.filter(t => !['hazard', 'item', 'sound'].includes(t.e.group));
  return { tracks, tag: shown[0]?.tag || 'None', say: shown.length ? list(shown.map(t => `${t.e.label} ${t.motion}`)) : 'No movement' };
}
