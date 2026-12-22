// A small two-drone watch with known answers, for the search reliability tests. Times are minutes from midnight; next-day times add 1440.
import { build } from '../public/engine/engine.js';
const at = (hhmm, next = 0) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m + next * 1440; };
const F = (id, drone, hhmm, next, zone, text) => ({ id, t: at(hhmm, next), drone, zone, alt: 30, battery: 80, dock: 'airborne', text });
export const FRAMES = [
  F('A01', 'd1', '12:00', 0, 'garage', 'Blue Ford F150 entering garage'),
  F('A02', 'd1', '12:30', 0, 'gate', 'Courier in a brown jacket at main gate'),
  F('A03', 'd2', '12:33', 0, 'gate', 'Courier in a brown jacket at main gate'),
  F('A04', 'd1', '15:10', 0, 'fence', 'Dog running along fence line'),
  F('A05', 'd1', '17:40', 0, 'garage', 'Blue Ford F150 entering garage'),
  F('A06', 'd1', '23:58', 0, 'gate', 'Hooded person at the main gate'),
  F('A07', 'd2', '00:10', 1, 'fence', 'Hooded person at perimeter fence'),
  F('A08', 'd1', '00:20', 1, 'gate', 'Grey sedan parked outside main gate'),
  F('A09', 'd2', '00:25', 1, 'fence', 'Person climbing the perimeter fence'),
  F('A10', 'd1', '02:30', 1, 'fence', 'Fox near perimeter fence'),
  F('A11', 'd1', '03:40', 1, 'dock', 'Docking pad clear, drone landing'),
];
export const watch = () => build(FRAMES.map(f => ({ ...f })));
export const clk = t => String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
