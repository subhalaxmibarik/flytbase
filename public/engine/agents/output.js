// Agent 6. Output: the only agent that talks to people. Writes the log, the alert and the spoken line.
import { ZONES } from '../scenario.js';
import { clock, plural } from '../core.js';
export function output(f, reports, mem) {
  const { tracks } = reports.tracker, m = reports.master;
  for (const { e } of tracks) mem.logs.push({ t: f.t, frame: f.id, zone: f.zone, entity: e.id, group: e.group, visits: e.visits, text: `${e.label} ${e.group === 'sound' ? 'heard' : 'spotted'} at ${ZONES[f.zone]}, ${clock(f.t)}` });
  const lead = [...m.raised].sort((a, b) => 'low medium high critical'.indexOf(b.sev) - 'low medium high critical'.indexOf(a.sev))[0];
  return { tag: lead ? 'Owner told' : tracks.length ? 'Logged' : 'Quiet', speak: lead ? `${lead.sev} alert. ${lead.text.replace(/, \d\d:\d\d$/, '')}. ${lead.action}.` : '', say: lead ? `Told the owner: ${lead.action.charAt(0).toLowerCase() + lead.action.slice(1)}` : tracks.length ? `Logged ${plural(tracks.length, 'sighting')}` : 'Nothing to report' };
}
