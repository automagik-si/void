import { readReply } from "./protocol";

/** How a reply begins, in one line of plain words: what it draws on the canvas and its markdown signs are left out. */
export function startOf(reply: string, writing = false) {
  const lines = readReply(reply, writing).prose.replace(/```[\s\S]*?(```|$)/g, "").split("\n");
  const plain = (l: string) => l.replace(/^\s*(?:[#>]+|[-*+]|\d+[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`~]+|\b_|_\b/g, "").trim();
  return lines.map(plain).find((l) => /[\p{L}\p{N}]/u.test(l))?.slice(0, 200) ?? "";
}
/** The latest words of a reply that is being written: each time it speaks between two things it does, a paragraph begins. */
export const latestOf = (reply: string) => reply.split(/\n{2,}/).map((p) => startOf(p, true)).findLast(Boolean) ?? "";
