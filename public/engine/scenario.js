// The watch: real footage (see README) placed on one property and one day. t = minutes from midnight of day one.
export const ZONES = { gate: 'main gate', garage: 'garage', fence: 'perimeter fence', dock: 'docking pad' };
const at = (hhmm, next = 0) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m + next * 1440; };
const raw = [
  // time, next day, zone, altitude m, battery %, dock status, footage, description
  ['11:50', 0, 'dock', 6, 98, 'launching', 'd-pad', 'Docking pad clear, drone launching'],
  ['11:54', 0, 'gate', 20, 91, 'airborne', 'gate-clear', 'Main gate clear'],
  ['12:00', 0, 'gate', 20, 84, 'airborne', 'hatchback', 'White hatchback entering main gate'],
  ['12:04', 0, 'garage', 22, 77, 'airborne', 'walker', 'Person in dark jacket, grey hat and blue jeans walking across garage lot'],
  ['12:09', 0, 'fence', 60, 66, 'airborne', 'd-fence', 'Fence line clear'],
  ['15:12', 0, 'gate', 20, 93, 'airborne', 'redcar', 'Red sedan and silver car at main gate'],
  ['15:18', 0, 'garage', 22, 84, 'airborne', 'whitesedan', 'White SUV driving through garage lot'],
  ['15:23', 0, 'garage', 22, 78, 'airborne', 'cyclist', 'Cyclist crossing garage lot'],
  ['15:28', 0, 'fence', 60, 68, 'airborne', 'd-fence2', 'Fence line clear'],
  ['17:36', 0, 'gate', 20, 92, 'airborne', 'hatchback', 'White hatchback at main gate'],
  ['17:40', 0, 'garage', 22, 84, 'airborne', 'greysedan', 'Grey sedan and cyclist in garage lot'],
  ['17:46', 0, 'dock', 8, 70, 'returning', 'd-pad', 'Docking pad clear, drone landing'],
  ['20:30', 0, 'garage', 60, 66, 'airborne', 'n-lot', 'Parked cars in garage lot, no movement'],
  ['20:35', 0, 'gate', 80, 50, 'airborne', 'n-gate-car', 'Car outside main gate'],
  ['20:41', 0, 'fence', 100, 34, 'airborne', 'n-fenceb', 'Fence line clear'],
  ['20:49', 0, 'dock', 30, 18, 'returning', 'n-pad', 'Docking pad clear, drone returning'],
  ['23:52', 0, 'dock', 30, 99, 'launching', 'n-pad', 'Docking pad clear, drone launching'],
  ['23:55', 0, 'garage', 60, 94, 'airborne', 'n-lotcar', 'Car alone in garage lot'],
  ['23:58', 0, 'gate', 80, 88, 'airborne', 'n-gate1', 'Person standing at main gate'],
  ['00:01', 1, 'gate', 80, 83, 'airborne', 'n-gate2', 'Person still at main gate'],
  ['00:06', 1, 'garage', 60, 74, 'airborne', 'n-lot2', 'Parked cars in garage lot, no movement'],
  ['00:11', 1, 'fence', 80, 66, 'airborne', 'n-fence1', 'Two people near perimeter fence'],
  ['00:14', 1, 'fence', 80, 60, 'airborne', 'n-fence2', 'Two people in trees by perimeter fence, car nearby'],
  ['00:20', 1, 'garage', 70, 52, 'airborne', 'n-walk', 'Person walking into garage lot'],
  ['00:25', 1, 'fence', 60, 39, 'airborne', 'n-group', 'Group of people at perimeter fence'],
  ['00:33', 1, 'dock', 30, 25, 'returning', 'n-pad2', 'Docking pad clear, drone landing'],
  ['03:05', 1, 'dock', 30, 97, 'launching', 'n-pad2', 'Docking pad clear, drone launching'],
  ['03:09', 1, 'garage', 60, 90, 'airborne', 'n-lot', 'Parked cars in garage lot, no movement'],
  ['03:14', 1, 'fence', 60, 81, 'airborne', 'n-fence3', 'Person walking along perimeter fence'],
  ['03:40', 1, 'dock', 30, 31, 'returning', 'n-pad', 'Docking pad clear, drone landing'],
];
// the second drone covers the places the first one has just left
const raw2 = [
  ['15:20', 0, 'gate', 24, 95, 'airborne', 'whitecar2', 'White sports car leaving main gate'],
  ['15:25', 0, 'fence', 60, 84, 'airborne', 'd-fence', 'Fence line clear'],
  ['17:43', 0, 'garage', 22, 90, 'airborne', 'walker2', 'Pedestrian crossing far end of garage lot'],
  ['17:48', 0, 'fence', 60, 78, 'airborne', 'd-fence2', 'Fence line clear'],
  ['00:04', 1, 'fence', 60, 93, 'airborne', 'n-fence4', 'Person near perimeter fence'],
  ['00:08', 1, 'garage', 70, 85, 'airborne', 'n-lot3', 'Person near garage lot'],
  ['00:27', 1, 'fence', 60, 48, 'airborne', 'n-group2', 'Group of people at perimeter fence'],
];
export const DRONES = [{ id: 'd1', name: 'Drone 1', fixed: true }, { id: 'd2', name: 'Drone 2', fixed: true }];
export const COLORS = ['#1f6fe0', '#8a3ffc', '#0f8f7e', '#b86e00', '#c2327f', '#4b6584', '#2f7d32', '#a3475a'];
const make = (rows, prefix, drone) => rows.map(([time, nd, zone, alt, battery, dock, media, text], i) => ({ id: prefix + String(i + 1).padStart(2, '0'), t: at(time, nd), drone, zone, alt, battery, dock, media, text, origin: 'scenario_text' }));
export const scenario = () => [...make(raw, 'F', 'd1'), ...make(raw2, 'G', 'd2')].sort((a, b) => a.t - b.t);

// Footage a newly added drone can meet at each place.
const LIBRARY = {
  gate: { day: [['gate-clear', 'Main gate clear'], ['hatchback', 'White hatchback at main gate'], ['redcar', 'Red sedan and silver car at main gate'], ['whitecar2', 'White sports car leaving main gate']], night: [['n-gate1', 'Person standing at main gate'], ['n-gate-car', 'Car outside main gate'], ['n-gate2', 'Person at main gate']] },
  garage: { day: [['walker', 'Person in dark jacket walking across garage lot'], ['lot-clear', 'Garage lot clear'], ['greysedan', 'Grey sedan and cyclist in garage lot'], ['whitesedan', 'White SUV driving through garage lot']], night: [['n-walk', 'Person walking into garage lot'], ['n-lot', 'Parked cars in garage lot, no movement'], ['n-lotcar', 'Car alone in garage lot']] },
  fence: { day: [['d-fence', 'Fence line clear'], ['d-fence2', 'Fence line clear']], night: [['n-fence3', 'Person walking along perimeter fence'], ['n-fenceb', 'Fence line clear'], ['n-group', 'Group of people at perimeter fence']] },
  dock: { day: [['d-pad', 'Docking pad clear']], night: [['n-pad2', 'Docking pad clear']] },
};
/** One simulated patrol: start at time t, visit the route twice, a stop every three minutes. */
export function patrol(d) {
  const stops = [...d.route, ...d.route];
  return stops.map((zone, i) => {
    const t = d.t + i * 3, h = t % 1440 / 60, lib = LIBRARY[zone][h >= 6.5 && h < 18.5 ? 'day' : 'night'], [media, text] = lib[(d.seed + i) % lib.length];
    return { id: `${d.id}-${i + 1}`, t, drone: d.id, zone, alt: zone === 'dock' ? 12 : 60, battery: Math.max(8, 97 - i * 7), dock: 'airborne', media, text, origin: 'scenario_text' };
  });
}
export const PRESETS = [
  { name: 'Loiterer', zone: 'gate', text: 'Person in red jacket loitering at main gate' },
  { name: 'Truck', zone: 'garage', text: 'Blue Ford F150 entering garage' },
  { name: 'Fence climb', zone: 'fence', text: 'Masked person climbing fence' },
  { name: 'Fire', zone: 'garage', text: 'Flames and smoke at garage' },
  { name: 'Glass', zone: 'garage', text: 'Glass breaking at garage' },
  { name: 'Car A', zone: 'gate', text: 'White sedan, plate TN09BX4421, at main gate' },
  { name: 'Car B', zone: 'gate', text: 'White sedan, plate KA05MH7788, at main gate' },
  { name: 'Copied plate', zone: 'garage', text: 'Black SUV, plate TN09BX4421, in garage lot' },
  { name: 'Person A', zone: 'garage', text: 'Tall person in red shirt and blue jeans with backpack in garage lot' },
  { name: 'Person B', zone: 'garage', text: 'Short person in red shirt and black trousers in garage lot' },
  { name: 'Dog', zone: 'fence', text: 'Dog digging near fence line' },
];
