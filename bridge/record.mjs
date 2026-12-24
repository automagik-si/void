/**
 * What visitors did here (docs/WORLD.md). Each visit is a thing of kind `visit`, for the people of this space alone: who, by
 * which share, from when to when, and which things they changed. What a thing was before is in the world's record already,
 * with who changed it, so the owner can have back what was there.
 */
import crypto from "node:crypto";
import { isVisitor } from "./roles.mjs";

const fail = (status, error, message) => ({ ok: false, status, error, message });
const PAGE = 100; // as many of a thing's changes are read to find what was there before

/** `changed` hears when the record has something new, `report` what the world should know of a visit. */
export function createRecord({ things, changed = () => {}, report = () => {}, log = console.error, clock = Date.now }) {
  const now = new Map(); // visitor's id -> the id of their visit, while they are here
  const visits = () => things.list("visit");
  let turn = Promise.resolve();
  const inTurn = (run) => { const done = turn.then(run); turn = done.catch((err) => log(`[record] ${err.message}`)); return done; };
  const keep = async (id, data) => { const d = await things.put({ id, kind: "visit", data }); if (!d.ok) log(`[record] A visit is not written down: ${d.message ?? d.error}`); changed(); };
  /** Whoever was here when Void stopped is not any more. */
  const tidy = () => inTurn(async () => { for (const t of visits()) if (!t.data.until && ![...now.values()].includes(t.id)) await keep(t.id, { ...t.data, until: Math.max(t.data.from, ...Object.values(t.data.wrote ?? {}).map((w) => w.at)) }); });
  /** The last word on a thing: who wrote it, when it was a visitor and nobody wrote after them. */
  function lines() {
    const out = {};
    for (const { id: visit, data: v } of visits()) for (const [id, w] of Object.entries(v.wrote ?? {})) if (!w.seen && things.get(id)?.version === w.version) out[id] = { name: v.name, at: w.at, share: v.share, shared_at: v.shared_at, visit };
    return out;
  }
  return {
    tidy, lines,
    begin: ({ id: person, name }, share, nonce) => inTurn(async () => {
      const id = `visit-${nonce}`;
      now.set(person, id);
      report(nonce, {});
      await keep(id, { title: name, name, person, share: share.id, may: share.may, shared_at: share.at, from: clock() });
    }),
    end: (person) => inTurn(async () => {
      const id = now.get(person), t = id && things.get(id);
      now.delete(person);
      if (!t) return;
      report(id.slice(6), { edited: Object.keys(t.data.wrote ?? {}), over: true });
      await keep(id, { ...t.data, until: clock() });
    }),
    /** A visitor changed this thing: the version that stands now is theirs. */
    wrote: (human, thing) => (!isVisitor(human) ? null : inTurn(async () => {
      const id = now.get(human.id), t = id && things.get(id);
      if (!t) return;
      const wrote = { ...t.data.wrote, [thing.id]: { version: thing.version, at: clock() } };
      report(id.slice(6), { edited: Object.keys(wrote) });
      await keep(id, { ...t.data, wrote });
    })),
    /** The owner has read it: the line goes, the record stays. */
    seen: (id) => inTurn(async () => {
      const line = lines()[id];
      if (!line) return fail(404, "not_found", "There is nothing to read there any more.");
      const { data } = things.get(line.visit);
      await keep(line.visit, { ...data, wrote: { ...data.wrote, [id]: { ...data.wrote[id], seen: true } } });
      return { ok: true };
    }),
    /** What stood there before the visitor wrote. What they brought goes. */
    undo: (id) => inTurn(async () => {
      const line = lines()[id], thing = things.get(id);
      if (!line) return fail(409, "changed", "Somebody wrote there since. Nothing was undone.");
      const { person } = things.get(line.visit).data, past = await things.past(id, PAGE);
      const before = past.findLast((e) => e.actor_id !== person && e.payload?.object);
      if (before) return things.put({ id, kind: thing.kind, data: before.payload.object.data });
      if (past[0]?.kind !== "object.created") return fail(410, "too_far", "Void does not remember any more what stood there before.");
      const gone = await things.remove(id);
      return gone.ok ? { ok: true, gone: true } : gone;
    }),
  };
}
