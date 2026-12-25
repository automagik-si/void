/**
 * The address of one place in Void, as it stands in a chat: `/matrix?at=card-4k2m9x1q`. It says what kind of place it is, and which one in
 * letters that tell nobody a name. It gives no right: the page looks for it among what its person sees anyway (linked.tsx). The bridge makes
 * it (links.mjs) and carries it through a sign-in, and only what has exactly this form, so it leads nowhere else.
 */
/** Without an id, `question`, `talk` and `terminal` are the copilot's own. */
export type Kind = "card" | "question" | "talk" | "terminal";
export const FORM = /^(?:card-[0-9a-z]{8}|(?:question|talk|terminal)(?:-[0-9a-z]{8})?)$/;
export const isPlace = (text: unknown): text is string => typeof text === "string" && FORM.test(text);

/** Eight letters that are always the same for an id. They hide nothing from who knows the ids, and need not. */
function lettersOf(id: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of id) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(8, "0").slice(-8);
}
export const placeOf = (kind: Kind, id = "") => (id ? `${kind}-${lettersOf(id)}` : kind);
export const pathTo = (place: string) => `/matrix?at=${place}`;
