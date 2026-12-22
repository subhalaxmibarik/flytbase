// Undo for the operator's own shared-state actions: alert status (acknowledge, resolve, false positive, reopen), taking an alert, trusting a visitor.
// Pure functions over the room document (public/engine/room.js), so they are tested without a browser. Nothing here navigates or reloads anything.
export const MAX_UNDO = 20;
const own = (doc, id) => doc.owner?.[id];
/** What would reverse this op, given the document BEFORE it is applied? Returns null when the op is not undoable.
 *  `expect` is what the document must still say for the undo to be safe: if somebody else has changed it since, undoing would overwrite their work. */
export function inverseOf(op, doc, me) {
  if (op?.op === 'status') {
    const prev = doc.status?.[op.id], was = prev?.s || '';
    if (was === (op.s || '')) return null;
    const inverse = { op: 'status', id: op.id, s: was, label: op.label, ...(was === 'fp' && prev?.reason ? { reason: prev.reason } : {}) };
    return { inverse, expect: { kind: 'status', id: op.id, s: op.s || '' }, text: `${{ ack: 'acknowledging', res: 'resolving', fp: 'dismissing', '': 'reopening' }[op.s || '']} ${op.label || 'an alert'}` };
  }
  if (op?.op === 'trust') {
    const was = !!doc.trusted?.[op.id]; if (was === !!op.on) return null;
    return { inverse: { op: 'trust', id: op.id, on: was, label: op.label }, expect: { kind: 'trust', id: op.id, on: !!op.on }, text: `${op.on ? 'trusting' : 'untrusting'} ${op.label || 'a visitor'}` };
  }
  if (op?.op === 'take') {
    const cur = own(doc, op.id);
    // taking over from someone else cannot be reversed with the ops that exist (a take always names the caller), so it is not offered
    if (op.on && cur && cur.id !== me?.id) return null; if (!op.on && cur && cur.id !== me?.id) return null; if (!!op.on === !!cur) return null;
    return { inverse: { op: 'take', id: op.id, on: !!cur, label: op.label }, expect: { kind: 'take', id: op.id, on: !!op.on, by: me?.id }, text: `${op.on ? 'taking' : 'dropping'} ${op.label || 'an alert'}` };
  }
  return null;
}
/** Is the document still the way the action left it? */
export function stillApplies(entry, doc) {
  const e = entry.expect;
  if (e.kind === 'status') return (doc.status?.[e.id]?.s || '') === e.s;
  if (e.kind === 'trust') return !!doc.trusted?.[e.id] === e.on;
  if (e.kind === 'take') return e.on ? own(doc, e.id)?.id === e.by : !own(doc, e.id);
  return false;
}
/** A bounded stack: push after a successful action, pop to undo. */
export function makeStack(max = MAX_UNDO) {
  const items = [];
  return { push: e => { items.push(e); if (items.length > max) items.shift(); }, pop: () => items.pop(), peek: () => items[items.length - 1], get size() { return items.length; }, clear: () => { items.length = 0; } };
}
