import { read } from "./said";

/** How a reply begins, in one line of plain words: what stands in it as a block, and its markdown signs, are left out. */
export function startOf(reply: string, writing = false) {
  const { parts, cards } = read(reply, writing);
  const lines = parts.flatMap((p) => (p.t === "words" ? [p.text] : [])).join("\n").replace(/```[\s\S]*?(```|$)/g, "").split("\n");
  const plain = (l: string) => l.replace(/^\s*(?:[#>]+|[-*+]|\d+[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`~]+|\b_|_\b/g, "").trim();
  return lines.map(plain).find((l) => /[\p{L}\p{N}]/u.test(l))?.slice(0, 200) || cards[0]?.name || (parts.some((p) => p.t !== "words") ? "A drawing" : "");
}
/** The latest words of a reply that is being written: each time it speaks between two things it does, a paragraph begins. */
export const latestOf = (reply: string) => reply.split(/\n{2,}/).map((p) => startOf(p, true)).findLast(Boolean) ?? "";
