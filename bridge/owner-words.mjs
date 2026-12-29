/**
 * What the owner said to an overseer, word for word: one line for each in owner-words.jsonl, added and never changed. Only two ways
 * lead here (void-bridge.mjs), and never a tool of an agent, the copilot's included: a request that carries the owner's own sign-in, and
 * a WhatsApp message that the owner's own number wrote as an answer to the one with the question (`via`, plugins/omni). It is not in the
 * world, which programs on this computer can write.
 *
 * It does not guard against a program of the same user on this computer: that one can write this file, or use the sign-in.
 */
import crypto from "node:crypto";
import fs from "node:fs";

export function createOwnerWords({ file, now = Date.now }) {
  const all = []; // the oldest do not say who wrote them: that was always the owner
  try { for (const line of fs.readFileSync(file, "utf8").split("\n")) try { if (line) all.push(Object.freeze({ by: { owner: true }, ...JSON.parse(line) })); } catch {} } catch {}
  return {
    /** `question`: { id, text } when it answers one. `by` says who wrote, `via` where, when it was not in Void. `files` stand beside the overseer's terminal (attached.mjs). Null for anybody but the owner. */
    write(human, { to, project, where, text, card, question, message, files, via }) {
      if (human?.role !== "owner" || human.kind !== "human") return null;
      const entry = Object.freeze({ id: `w_${crypto.randomBytes(8).toString("hex")}`, at: new Date(now()).toISOString(), by: { id: human.id, name: human.name, owner: human.role === "owner" }, to, project, where, text, card, question, message, files, via });
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      all.push(entry);
      return entry;
    },
    to: ({ id, project }) => all.filter((e) => e.to === id && e.project === project),
  };
}
