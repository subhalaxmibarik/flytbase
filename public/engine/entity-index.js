// Candidate lookup for the Identifier, the Verifier and the Master, so one frame costs work in proportion to what is happening NOW, not to everything ever seen.
//   plates      every entity that ever carried a plate, by plate: a plate match is exact and never expires
//   active      per group, the entities seen in the last IDENT_WINDOW minutes: the only ones a clothes, colour or "bare Person" match may pick
//   looks, ids  counters and a set, replacing "filter the whole list" for numbering and id clashes
// Frames arrive in time order, so expiry is a queue: touch pushes (entity, time), expiry pops while the front is older than the window.
import { plateKey } from './extract.js';
export const IDENT_WINDOW = 1440; // minutes. A person or an unplated car not seen for a day is a new entity.
export function createIndex() {
  const all = [], plates = new Map(), ids = new Set(), looks = new Map(), active = new Map(), queue = []; let head = 0;
  const grp = g => active.get(g) || active.set(g, new Map()).get(g);
  const ix = {
    all,
    add(e) { all.push(e); ids.add(e.id); looks.set(e.look, (looks.get(e.look) || 0) + 1); if (e.plate) ix.setPlate(e, e.plate); },
    setPlate(e, key) { const k = ix.plateOf(key); const l = plates.get(k) || plates.set(k, []).get(k); if (!l.includes(e)) l.push(e); },
    setLook(e, look) { if (e.look === look) return; looks.set(e.look, (looks.get(e.look) || 1) - 1); looks.set(look, (looks.get(look) || 0) + 1); e.look = look; },
    plateOf: p => plateKey(String(p || '')),
    withPlate: p => plates.get(ix.plateOf(p)) || [],
    lookCount: look => looks.get(look) || 0,
    has: id => ids.has(id),
    touch(e, t) { grp(e.group).set(e.id, e); queue.push([e, t]); },
    expire(t) { // drop entities not seen within the window; a record is stale if the entity was touched again since
      while (head < queue.length && queue[head][1] < t - IDENT_WINDOW) { const [e, at] = queue[head++]; if (e.last ? e.last.t <= at : true) grp(e.group).delete(e.id); }
      if (head > 4096 && head * 2 > queue.length) { queue.splice(0, head); head = 0; }
    },
    /** Entities of a group seen within `minutes` of t, oldest first. */
    recent(group, t, minutes = IDENT_WINDOW) { const out = []; for (const e of grp(group).values()) if (!e.last || t - e.last.t <= minutes) out.push(e); return out; },
    activeCount: () => [...active.values()].reduce((n, m) => n + m.size, 0),
  };
  return ix;
}
