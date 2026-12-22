// Shared rules, names and time helpers for every agent.
export const DEFAULTS = { afterHours: true, start: 23, end: 5, loiter: true, loiterMin: 3, plate: true, repeat: true, repeatMin: 2, battery: true, batteryMin: 20, breach: true, dock: true, fire: true, link: true, group: true, sound: true };
// name/action: what the operator sees. why: the rule in one sentence. steps: what to check next. cat: event category.
export const RULES = {
  fire: { name: 'Fire and smoke', cat: 'Safety', action: 'Call the fire service, keep drone on station', why: 'Smoke or flames were reported in view. Any fire near the property is treated as critical.', steps: ['Confirm smoke or flames on the evidence frame', 'Call the fire service if confirmed', 'Keep the drone on station for the responders'] },
  breach: { name: 'Fence breach', cat: 'Intrusion', action: 'Dispatch guard, drone to follow', why: 'A person was seen crossing or climbing the perimeter fence.', steps: ['Check the evidence frame for a person at the fence line', 'Dispatch a guard to that section', 'Keep the drone following the person'] },
  tamper: { name: 'Tampering', cat: 'Intrusion', action: 'Dispatch guard to the door, sound siren', why: 'A person was seen forcing or tampering with an entry point.', steps: ['Confirm the action on the evidence frame', 'Dispatch a guard and sound the siren', 'Preserve the clip'] },
  group: { name: 'Group on site', cat: 'Intrusion', action: 'Dispatch guard, keep drone on station', why: 'Several people were gathered on site during after-hours.', steps: ['Count the people on the evidence frame', 'Dispatch a guard', 'Keep the drone on station'] },
  loiter: { name: 'Loitering', cat: 'Suspicious behaviour', action: 'Send a voice warning, then a guard', why: 'A person stayed in the same place longer than the loiter limit.', steps: ['Check whether the person is on the visitor list', 'Send a voice warning from the drone', 'Dispatch a guard if they stay'] },
  sound: { name: 'Unusual sound', cat: 'Suspicious behaviour', action: 'Send the drone to look', why: 'An unusual sound was heard near the property.', steps: ['Send a drone to the zone', 'Review the clip'] },
  afterHours: { name: 'After hours', cat: 'Suspicious behaviour', action: 'Verify identity on camera', why: 'A person was on site during the after-hours window set in the rules.', steps: ['Check whether anyone is expected on site', 'Verify identity on camera', 'Escalate if unknown'] },
  link: { name: 'Linked activity', cat: 'Suspicious behaviour', action: 'Save the plate, treat as one incident', why: 'A person and a repeat vehicle were in the same zone within an hour.', steps: ['Save the plate', 'Treat both as one incident', 'Check the visitor list'] },
  plate: { name: 'Copied plate', cat: 'Vehicle', action: 'Stop the car, check its plate and papers', why: 'One number plate was read on two vehicles that look different.', steps: ['Compare both frames', 'Stop the car and check papers', 'Report a possible cloned plate'] },
  repeat: { name: 'Repeat visits', cat: 'Vehicle', action: 'Check plate against the visitor list', why: 'The same vehicle came back more times than the repeat limit.', steps: ['Compare the visit times', 'Check the plate against the visitor list', 'Trust the vehicle if it is expected'] },
  dock: { name: 'Pad intrusion', cat: 'Drone safety', action: 'Hold launch until the pad is clear', why: 'A person was on the docking pad, which is a restricted zone.', steps: ['Hold the next launch', 'Dispatch a guard to the pad', 'Check the dock for damage'] },
  battery: { name: 'Low battery', cat: 'Drone safety', action: 'Return to dock', why: 'Drone battery fell to or below the battery limit while not docked.', steps: ['Return the drone to the dock', 'Hand the zone to another drone', 'Hold the next launch until charged'] },
};
/** A short, stable incident number derived from the alert id (same alert, same number, on every device). */
export const incidentId = id => { let h = 2166136261; for (const c of String(id)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return 'INC-' + ((h >>> 0) % 46656).toString(36).toUpperCase().padStart(3, '0'); };
/** How well an alert is verified, from the evidence behind it. Not a probability. */
export const verification = (a, zoneName) => {
  if (a.drones.length > 1) return { level: 'multi-drone', label: `Corroborated by ${a.drones.length} drones`, need: '' };
  if (a.rule === 'battery') return { level: 'telemetry', label: 'Confirmed by drone telemetry', need: '' };
  const held = a.reasons.map(r => r.match(/^(\d+) min in place$/)).find(Boolean), back = a.reasons.find(r => /^\d+ visits today$/.test(r)); // proof that spans frames, even if the alert has one frame
  if (held) return { level: 'multi-frame', label: `Held for ${held[1]} min across frames`, need: '' };
  if (back) return { level: 'multi-frame', label: `Repeated: ${back}`, need: '' };
  if (a.frames.length > 1) return { level: 'multi-frame', label: `Persisted across ${a.frames.length} frames`, need: '' };
  return { level: 'single-frame', label: 'Single sighting, needs more evidence', need: `Send another pass over the ${zoneName} (ideally a second drone) to confirm` };
};
export const SEV = ['low', 'medium', 'high', 'critical'];
export const VISIT_GAP = 10, MERGE = 30, LINK_WINDOW = 60; // minutes
export const BASE = { fire: 92, breach: 90, tamper: 86, group: 84, loiter: 80, sound: 72, afterHours: 78, link: 70, plate: 82, repeat: 74, dock: 82, battery: 98 };
export const clock = t => { const m = ((Math.floor(t) % 1440) + 1440) % 1440; return String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
export const isAfterHours = (t, r) => { const h = (t % 1440) / 60; return r.start > r.end ? h >= r.start || h < r.end : h >= r.start && h < r.end; };
export const plural = (n, w) => `${n} ${n === 1 ? w : w === 'person' ? 'people' : w + 's'}`;
export const list = a => a.length < 2 ? a[0] || '' : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
