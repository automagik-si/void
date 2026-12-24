/**
 * Notes: plain words on the canvas that people write by hand, visitors with "can edit" too (plugins/notes brings the kind).
 * Each says who wrote it last. The words of a visitor are marked as such for whoever reads them, above all the copilot.
 */
import crypto from "node:crypto";
import { isOwner, isVisitor, manages, mayEdit } from "./roles.mjs";

export const NOTE = "void-note";
const fail = (status, error, message) => ({ ok: false, status, error, message });
const BOX = { w: 1000, h: 700 }; // around where somebody looks: the note finds its place in there
const by = (human) => ({ id: human.id, name: human.name, ...(isVisitor(human) && { visitor: true }) });

export function createNotes({ things, spot, wrote = () => {} }) {
  const may = (human) => manages(human) || mayEdit(human);
  const who = (human) => (isOwner(human) ? "owner" : human.id);
  things.onAct(NOTE, async (_name, { text, version }, thing, human) => {
    if (!may(human)) return fail(403, "not_shared", "You can look here, and not change anything.");
    if (typeof text !== "string") return fail(400, "bad_words", "A note is words.");
    const done = await things.patch(thing.id, NOTE, { text: text.trim(), by: by(human) }, version, who(human));
    return done.error === "changed" ? fail(409, "changed", "Somebody else wrote here meanwhile. Copy your words, then look again.") : done.ok ? { ok: true } : done;
  }, undefined, { visitors: true });
  return {
    /** POST /api/notes { x, y }: an empty one near there. */
    async handleHttp(req, url, { human, headers = {} }) {
      if (url.pathname !== "/api/notes" || req.method !== "POST") return null;
      const say = ({ status = 200, ...d }) => Response.json(d, { status, headers });
      if (!may(human)) return say(fail(403, "not_shared", "You can look here, and not change anything."));
      const { x, y } = (await req.json().catch(() => null)) ?? {};
      if (![x, y].every((n) => Number.isFinite(n) && Math.abs(n) < 1e6)) return say(fail(400, "bad_position", "That is not a place on the canvas."));
      const id = `note-${crypto.randomBytes(8).toString("hex")}`;
      const made = await things.put({ id, kind: NOTE, data: { title: "Note", text: "", by: by(human) } }, who(human));
      if (!made.ok) return say(made);
      await wrote(human, made.thing);
      things.cards.stand(id, { title: "Note", at: spot(420, 180, { x: x - BOX.w / 2, y: y - BOX.h / 2, ...BOX }), w: 420, by: { id: human.id, name: human.name, color: human.color } });
      return say({ ok: true, id });
    },
  };
}
