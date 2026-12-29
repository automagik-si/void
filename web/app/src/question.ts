/** The words of a question of the copilot's program, apart from the page (bridge/questions.mjs asks it, questions.tsx draws it). */
export type Question = {
  id: string; at: string; agent: string | null; where: string | null; kind: string; name: string; color: string | null; tool: string; what: string; why: string; command: string;
  for_good: boolean; until: number | null; answerable: boolean; pressing: boolean; trouble: string; stood?: { since: number; words: boolean } | null;
};

/** No press counts before the notice has stood this long in sight: what one was about to do was meant for something else. */
export const STANDS = 1000;

const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
/** The command letter by letter: what a page would hide or turn round is shown by its number. */
export const plainly = (text: string) => text.replace(HIDDEN, (c) => `⟨${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`);

/** Whose words come next. Only a permission is answered here; the rest is said in its terminal. */
export const says = (kind: string) => (({ permission: "wants to:", question: "asks you:", auth: "needs you to sign in:" }) as Record<string, string>)[kind] ?? "waits for you:";

/** At the words of whoever wrote while the copilot's program asks something. */
export const keptFor = (name = "Your copilot", renews = false) => (renews ? `${name} hands over to a fresh session, your words are kept for it` : `${name} is waiting for an answer, your words are kept`);
/** Since when it stands still, for the owner. */
export const stoodStill = ({ since, words }: { since: number; words: boolean }) => `Nothing goes on since ${new Date(since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.${words ? " Your words are kept and go in afterwards." : ""}`;

/** What for, in one sentence. */
export function asks({ what, tool, kind }: Pick<Question, "what" | "tool"> & { kind?: string }) {
  const said = plainly(what).trim().replace(/[.\s]+$/, "");
  if (said || (kind && kind !== "permission")) return said || "Look in its terminal";
  return tool === "Bash" ? "Run a command it did not describe" : tool ? `Use “${tool}”` : "Do something that only its terminal shows";
}

/** The command as it stands there unasked: whole when it is short, else how it begins and what the rest is called. */
export function inSight(command: string): { begin: string; rest: string } {
  const lines = command.split("\n"), letters = [...command];
  if (lines.length <= 3 && letters.length <= 200) return { begin: command, rest: "" };
  return { begin: [...lines.slice(0, 3).join("\n")].slice(0, 200).join(""), rest: lines.length > 3 ? `${lines.length} lines` : `${letters.length} letters` };
}

/** What a key does while the notice has the keyboard. `on`: what in it has it. `hidden`: a part of the command is not in sight. */
export function meaning(key: string, on: "allow" | "deny" | "other" | "sheet", forGood: boolean, hidden: boolean): "allow" | "deny" | "open" | "nothing" | "its own" {
  if (key === "Escape") return "deny";
  if (key !== "Enter" || on === "other") return "its own";
  if (on === "deny") return "deny";
  if (hidden) return "open"; // nobody allows with a key what they have not seen
  return forGood ? "nothing" : "allow"; // what may delete takes a press on the button itself
}
