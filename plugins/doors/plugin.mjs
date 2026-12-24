/** Doors: a space of somebody else that is shared with the owner stands on their canvas as a card (bridge/doors.mjs). */
const text = { type: "string" }, time = { type: "number" };
export default {
  id: "doors",
  name: "Doors",
  description: "The spaces others share with you, as doors on your canvas, and who visited yours.",
  kinds: {
    door: { label: "Door", private: true, face: null, schema: { type: "object", required: ["title", "by", "may"], properties: { title: text, by: text, may: { enum: ["see", "comment", "edit"] }, color: text } } },
    visit: { label: "Visit", private: true, face: null, schema: { type: "object", required: ["name", "share", "from"], properties: { title: text, name: text, person: text, share: text, may: text, shared_at: time, from: time, until: time, wrote: { type: "object" } } } },
  },
};
