// Shared watch. One pure reducer, used by the page and by the server, so both always agree.
import { DEFAULTS } from './core.js';
import { ZONES } from './scenario.js';
export const emptyRoom = () => ({ v: 0, epoch: 0, revoked: {}, people: {}, status: {}, owner: {}, notes: {}, trusted: {}, rules: { ...DEFAULTS }, drones: [], frames: [], feed: [], done: [] });
const RANGE = { start: [0, 23], end: [0, 23], loiterMin: [1, 10], repeatMin: [2, 6], batteryMin: [5, 60] };
const key = s => { if (typeof s !== 'string' || !/^[\w:+@.-]{1,160}$/.test(s) || /^(__proto__|constructor|prototype)$/.test(s)) throw new Error('bad key'); return s; };
const text = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (v, a, b) => { v = Number(v); if (!Number.isFinite(v)) throw new Error('bad number'); return Math.max(a, Math.min(b, v)); };
const zone = z => { if (!Object.hasOwn(ZONES, z)) throw new Error('bad zone'); return z; };

// Roles. The server takes `me` from a signed token, so id and role cannot be claimed from the browser. With no role given (a private, unshared watch) you are the owner.
//   viewer: reads only.   editor: everything operational (status, take, notes, trust, typed frames).   owner: also rules, drones, and revoking links.
export const OWNER_ONLY = new Set(['rule', 'addDrone', 'dropDrone', 'revoke', 'kick']);
/** Returns a new document. Throws on anything malformed or not allowed. `me` is { id, name, role }. */
export function applyOp(doc, op, me, now = Date.now()) {
  // every change carries its own id, so sending it twice is harmless
  if (op?.oid && doc.done.includes(op.oid)) return doc;
  const role = me?.role ?? 'owner'; if (!['owner', 'editor', 'viewer'].includes(role)) throw new Error('bad role');
  if (role === 'viewer') throw new Error('read-only link');
  if (OWNER_ONLY.has(op?.op) && role !== 'owner') throw new Error('owner only');
  const d = structuredClone(doc), uid = key(me?.id), base = text(me?.name, 24) || 'Someone';
  // names are labels the browser chooses, so two people can pick the same one: the id tail tells them apart in the feed
  const who = Object.entries(d.people).some(([id, p]) => id !== uid && p.name === base) ? `${base} #${uid.slice(-3)}` : base;
  const say = t => { if (d.feed[0]?.by === who && d.feed[0].text === t) { d.feed[0].at = now; return; } d.feed.unshift({ by: who, text: t, at: now }); d.feed.length = Math.min(d.feed.length, 40); };
  switch (op?.op) {
    case 'here': break;
    case 'kick': { // cut one person's token. They can still rejoin with an invite link unless the owner also revokes the links: tokens are per join, not per human
      const t = key(op.uid), p = d.people[t]; if (t === uid) throw new Error('cannot remove yourself'); if (p?.role === 'owner') throw new Error('cannot remove the owner');
      d.revoked ||= {}; if (!d.revoked[t] && Object.keys(d.revoked).length >= 100) throw new Error('too many removals: cancel all links instead');
      d.revoked[t] = 1; const nm = p?.name || 'someone'; delete d.people[t]; say(`removed ${nm}`); break;
    }
    case 'revoke': d.epoch = (d.epoch || 0) + 1; say('revoked every invite link'); break;
    case 'status': { // ack: seen and being handled. res: dealt with. fp: not a real threat (reason kept). '': back to open
      const id = key(op.id); if (!['ack', 'res', 'fp', ''].includes(op.s)) throw new Error('bad status');
      if (op.s) d.status[id] = { s: op.s, by: who, at: now, ...(op.s === 'fp' && text(op.reason, 120) ? { reason: text(op.reason, 120) } : {}) }; else delete d.status[id];
      say(`${{ ack: 'acknowledged', res: 'resolved', fp: 'dismissed as a false positive:', '': 'reopened' }[op.s]} ${text(op.label, 60) || 'an alert'}`); break; }
    case 'take': { const id = key(op.id); if (op.on) d.owner[id] = { id: uid, name: who }; else delete d.owner[id]; say(`${op.on ? 'took' : 'dropped'} ${text(op.label, 60) || 'an alert'}`); break; }
    case 'note': { const id = key(op.id), t = text(op.text, 200); if (!t) throw new Error('empty'); (d.notes[id] ||= []).push({ by: who, text: t, at: now }); d.notes[id] = d.notes[id].slice(-10); say(`noted on ${text(op.label, 60) || 'an alert'}: ${t.slice(0, 60)}`); break; }
    case 'trust': { const id = key(op.id); if (op.on) d.trusted[id] = 1; else delete d.trusted[id]; say(`${op.on ? 'trusted' : 'stopped trusting'} ${text(op.label, 60)}`); break; }
    case 'rule': { const k = key(op.k); if (!Object.hasOwn(DEFAULTS, k)) throw new Error('bad rule'); d.rules[k] = k in RANGE ? num(op.v, ...RANGE[k]) : !!op.v; say(`changed the rule ${text(op.label, 40) || k}`); break; }
    case 'addDrone': {
      if (d.drones.length >= 6) throw new Error('too many drones');
      const id = key(op.id), route = (Array.isArray(op.route) ? op.route : []).slice(0, 4).map(zone); if (!route.length || d.drones.some(x => x.id === id) || /^d[12]$/.test(id)) throw new Error('bad drone');
      const name = text(op.name, 24) || 'New drone'; d.drones.push({ id, name, route, t: num(op.t, 0, 4320), seed: num(op.seed, 0, 99) | 0 }); say(`added ${name}`); break;
    }
    case 'dropDrone': { const x = d.drones.find(x => x.id === op.id); d.drones = d.drones.filter(x => x.id !== op.id); if (x) say(`removed ${x.name}`); break; }
    case 'frame': {
      if (d.frames.length >= 40) throw new Error('too many frames');
      const t = text(op.text, 160); if (!t) throw new Error('empty'); const id = key(op.id); if (!/^X/.test(id) || d.frames.some(x => x.id === id)) throw new Error('bad frame');
      d.frames.push({ id, t: num(op.t, 0, 4320), drone: key(op.drone || 'd1'), zone: zone(op.zone), alt: num(op.alt, 0, 200), battery: num(op.battery, 0, 100), dock: ['airborne', 'returning', 'launching', 'docked'].includes(op.dock) ? op.dock : 'airborne', text: t, origin: op.origin === 'scenario_text' ? 'scenario_text' : 'operator_text' }); say(`added a frame: ${t.slice(0, 60)}`); break;
    }
    default: throw new Error('bad op');
  }
  // a shared room is public to anyone holding its id, so every collection has a ceiling: nobody can grow the document without limit
  for (const [k, n] of [['status', 300], ['owner', 300], ['trusted', 300], ['notes', 200]]) if (Object.keys(d[k]).length > n) throw new Error('room is full: ' + k);
  if (JSON.stringify(d).length > 150000) throw new Error('room is full');
  d.people[uid] = { name: base, at: now, role };
  const ids = Object.keys(d.people).sort((a, b) => d.people[b].at - d.people[a].at); for (const x of ids.slice(20)) delete d.people[x];
  if (op.oid) { d.done.push(key(op.oid)); d.done = d.done.slice(-300); }
  d.v++;
  return d;
}
