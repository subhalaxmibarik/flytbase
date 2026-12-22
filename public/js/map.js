// Map: a real aerial photo with four named points, the drone, and a tracked path.
import { ZONES } from '../engine/scenario.js';
import { src } from './footage-player.js';
export const POS = { gate: [290, 420], garage: [760, 540], fence: [400, 850], dock: [1040, 790] };
const cap = s => s[0].toUpperCase() + s.slice(1);
export function mapSVG(st, cur, i, focus, zoneFilter, drones) {
  const sev = z => Math.max(-1, ...st.frames.slice(0, i + 1).filter(f => f.zone === z && cur.t - f.t <= 60).map(f => f.sev));
  const zones = Object.entries(POS).map(([z, [x, y]]) => { const s = sev(z), n = cap(ZONES[z]); return `<g class="zone ${s >= 2 ? 'hot' : s >= 0 ? 'warm' : ''} ${zoneFilter === z ? 'on' : ''}" data-act="zone" data-v="${z}" data-k="z${z}" tabindex="0" role="button" aria-label="${n}${s >= 0 ? ', alert' : ''}. Show frames" transform="translate(${x} ${y})"><circle r="90" class="hit"/><circle r="${s >= 0 ? 58 : 20}" class="area"/><circle r="20" class="pin"/><text y="${z === 'dock' ? 86 : 78}" text-anchor="middle">${n}</text></g>`; }).join('');
  const e = st.entities.find(x => x.id === focus); let path = '';
  if (e) { const p = e.sightings.filter((s, k, l) => !k || s.zone !== l[k - 1].zone).map(s => POS[s.zone]); path = `<polyline points="${p.map(q => q.join()).join(' ')}" class="track"/>`; }
  const count = {}, marks = drones.map(d => { const k = count[d.zone] = (count[d.zone] ?? -1) + 1, [x, y] = POS[d.zone], dx = x + (k ? 78 * Math.ceil(k / 2) * (k % 2 ? 1 : -1) : 0); return `<g class="drone ${d.flying ? '' : 'rest'}" data-d="${d.id}" style="transform:translate(${dx}px,${y - 4}px)"><circle r="34" style="fill:${d.color}"/><text y="14" text-anchor="middle">${d.n}</text></g>`; }).join('');
  return `<svg viewBox="60 0 1260 1021" preserveAspectRatio="xMidYMid slice" role="group" aria-label="Map"><image href="${src('map', 'webp')}" width="1400" height="1021"/><rect x="0" y="0" width="1400" height="1021" class="shade"/>${path}${zones}${marks}</svg>`;
}
