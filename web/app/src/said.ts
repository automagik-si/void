/**
 * What Claude writes is what stands on the canvas. This reads it: Markdown, `::` lines and the fenced blocks `chart` and
 * `draw`. The page and the bridge (bridge/answers.mjs) use the same reading, so both mean the same block by the same key.
 */
import type { SpecStreamLine } from "@json-render/core";
import { readReply } from "./protocol";

export type Part =
  | { t: "words"; text: string }
  | { t: "chart"; text: string; open?: boolean }
  | { t: "draw"; text: string; key: string; open?: boolean }
  | { t: "shot"; label: string; file: string; key: string };
export type Piece = { beside: string; parts: Part[] };
/** `text`: what the card holds, to be kept as it was written. */
export type SaidCard = Piece & { name: string; text: string; open: boolean };
export type Said = Piece & { cards: SaidCard[]; removed: string[] };

/** The name of a block, by what is written in it (cyrb53). It only finds a block again: it protects nothing. */
export function keyOf(kind: string, text: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of `${kind}\n${text}`) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const ORDER = /^::\s*(beside|card|end|remove)\b[ \t]*(.*)$/;
/** A picture that is a file of this computer: the bridge copies it, the page never sees the path of anything else. */
const SHOT = /!\[([^\]]*)\]\(\s*<?(\/[^)>\n]+?)>?(?:\s+"[^"]*")?\s*\)/g;
/** A line that may still become an order, a fence, a picture or a button stays out of sight until it is whole. */
const HALF = /^(:{1,2}[^\n]*|\s{0,3}[`~]{1,3}[^\n]*)$/;
const HALF_LINK = /!?\[[^\]\n]*(\](\([^)\n]*)?)?$/;

/** `[Book it](say:)` as a link the page knows. The words may hold spaces and brackets, which Markdown does not allow there. */
const buttons = (text: string) => text.replace(/(?<!!)\[([^\]\n]+)\]\(\s*<?say:((?:[^()\n]|\([^()\n]*\))*?)>?\s*\)/g, (_, label: string, words: string) => `[${label}](#say-${encodeURIComponent((words.trim() || label.replace(/[*_`]/g, "")).trim()).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`);
export const saysOf = (href?: string) => { if (!href?.startsWith("#say-")) return null; try { return decodeURIComponent(href.slice(5)); } catch { return null; } };

function wordsIn(lines: string[]): Part[] {
  const out: Part[] = [];
  const add = (text: string) => { if (text.trim()) out.push({ t: "words", text: buttons(text.replace(/^\n+|\s+$/g, "")) }); };
  // Code is left as it is, so that one can show how all this is written.
  let held: string[] = [], fence = "";
  for (const line of lines) {
    const mark = FENCE.exec(line)?.[1] ?? "";
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? "" : mark;
    const shots = fence || !line.includes("![") ? [] : [...line.replace(/`[^`]*`/g, (c) => " ".repeat(c.length)).matchAll(SHOT)];
    let at = 0;
    for (const m of shots) {
      held.push(line.slice(at, m.index));
      add(held.join("\n")); held = [];
      const file = m[2]!.trim();
      out.push({ t: "shot", label: m[1]!.trim(), file, key: keyOf("shot", file) });
      at = m.index + m[0].length;
    }
    held.push(line.slice(at));
  }
  add(held.join("\n"));
  return out;
}

export function read(text: string, streaming = false): Said {
  const lines = readReply(text, streaming).prose.split("\n");
  if (streaming) {
    const last = lines.at(-1)!;
    if (HALF.test(last)) lines.pop(); else lines[lines.length - 1] = last.replace(HALF_LINK, "");
  }
  const said: Said = { beside: "", parts: [], cards: [], removed: [] };
  let into: Piece = said, card: SaidCard | null = null, held: string[] = [], block: { t: "chart" | "draw"; mark: string; lines: string[] } | null = null, fence = "";
  const flush = () => { into.parts.push(...wordsIn(held)); held = []; };
  for (const line of lines) {
    const [, mark = "", lang = ""] = FENCE.exec(line) ?? [];
    if (block) {
      card?.text && (card.text += `${line}\n`);
      if (mark && !lang && mark[0] === block.mark[0] && mark.length >= block.mark.length) { into.parts.push(made(block, false)); block = null; } else block.lines.push(line);
      continue;
    }
    if (!fence && (lang === "chart" || lang === "draw")) { flush(); block = { t: lang, mark, lines: [] }; if (card) card.text += `${line}\n`; continue; }
    if (mark && (!fence || (!lang && mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? "" : mark;
    const order = fence ? null : ORDER.exec(line.trim());
    if (!order) { held.push(line); if (card) card.text += `${line}\n`; continue; }
    flush();
    const [, what, name = ""] = order, called = name.trim().replace(/^["'`]|["'`]$/g, "").slice(0, 60);
    if (what === "beside") into.beside = called;
    else if (what === "remove") { if (called) said.removed.push(called); }
    else {
      if (card) card.open = false;
      card = what === "card" && called ? { name: called, beside: "", parts: [], text: "\n", open: true } : null;
      if (card) said.cards.push(card);
      into = card ?? said;
    }
  }
  if (block) into.parts.push(made(block, streaming));
  flush();
  if (!streaming && card) card.open = false;
  for (const c of said.cards) c.text = c.text.trim();
  return said;
}
function made({ t, lines }: { t: "chart" | "draw"; lines: string[] }, open: boolean): Part {
  const text = lines.join("\n").trim(), more = open ? { open } : {};
  return t === "chart" ? { t, text, ...more } : { t, text, key: keyOf("draw", text), ...more };
}

/** Each time Claude spoke between two things it did. Short notes on the way give their place to what comes after them. */
export function blocksOf(text: string, breaks: number[] = []) {
  const at = [0, ...breaks, text.length], all = at.slice(1).map((end, i) => text.slice(at[i], end)).filter((t) => t.trim());
  const note = (t: string, i: number) => i < all.length - 1 && t.trim().length < 220 && !/\n|::|\]\(|```/.test(t.trim());
  return { main: all.filter((t, i) => !note(t, i)), notes: all.filter(note) };
}

/** The same answer for the ear: no blocks, no pictures, no signs. */
export function spoken(text: string) {
  return read(text).parts.flatMap((p) => (p.t === "words" ? [p.text] : [])).join("\n")
    .replace(/^ {0,3}(```|~~~)[^]*?^ {0,3}\1.*$/gm, "").replace(/^\s*\|.*$/gm, "").replace(/\[[^\]]*\]\(#say-[^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "").replace(/[*`~]+/g, "").replace(/\s+/g, " ").trim();
}

/** The name of a card as its id: what Claude calls it by again. */
export const idOf = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || `card-${keyOf("card", name)}`;
export type Stand = { x?: number; y?: number; w?: number; beside?: string };
export const cardLines = (name: string, text: string, place?: Stand, id = idOf(name)): SpecStreamLine[] => [{ op: "add", path: "/root", value: id }, { op: "add", path: "/title", value: name }, ...(place ? [{ op: "add" as const, path: "/place", value: place }] : []), { op: "add", path: `/elements/${id}`, value: { type: "Answer", props: { text }, children: [] } }];
/** All that a reply does to the canvas: patch lines, and the cards it says with `::card` and `::remove`. */
export function drawsOf(text: string, streaming = false): SpecStreamLine[] {
  const { patches } = readReply(text, streaming);
  if (!text.includes("::")) return patches;
  const { cards, removed } = read(text, streaming);
  return [...patches, ...removed.flatMap((name) => [...new Set([name, idOf(name)])].map((id): SpecStreamLine => ({ op: "remove", path: `/cards/${id}` }))), ...cards.filter((c) => c.parts.length).flatMap((c) => cardLines(c.name, c.text, c.beside ? { beside: c.beside } : undefined))];
}

// ---- A chart: rows, and nothing about how it looks ----
export type Chart = { names: string[]; rows: { name: string; at: { n: number; said: string }[] }[] };
const NUMBER = /^([^\d.\-−]{0,4})([-−]?(?:\d[\d ']*)?(?:\.\d+)?)\s*([^\d]{0,12})$/;
function numberOf(cell = "") {
  const m = NUMBER.exec(cell.trim()), n = m && /\d/.test(m[2]!) ? Number(m[2]!.replace(/[ ']/g, "").replace("−", "-")) : NaN;
  return Number.isFinite(n) ? { n, said: cell.trim() } : null;
}
/** Rows without a comma: the numbers are at the end of each. */
function spaced(lines: string[]): string[][] {
  if (!lines.length) return [];
  const words = lines.map((l) => l.replace(/:\s/, " ").split(/\s+/)), head = words[0]!.slice(1).some(numberOf) ? null : words[0]!;
  const rows = head ? words.slice(1) : words, ends = (n: number) => rows.length > 0 && rows.every((r) => r.length > n && r.slice(-n).every(numberOf));
  const wide = head && head.length > 2 && ends(head.length - 1) ? head.length - 1 : 1;
  if (!ends(wide)) return lines.map((l) => [l]);
  return [...(head && head.length > 1 ? [wide > 1 ? head : [head[0]!, head.slice(1).join(" ")]] : []), ...rows.map((r) => [r.slice(0, -wide).join(" "), ...r.slice(-wide)])];
}
/** Null: these rows are no chart, so they are shown as they were written. */
export function chartOf(text: string): Chart | null {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !/^[\s|:-]+$/.test(l));
  const all = lines.some((l) => /[,;\t|]/.test(l)) ? lines.map((l) => l.split(/\s*[,;\t|]\s*/).filter((c, i, a) => c || (i > 0 && i < a.length - 1))) : spaced(lines);
  const first = all[0];
  if (!first) return null;
  const headed = first.length > 1 && !first.slice(1).some(numberOf), wide = headed ? first.length : Math.min(...all.map((r) => r.length));
  const rows = (headed ? all.slice(1) : all).map((r) => {
    const cells = [...r];
    while (cells.length > wide) { const i = cells.findIndex((c, i) => i > 0 && /^\D{0,3}\d{1,3}$/.test(c) && /^\d{3}(\D|$)/.test(cells[i + 1] ?? "")); if (i < 0) break; cells.splice(i, 2, cells[i]! + cells[i + 1]!); } // 1,200 is one number
    return { name: cells[0]!, at: cells.slice(1).map(numberOf) };
  });
  if (!rows.length || rows.some((r) => !r.at.length || r.at.length !== rows[0]!.at.length || r.at.some((v) => !v))) return null;
  return { names: headed ? first.slice(1) : [], rows: rows as Chart["rows"] };
}
