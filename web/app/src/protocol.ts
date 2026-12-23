/**
 * A copilot reply is markdown that may carry json-render patch lines (RFC 6902, one per line).
 *   /root                          starts a card on the canvas, or draws the card of that name again, in its place
 *   /elements/…, /state/…          fill the current card
 *   /title, /place                 name it, or choose where it goes: {x, y, w} in canvas coordinates, or {beside} another card
 *   /card                          go on with a card drawn earlier
 *   /cards/<name>                  remove one card
 *   /look                          fly there: a card's name, or {x, y}
 *   /layout/…                      resize the chat and the canvas
 *
 * The canvas is permanent and belongs to Void: bridge/canvas.mjs applies a finished reply with this same file.
 * The page applies a reply that is still being written, so both must give the same result for the same input.
 */
import { applySpecPatch, parseSpecStreamLine, type Spec, type SpecStreamLine } from "@json-render/core";

export type Layout = { chatWidth: number; textSize: number; chatHeight: number };
/** x, y is the top left corner. `h` is what a page measured; until then a guess. */
export type Card = { id: string; title: string; spec: Spec; version: number; x: number; y: number; w: number; h: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Look = { card?: string; x?: number; y?: number };
export type Screen = { cards: Card[]; current: string | null; layout: Layout; look: Look | null };

export const LAYOUT_LIMITS: Record<keyof Layout, { min: number; max: number; start: number; about: string }> = {
  chatWidth: { min: 420, max: 2400, start: 620, about: "chat width in px" },
  textSize: { min: 13, max: 28, start: 15, about: "chat text size in px" },
  chatHeight: { min: 12, max: 80, start: 24, about: "percent of the screen's height the words may take" },
};
export const START: Screen = {
  cards: [],
  current: null,
  look: null,
  layout: Object.fromEntries(Object.entries(LAYOUT_LIMITS).map(([k, l]) => [k, l.start])) as Layout,
};
/** Flies where a look says. A reply's look and Void's for the same thing are one flight; said again, it flies again. */
export function looker(now: () => number = () => performance.now()) {
  let flown = { to: "", from: "", at: 0 };
  return (to: string, from: "reply" | "void", fly: () => unknown) => {
    if (flown.to === to && flown.from !== from && now() - flown.at < 15_000) flown = { to: "", from: "", at: 0 };
    else if (fly()) flown = { to, from, at: now() };
  };
}

export const CARD_WIDTH = { min: 260, max: 1800, start: 560 };
export const FAR_AWAY = 100_000;
const GUESS_H = 420;
const GAP = 40;
const STEP = 40; // cards start on a line of the grid

/**
 * The free spot nearest to the middle of what the person sees (`view`), inside it when there is room, or nearest to the
 * middle of the canvas. Sideways counts less than up and down: screens are wide.
 */
export function freeSpot(taken: Box[], w: number, h = GUESS_H, view: Box | null = null): { x: number; y: number } {
  const mid = view ? { x: view.x + view.w / 2, y: view.y + view.h / 2 } : { x: 0, y: 0 };
  const outside = (x: number, y: number) => Boolean(view) && !(x >= view!.x && y >= view!.y && x + w <= view!.x + view!.w && y + h <= view!.y + view!.h);
  const free = (x: number, y: number) =>
    taken.every((b) => x + w + GAP <= b.x || b.x + b.w + GAP <= x || y + h + GAP <= b.y || b.y + b.h + GAP <= y);
  const snap = (n: number) => Math.round(n / STEP) * STEP;
  const home = { x: snap(mid.x - w / 2), y: snap(mid.y - h / 2) };
  if (free(home.x, home.y)) return home;
  // The nearest free spot touches the edge of something: only those have to be tried.
  const xs = new Set([home.x]), ys = new Set([home.y]);
  for (const b of taken) {
    xs.add(Math.ceil((b.x + b.w + GAP) / STEP) * STEP).add(Math.floor((b.x - w - GAP) / STEP) * STEP).add(snap(b.x));
    ys.add(Math.ceil((b.y + b.h + GAP) / STEP) * STEP).add(Math.floor((b.y - h - GAP) / STEP) * STEP).add(snap(b.y));
  }
  let best = { x: home.x, y: home.y, cost: Infinity };
  for (const y of ys) for (const x of xs) {
    const cost = Math.hypot(x + w / 2 - mid.x, (y + h / 2 - mid.y) * 1.6) + (outside(x, y) ? 2 * FAR_AWAY : 0);
    if (cost < best.cost && free(x, y)) best = { x, y, cost };
  }
  return { x: best.x, y: best.y };
}

/** What a card is called when its copilot did not say: its first heading, or its name. */
export function titleOf(id: string, spec: Spec): string {
  const seen = new Set<string>();
  const walk = (key: string): string => {
    const el = spec.elements[key];
    if (!el || seen.has(key)) return "";
    seen.add(key);
    const props = (el.props ?? {}) as Record<string, unknown>;
    const own = el.type === "Heading" ? props.text : props.title;
    if (typeof own === "string" && own.trim()) return own.trim();
    for (const child of el.children ?? []) { const t = walk(child); if (t) return t; }
    return "";
  };
  return (walk(spec.root) || id.replace(/[-_]+/g, " ")).slice(0, 80);
}

/**
 * Separate the words from the patches. Quoted code is left alone, so a copilot can show a patch without running it.
 * While streaming, a last line that may become a patch or a ```spec fence stays hidden until it is complete.
 */
export function readReply(text: string, streaming = false): { prose: string; patches: SpecStreamLine[] } {
  const prose: string[] = [];
  const patches: SpecStreamLine[] = [];
  let fence: string | null = null; // the language of the open code block
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const mark = /^\s*```(.*)$/.exec(line);
    if (streaming && i === lines.length - 1 && (fence === null || fence === "spec") && /^\s*(\{|`{1,3}(s|sp|spe|spec)?$)/.test(line)) return;
    if (mark) {
      const opened: string | null = fence;
      fence = opened === null ? mark[1]!.trim() : null;
      if ((opened ?? fence) !== "spec") prose.push(line);
      return;
    }
    const patch = fence === null || fence === "spec" ? parseSpecStreamLine(line) : null;
    if (patch) patches.push(patch);
    else if (fence !== "spec") prose.push(line);
  });
  return { prose: prose.join("\n").trim(), patches };
}

const DRAWABLE = /^\/(elements(\/|$)|state(\/|$))/;
const UNSAFE = /\/(__proto__|constructor|prototype)(\/|$)/;
const NAME = /^[\w .:-]{1,64}$/;
const place = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(FAR_AWAY, Math.max(-FAR_AWAY, Math.round(v))) : null);

/** Where new cards go: `view` is what the person sees, `places` what their page already chose for a card of that name. */
export type Start = { view?: Box | null; places?: Record<string, { x: number; y: number }> };

/** `avoid` holds what else stands on the canvas, so that a new card does not cover it. */
export function applyPatches(screen: Screen, patches: SpecStreamLine[], avoid: Box[] = [], { view = null, places = {} }: Start = {}): Screen {
  if (!patches.length) return screen;
  const next = structuredClone(screen);
  const spot = (id: string, taken: Box[], w: number) => {
    const at = Object.hasOwn(places, id) ? places[id]! : null;
    const free = at && taken.every((b) => at.x + w <= b.x || b.x + b.w <= at.x || at.y + GUESS_H <= b.y || b.y + b.h <= at.y);
    return free ? { x: at.x, y: at.y } : freeSpot(taken, w, GUESS_H, view);
  };
  const fresh = new Set<string>(); // cards that start here: only these may still look for a spot
  for (const patch of patches) {
    const paths = [patch.path, patch.from ?? ""];
    if (paths.some((p) => typeof p !== "string" || UNSAFE.test(p))) continue;
    const setting = /^\/layout\/(\w+)$/.exec(patch.path)?.[1] as keyof Layout | undefined;
    const removed = /^\/cards\/([^/]+)$/.exec(patch.path)?.[1];
    const card = next.cards.find((c) => c.id === next.current);
    if (setting) {
      const limit = Object.hasOwn(LAYOUT_LIMITS, setting) ? LAYOUT_LIMITS[setting] : null;
      const value = patch.op === "remove" ? limit?.start : Number(patch.value);
      if (limit && Number.isFinite(value)) next.layout[setting] = Math.min(limit.max, Math.max(limit.min, value!));
    } else if (removed) {
      if (patch.op !== "remove") continue;
      next.cards = next.cards.filter((c) => c.id !== removed);
      if (next.current === removed) next.current = null;
    } else if (patch.path === "/root") {
      const id = String(patch.value);
      // What is deployed stays: only /cards/<name> takes a card away.
      if (patch.op === "remove" || !NAME.test(id) || UNSAFE.test(`/${id}`)) { next.current = null; continue; }
      const spec: Spec = { root: id, elements: {}, state: {} };
      const old = next.cards.find((c) => c.id === id);
      if (old) Object.assign(old, { spec, version: old.version + 1 });
      else {
        next.cards.push({ id, title: "", spec, version: 1, w: CARD_WIDTH.start, h: GUESS_H, ...spot(id, [...avoid, ...next.cards], CARD_WIDTH.start) });
        fresh.add(id);
      }
      next.current = id;
    } else if (patch.path === "/card") {
      next.current = next.cards.some((c) => c.id === patch.value) ? String(patch.value) : null;
    } else if (patch.path === "/look") {
      const v = patch.value as { x?: unknown; y?: unknown } | string | null;
      const x = typeof v === "object" ? place(v?.x) : null, y = typeof v === "object" ? place(v?.y) : null;
      if (typeof v === "string") next.look = { card: v };
      else if (x !== null && y !== null) next.look = { x, y };
    } else if (!card || patch.op === "remove" && /^\/(title|place)$/.test(patch.path)) {
      continue;
    } else if (patch.path === "/title") {
      card.title = String(patch.value ?? "").trim().slice(0, 80);
    } else if (patch.path === "/place") {
      const v = (patch.value ?? {}) as Record<string, unknown>;
      const w = place(v.w), x = place(v.x), y = place(v.y);
      if (w !== null) card.w = Math.min(CARD_WIDTH.max, Math.max(CARD_WIDTH.min, w));
      const near = typeof v.beside === "string" && fresh.has(card.id) ? v.beside.toLowerCase() : null, by = near !== null && next.cards.find((c) => c !== card && [c.id.toLowerCase(), c.title.toLowerCase()].includes(near));
      if (by) { Object.assign(card, freeSpot([...avoid, ...next.cards.filter((c) => c !== card)], card.w, GUESS_H, { x: by.x + by.w + GAP, y: by.y, w: card.w, h: GUESS_H })); fresh.delete(card.id); }
      if (x !== null && y !== null) { Object.assign(card, { x, y }); fresh.delete(card.id); }
      else if (w !== null && fresh.has(card.id)) Object.assign(card, spot(card.id, [...avoid, ...next.cards.filter((c) => c !== card)], card.w));
    } else if (DRAWABLE.test(patch.path)) {
      try { applySpecPatch(card.spec, patch); } catch { /* one bad patch must not lose the rest */ }
    }
  }
  return next;
}
