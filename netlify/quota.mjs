// Daily call budgets for the AI endpoint. A counter per scope per UTC day, kept in the same compare-and-swap store as everything else.
// Blobs has no atomic increment, so a charge is read, check, write-if-unchanged, retried. If it cannot settle it refuses (fails closed): an unreachable counter must not mean unlimited spending.
export const day = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
/** Add `cost` to the counter `key` unless that would pass `limit`. Returns { ok, used, limit } or { ok:false, busy:true }. */
export async function charge(db, key, cost, limit, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const x = await db.read(key), used = x?.doc?.n || 0;
    if (used + cost > limit) return { ok: false, used, limit };
    if (await db.write(key, { n: used + cost }, x?.tag ?? null)) return { ok: true, used: used + cost, limit };
    await new Promise(r => setTimeout(r, 5 + Math.random() * 25 * (i + 1)));
  }
  return { ok: false, busy: true };
}
