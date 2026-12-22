// Storage and identity shared by /api/room and /api/ai.
//   storage(name)  a small compare-and-swap key/value store: Netlify Blobs when deployed, process memory for local development and tests.
//   secretOf(db)   the signing secret. NIGHTJAR_SECRET (32+ characters, set in Netlify's environment) wins; otherwise one is generated on first use and kept in the same private store.
//   identify(...)  turns a bearer token into { claims, doc } only if the token is genuine, unexpired, for a room that still exists, issued in the room's current epoch, and not kicked.
import { verify, newSecret } from './auth.mjs';
export const env = k => (globalThis.Netlify?.env?.get(k) ?? process.env[k] ?? '').trim();
const SECRET_KEY = '__secret__'; // not a valid room id, so it can never collide with one
const mems = globalThis.__njStores ||= new Map();
const local = name => {
  const memory = mems.get(name) || mems.set(name, new Map()).get(name);
  return {
    async read(id) { const x = memory.get(id); return x ? { doc: structuredClone(x.doc), tag: x.tag } : null; },
    async write(id, doc, tag) { const x = memory.get(id); if ((x?.tag ?? null) !== tag) return false; memory.set(id, { doc, tag: String(Math.random()) }); return true; },
  };
};
export async function storage(name = 'watches') {
  try {
    const { getStore } = await import('@netlify/blobs'), s = getStore({ name, consistency: 'strong' });
    return {
      async read(id) { const r = await s.getWithMetadata(id, { type: 'json' }); return r ? { doc: r.data, tag: r.etag } : null; },
      async write(id, doc, tag) { return (await s.setJSON(id, doc, tag ? { onlyIfMatch: tag } : { onlyIfNew: true })).modified; },
    };
  } catch (e) { if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) throw e; return local(name); }
}
/** The signing secret. A generated one lives in the same Blobs store as the rooms; NIGHTJAR_SECRET keeps it out of the data store entirely. */
export async function secretOf(db) {
  const fixed = env('NIGHTJAR_SECRET'); if (fixed.length >= 32) return fixed;
  const x = await db.read(SECRET_KEY); if (x?.doc?.s) return x.doc.s;
  await db.write(SECRET_KEY, { s: newSecret() }, null); // if two requests race, the loser reads the winner's secret below
  const y = await db.read(SECRET_KEY); if (!y?.doc?.s) throw new Error('secret'); return y.doc.s;
}
export const bearer = req => { const h = req.headers.get('authorization') || ''; return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; };
/** Is this claim still good for this room document? */
export const current = (c, doc) => c.e === (doc.epoch || 0) && !doc.revoked?.[c.u];
/** Bearer token -> { c, doc } or null. `rooms` is the watches store. */
export async function identify(rooms, secret, token) {
  const c = verify(secret, token); if (!c || c.k !== 'm' || typeof c.r !== 'string' || typeof c.u !== 'string' || !['owner', 'editor', 'viewer'].includes(c.role)) return null;
  const x = await rooms.read(c.r); return x && current(c, x.doc) ? { c, doc: x.doc } : null;
}
