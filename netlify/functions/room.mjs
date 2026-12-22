// Shared watch.
//   POST { action:'create', name }                 -> a new room; you become its owner. Returns the room id, your token and two invite tokens.
//   POST { action:'join', id, invite, name }       -> exchange an invite token for a member token (editor or viewer).
//   POST { action:'invites', id }  (owner)         -> fresh invite tokens.
//   POST { id, ops, name }          Authorization: Bearer <member token>   -> change the room.
//   GET  ?id=..&v=..                Authorization: Bearer <member token>   -> read it.
// Identity comes only from the signed token. The browser sends a display name and nothing else about who it is.
// Stored in Netlify Blobs (no setup). Writes are compare-and-swap, so two people never overwrite each other. The signing secret is NIGHTJAR_SECRET if set, otherwise generated once and kept in the same store (see store.mjs).
import { applyOp, emptyRoom } from '../../public/engine/room.js';
import { verify, member, invite, randomId } from '../auth.mjs';
import { storage, secretOf, bearer, current } from '../store.mjs';
const log = o => { if (!process.env.NODE_TEST_CONTEXT) console.log(JSON.stringify({ fn: 'room', at: new Date().toISOString(), ...o })); };
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const okId = id => typeof id === 'string' && /^[a-z0-9]{12}$/.test(id);
const tokens = (secret, id, epoch, uid, role) => ({ token: member(secret, id, uid, role, epoch), invites: role === 'owner' ? { editor: invite(secret, id, 'editor', epoch), viewer: invite(secret, id, 'viewer', epoch) } : undefined });
/** The caller, from the token alone. Null when the token is not genuine, is for another room, or was revoked. */
function who(secret, req, id, doc) { const c = verify(secret, bearer(req)); return c && c.k === 'm' && c.r === id && current(c, doc) && ['owner', 'editor', 'viewer'].includes(c.role) && typeof c.u === 'string' ? c : null; }

export default async req => {
  let db, secret; try { db = await storage(); secret = await secretOf(db); } catch (e) { console.warn('[room]', e.name); return json({ error: 'storage' }, 503); }
  try {
    if (req.method === 'GET') {
      const q = new URL(req.url).searchParams, id = q.get('id'); if (!okId(id)) return json({ error: 'bad id' }, 400);
      const x = await db.read(id); if (!x) return json({ error: 'not found' }, 404);
      const c = who(secret, req, id, x.doc); if (!c) return json({ error: 'no access' }, 401);
      return json(String(x.doc.v) === q.get('v') ? { same: true, role: c.role } : { doc: x.doc, role: c.role });
    }
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    const raw = await req.text(); if (raw.length > 40000) return json({ error: 'too large' }, 413);
    let b; try { b = JSON.parse(raw); } catch { return json({ error: 'bad request' }, 400); }
    if (!b || typeof b !== 'object') return json({ error: 'bad request' }, 400);
    const name = typeof b.name === 'string' ? b.name.slice(0, 24) : '';

    if (b.action === 'create') { // a room is made by the server, with a server-chosen id and owner
      const id = randomId(12), uid = randomId(16), me = { id: uid, name, role: 'owner' };
      let doc = emptyRoom(); const ops = Array.isArray(b.ops) ? b.ops.slice(0, 80) : []; let refused = 0;
      for (const op of [{ op: 'here' }, ...ops]) try { doc = applyOp(doc, op, me); } catch { refused++; }
      if (!(await db.write(id, doc, null))) return json({ error: 'busy' }, 409);
      log({ action: 'create', ok: true });
      return json({ id, role: 'owner', uid, doc, refused, ...tokens(secret, id, 0, uid, 'owner') });
    }
    if (b.action === 'join') {
      if (!okId(b.id)) return json({ error: 'bad request' }, 400);
      const x = await db.read(b.id); if (!x) return json({ error: 'not found' }, 404);
      const c = verify(secret, b.invite); if (!c || c.k !== 'i' || c.r !== b.id || c.e !== (x.doc.epoch || 0) || !['editor', 'viewer'].includes(c.role)) return json({ error: 'invite not valid' }, 401);
      const uid = randomId(16); log({ action: 'join', role: c.role, ok: true });
      return json({ id: b.id, role: c.role, uid, doc: x.doc, ...tokens(secret, b.id, c.e, uid, c.role) });
    }
    if (!okId(b.id) || !Array.isArray(b.ops) && b.action !== 'invites' || (b.ops && b.ops.length > 80)) return json({ error: 'bad request' }, 400);

    for (let i = 0; i < 8; i++) {
      const x = await db.read(b.id); if (!x) return json({ error: 'not found' }, 404);
      const c = who(secret, req, b.id, x.doc); if (!c) return json({ error: 'no access' }, 401);
      if (b.action === 'invites') return c.role === 'owner' ? json({ role: c.role, invites: tokens(secret, b.id, x.doc.epoch || 0, c.u, 'owner').invites }) : json({ error: 'owner only' }, 403);
      const me = { id: c.u, name, role: c.role }; // role and id come from the token. Never from the request body.
      let doc = x.doc, refused = 0, why = '';
      for (const op of b.ops) try { doc = applyOp(doc, op, me); } catch (e) { refused++; why = String(e.message || 'refused').slice(0, 60); }
      if (doc === x.doc) return json({ doc, role: c.role, refused, why });
      if (await db.write(b.id, doc, x.tag ?? null)) {
        // confirm it stuck; if another save landed on top, put ours back
        await new Promise(r => setTimeout(r, 60 + Math.random() * 60));
        const now = await db.read(b.id), kept = now?.doc.done ?? [];
        if (b.ops.every(o => !o.oid || kept.includes(o.oid) || !doc.done.includes(o.oid))) {
          const revoked = (now.doc.epoch || 0) !== (x.doc.epoch || 0); // the owner just revoked every link: hand them a token for the new epoch
          return json({ doc: now.doc, role: c.role, refused, why, ...(revoked && c.role === 'owner' ? tokens(secret, b.id, now.doc.epoch, c.u, 'owner') : {}) });
        }
        continue;
      }
      await new Promise(r => setTimeout(r, 30 + Math.random() * 120 * (i + 1))); // someone else wrote first: read again and reapply
    }
    log({ ok: false, reason: 'busy', note: 'retries exhausted, other writers kept winning' });
    return json({ error: 'busy' }, 409);
  } catch (e) { log({ ok: false, reason: 'exception', name: e?.name }); return json({ error: 'server' }, 500); } // never the message, never a stack
};
export const config = { path: '/api/room', rateLimit: { windowLimit: 150, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
