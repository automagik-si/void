/** Notes on the canvas, written by hand (bridge/notes.mjs). */
const text = { type: "string" };
export default {
  id: "notes",
  name: "Notes",
  description: "Plain words on the canvas, written by hand.",
  kinds: { "void-note": { label: "Note", face: "note.tsx", actions: ["write"], schema: { type: "object", required: ["text"], properties: { title: text, text, by: { type: "object", properties: { id: text, name: text, visitor: { type: "boolean" } } } } } } },
};
