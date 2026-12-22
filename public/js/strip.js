// Timeline: one column per frame, one lane per place. Grey is activity, amber and red are alerts.
import { ZONES } from '../engine/scenario.js';
import { clock, SEV } from '../engine/engine.js';
const keys = Object.keys(ZONES), LANE = 22, BAT = 34, AXIS = 18;
export function drawStrip(svg, all, st, head, sel, drone) {
  const w = svg.clientWidth || 900, n = all.length, cw = w / n, h = keys.length * LANE, by = v => h + 6 + (1 - v / 100) * (BAT - 8); let s = '';
  keys.forEach((z, i) => s += `<line x1="0" x2="${w}" y1="${i * LANE + LANE / 2}" y2="${i * LANE + LANE / 2}" class="lane"/>`);
  const run = {}, flush = () => { for (const [d, p] of Object.entries(run)) if (p.length > 1) s += `<polyline points="${p.join(' ')}" class="bat" style="stroke:${drone(d).color}"/>`; for (const d in run) delete run[d]; };
  all.forEach((f, i) => {
    const fresh = !i || f.t - all[i - 1].t > 40; if (fresh) { flush(); s += `<text x="${i * cw + 2}" y="${h + BAT + 13}" class="axis">${clock(f.t)}</text>`; if (i) s += `<line x1="${i * cw}" x2="${i * cw}" y1="0" y2="${h + BAT}" class="gap"/>`; }
    (run[f.drone] ||= []).push(`${(i + .5) * cw},${by(f.battery)}`);
    const past = i <= head, sv = past ? f.sev : -1, busy = past && f.ents.length, y = keys.indexOf(f.zone) * LANE + 3;
    s += `<rect x="${i * cw + 2}" y="${y}" width="${Math.max(3, cw - 4)}" height="${LANE - 6}" rx="3" class="c ${past ? sv >= 0 ? 's' + sv : busy ? 'busy' : 'past' : ''}"/>` + (past && cw > 15 ? `<text x="${(i + .5) * cw}" y="${y + 12}" text-anchor="middle" class="dn ${sv >= 0 || busy ? 'w' : ''}">${drone(f.drone).n}</text>` : '');
  });
  flush();
  svg.innerHTML = s + `<rect x="${sel * cw + .5}" y=".5" width="${cw - 1}" height="${h + BAT - 1}" rx="4" class="sel"/>`;
}
export const describe = f => `${clock(f.t)}, ${ZONES[f.zone]}. ${f.text}. ${f.alt} m, ${f.battery}%` + (f.sev >= 0 ? `. ${SEV[f.sev]} alert` : '');
