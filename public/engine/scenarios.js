// Emergency scenarios for the seven cases in the brief, plus controls that must stay quiet.
// Frames are scripted descriptions with telemetry. They are SIMULATED input that exercises the real rules, and are labelled that way.
// Each scenario says which alert it must raise. The tests run every one of them, so the list cannot drift from the rules.
const D = 2 * 1440; // played on day three, after the recorded watch
const at = (hhmm, dt = 0) => { const [h, m] = hhmm.split(':').map(Number); return D + h * 60 + m + dt; };
const f = (dt, zone, text, x = {}) => ({ dt, zone, text, alt: 40, battery: 82, dock: 'airborne', ...x });
export const SCENARIOS = [
  { id: 'loiter', title: 'Person loitering near the main gate', at: '23:58', zone: 'gate',
    frames: [f(0, 'gate', 'Person standing at main gate'), f(3, 'gate', 'Person still at main gate'), f(6, 'gate', 'Person still at main gate, looking at keypad')],
    expect: [{ rule: 'loiter', sev: 'high', zone: 'gate' }] },
  { id: 'fence', title: 'Person climbing the perimeter fence', at: '02:10', zone: 'fence',
    frames: [f(0, 'fence', 'Masked person walking along perimeter fence'), f(3, 'fence', 'Masked person climbing perimeter fence')],
    expect: [{ rule: 'breach', sev: 'critical', zone: 'fence' }] },
  { id: 'vehicle', title: 'Blue Ford F150 entering repeatedly', at: '21:00', zone: 'gate',
    frames: [f(0, 'gate', 'Blue Ford F150, plate MH12AB3456, entering main gate'), f(70, 'gate', 'Blue Ford F150, plate MH12AB3456, entering main gate'), f(140, 'gate', 'Blue Ford F150, plate MH12AB3456, entering main gate', { battery: 60 })],
    expect: [{ rule: 'repeat', sev: 'medium', zone: 'gate', visits: 3 }] },
  { id: 'group', title: 'Group gathering after hours', at: '01:30', zone: 'gate',
    frames: [f(0, 'gate', 'Group of people at main gate')],
    expect: [{ rule: 'group', sev: 'critical', zone: 'gate' }] },
  { id: 'fire', title: 'Fire or smoke near the property', at: '03:00', zone: 'garage',
    frames: [f(0, 'garage', 'Smoke rising from garage roof'), f(3, 'garage', 'Smoke and flames at garage')],
    expect: [{ rule: 'fire', sev: 'critical', zone: 'garage', count: 1 }] },
  { id: 'battery', title: 'Low drone battery while on patrol', at: '04:00', zone: 'fence',
    frames: [f(0, 'fence', 'Fence line clear', { battery: 31 }), f(5, 'fence', 'Fence line clear', { battery: 22 }), f(10, 'fence', 'Fence line clear', { battery: 17 })],
    expect: [{ rule: 'battery', sev: 'medium' }] },
  { id: 'dock', title: 'Intrusion on the drone docking pad', at: '02:00', zone: 'dock',
    frames: [f(0, 'dock', 'Person on docking pad', { alt: 0, battery: 100, dock: 'docked' })],
    expect: [{ rule: 'dock', sev: 'high', zone: 'dock' }] },
  // controls: these must NOT raise anything. They are how false positives are tested.
  { id: 'c-courier', control: true, title: 'Control: daytime courier at the gate', at: '14:00', zone: 'gate',
    frames: [f(0, 'gate', 'Courier in hi-vis vest leaving package at main gate'), f(2, 'gate', 'Delivery van leaving main gate')], expect: [] },
  { id: 'c-fox', control: true, title: 'Control: fox crossing the fence at night', at: '03:20', zone: 'fence',
    frames: [f(0, 'fence', 'Fox crossing under perimeter fence'), f(3, 'fence', 'Fox running along fence line')], expect: [] },
  { id: 'c-parked', control: true, title: 'Control: parked cars overnight, nothing moving', at: '01:00', zone: 'garage',
    frames: [f(0, 'garage', 'Parked cars in garage lot, no movement'), f(30, 'garage', 'Parked cars in garage lot, no movement'), f(60, 'garage', 'Parked cars in garage lot, no movement')], expect: [] },
];
export const scenarioById = id => SCENARIOS.find(s => s.id === id);
/** The scenario as ready-to-play frames. `tag` keeps ids unique when the same scenario is played twice. */
export const scenarioFrames = (s, tag = '', drone = 'd1', base = at(s.at)) => s.frames.map((x, i) => ({ id: `XS${s.id.replace(/\W/g, '')}${tag}${i + 1}`, t: base + x.dt, drone, zone: x.zone, alt: x.alt, battery: x.battery, dock: x.dock, text: x.text, origin: 'scenario_text' }));
export const startOf = s => at(s.at);
