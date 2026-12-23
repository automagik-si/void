/**
 * What the signed-in owner said to an overseer, word for word: one line for each in owner-words.jsonl, added and never
 * changed. Only requests that carry the owner's own sign-in come here (void-bridge.mjs), never a tool of an agent, the
 * copilot's included. It is not in the world, which programs on this computer can write.
 *
 * It does not guard against a program of the same user on this computer: that one can write this file, or use the sign-in.
 */
import crypto from "node:crypto";
import fs from "node:fs";

export function createOwnerWords({ file, now = Date.now }) {
  const all = [];
  try { for (const line of fs.readFileSync(file, "utf8").split("\n")) try { if (line) all.push(Object.freeze(JSON.parse(line))); } catch {} } catch {}
  return {
    /** `question`: { id, text } when it answers one. Null for anybody but the owner. */
    write(human, { to, project, where, text, card, question, message }) {
      if (human?.role !== "owner" || human.kind !== "human") return null;
      const entry = Object.freeze({ id: `w_${crypto.randomBytes(8).toString("hex")}`, at: new Date(now()).toISOString(), to, project, where, text, card, question, message });
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      all.push(entry);
      return entry;
    },
    to: ({ id, project }) => all.filter((e) => e.to === id && e.project === project),
  };
}
