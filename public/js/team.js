// Shared editing. Works alone until you invite someone; then every change goes to the room and back to everyone.
import { applyOp, emptyRoom } from '../engine/room.js';
const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const rid = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => (x % 36).toString(36)).join('');
// Alone you are your own owner. In a shared watch the server decides who you are: it gives you an id and a role inside a signed token, and every request is judged by that token.
export const T = { doc: emptyRoom(), room: null, token: '', role: 'owner', invites: null, me: { id: keep.get('nj-id') || rid(10), name: keep.get('nj-name') || '', role: 'owner' }, error: '' };
keep.set('nj-id', T.me.id);
let log = [], queue = [], sent = [], busy = false, fails = 0, lastHere = 0, seen = -1, changed = () => {};
const replay = base => [...sent.map(s => s.op), ...queue].reduce((d, op) => { try { return applyOp(d, op, T.me); } catch { return d; } }, base);
// A change counts as saved only once it is seen in the shared copy. If it went missing, it is sent again.
const settle = doc => { sent = sent.filter(s => !doc.done.includes(s.op.oid)); const lost = sent.filter(s => Date.now() - s.at > 2500); if (lost.length) { sent = sent.filter(s => !lost.includes(s)); queue.unshift(...lost.map(s => s.op)); } };
const update = doc => { settle(doc); T.doc = replay(doc); changed(); };
export const rename = n => { T.me.name = n; keep.set('nj-name', n); };
export const onChange = fn => changed = fn;
export const online = p => Date.now() - p.at < 60000;

export function act(op) {
  if (op.op !== 'here') op = { ...op, oid: rid(10) };
  let next; try { next = applyOp(T.doc, op, T.me); } catch (e) { return e.message; }
  T.doc = next; if (T.room) { queue.push(op); flush(); } else if (op.op !== 'here') log.push(op);
  changed(); return '';
}
const auth = () => T.token ? { authorization: 'Bearer ' + T.token } : {};
const adopt = r => { if (r.uid) T.me.id = r.uid; if (r.role) T.role = T.me.role = r.role; if (r.token) { T.token = r.token; keep.set('nj-tok-' + T.room, r.token); } if (r.invites) T.invites = r.invites; };
async function post(body) {
  const r = await fetch('/api/room', { method: 'POST', headers: { 'content-type': 'application/json', ...auth() }, body: JSON.stringify({ id: T.room, name: T.me.name, ...body }) });
  if (r.status === 401) { T.dead = true; T.error = 'Your access ended. Ask for a new invite link.'; changed(); throw new Error('401'); }
  if (!r.ok) throw new Error(String(r.status)); return r.json();
}
async function flush() {
  if (busy || !queue.length || !T.room) return; busy = true; const n = Math.min(queue.length, 40); let ok = false;
  try { const r = await post({ ops: queue.slice(0, n) }); adopt(r); sent.push(...queue.splice(0, n).filter(o => o.oid).map(op => ({ op, at: Date.now() }))); fails = 0; T.error = r.refused && r.why ? 'Not allowed: ' + r.why : ''; ok = true; update(r.doc); }
  catch { fails++; if (!T.dead) T.error = 'Not connected'; changed(); } finally { busy = false; }
  if (ok && queue.length) flush();
}
async function poll() {
  if (!T.room || document.hidden || busy || T.dead) return;
  if (queue.length) return flush();
  if (T.role !== 'viewer' && Date.now() - lastHere > 25000) { lastHere = Date.now(); queue.push({ op: 'here' }); return flush(); }
  busy = true;
  try { const r = await fetch(`/api/room?id=${T.room}&v=${sent.length ? '' : seen}`, { headers: auth() }); if (r.status === 401) { T.dead = true; T.error = 'Your access ended. Ask for a new invite link.'; changed(); return; } if (!r.ok) throw 0; const j = await r.json(); adopt(j); fails = 0; const was = T.error; T.error = ''; if (j.doc) { seen = j.doc.v; update(j.doc); } else if (was) changed(); }
  catch { if (++fails > 1) { T.error = 'Not connected'; changed(); } } finally { busy = false; }
}
const linkFor = k => `${location.origin}${location.pathname}?room=${T.room}&k=${k}`;
/** Turn this private watch into a shared one. The server makes the room and makes you its owner. Returns the link that lets people edit. */
export async function invite() {
  if (!T.room) {
    busy = true;
    try {
      const r = await fetch('/api/room', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create', name: T.me.name, ops: log.slice(-79) }) });
      if (!r.ok) throw 0; const j = await r.json(); T.room = j.id; adopt(j); log = []; lastHere = Date.now(); history.replaceState(null, '', `?room=${T.room}`); update(j.doc);
    } catch { T.room = null; throw new Error('Sharing works on the deployed site.'); } finally { busy = false; }
  }
  if (!T.invites && T.role === 'owner') { try { adopt(await post({ action: 'invites' })); } catch {} }
  if (!T.invites) throw new Error('Only the owner can make invite links.');
  return linkFor(T.invites.editor);
}
/** A link that opens the watch read-only. Owner only. */
export async function viewLink() { await invite(); return T.invites?.viewer ? linkFor(T.invites.viewer) : ''; }
/** Kill every invite link and every other person's access. Owner only. You keep yours. */
export function revoke() { T.invites = null; return act({ op: 'revoke' }); }
export async function join() {
  const q = new URLSearchParams(location.search), id = q.get('room'), k = q.get('k'); if (!id) return false;
  T.room = id; T.token = keep.get('nj-tok-' + id) || '';
  try {
    let r = T.token ? await fetch(`/api/room?id=${encodeURIComponent(id)}`, { headers: auth() }) : null;
    if (!r || r.status === 401) { // no session yet, or it ended: use the invite in the link, if there is one
      T.token = ''; if (!k) throw Object.assign(new Error('invite'), { invite: true });
      r = await fetch('/api/room', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'join', id, invite: k, name: T.me.name }) });
      if (r.status === 401) throw Object.assign(new Error('invite'), { invite: true });
    }
    if (!r.ok) throw 0; const j = await r.json(); adopt(j); history.replaceState(null, '', `?room=${id}`); update(j.doc); return true;
  } catch (e) { T.room = null; T.token = ''; T.error = e?.invite ? 'This invite link is not valid any more. Ask for a new one.' : 'This shared watch was not found'; changed(); return false; }
}
setInterval(poll, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
