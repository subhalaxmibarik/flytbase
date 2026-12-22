// Signed tokens for shared watches. The server is the only thing that can make one, so the browser can ask for access but cannot award itself any.
//   member token  who you are in one room (a server-chosen id) and what you may do: owner, editor or viewer
//   invite token  permission to join one room as editor or viewer. Anyone holding the link can join, like a shared document link.
// Both are HMAC-SHA256 over a JSON body with a secret that never leaves the server. Revoking bumps the room's epoch, which kills every older token at once.
// This is pseudonymous access control, not user accounts: it proves "the same holder as before" and "allowed by the owner", not who a person is in real life.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
const b64 = s => Buffer.from(s).toString('base64url');
export const DAY = 86400e3, MEMBER_TTL = 30 * DAY, INVITE_TTL = 30 * DAY;
export const sign = (secret, body) => { const p = b64(JSON.stringify(body)); return p + '.' + createHmac('sha256', secret).update(p).digest('base64url'); };
/** Returns the body, or null for anything that is not a genuine, unexpired token made with this secret. Never throws. */
export function verify(secret, token, now = Date.now()) {
  try {
    if (typeof token !== 'string' || token.length > 600) return null;
    const [p, sig, extra] = token.split('.'); if (!p || !sig || extra !== undefined) return null;
    const want = createHmac('sha256', secret).update(p).digest(), got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const body = JSON.parse(Buffer.from(p, 'base64url').toString());
    return body && typeof body === 'object' && Number.isFinite(body.exp) && body.exp > now ? body : null;
  } catch { return null; }
}
export const randomId = (n, alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789') => { const b = randomBytes(n); let s = ''; for (let i = 0; i < n; i++) s += alphabet[b[i] % alphabet.length]; return s; };
export const newSecret = () => randomBytes(32).toString('hex');
export const ROLES = ['owner', 'editor', 'viewer'];
export const member = (secret, room, uid, role, epoch, now = Date.now()) => sign(secret, { k: 'm', r: room, u: uid, role, e: epoch, exp: now + MEMBER_TTL });
export const invite = (secret, room, role, epoch, now = Date.now()) => sign(secret, { k: 'i', r: room, role, e: epoch, exp: now + INVITE_TTL });
