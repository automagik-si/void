/**
 * A copilot reply is markdown that may carry json-render patch lines (RFC 6902, one per line).
 *   /root, /elements/…, /state/…   draw on the canvas; setting /root starts a new artifact
 *   /layout/…                      resize the chat and the canvas
 * Everything on screen is computed from the messages, so a reload shows the same thing.
 */
import { applySpecPatch, parseSpecStreamLine, type Spec, type SpecStreamLine } from "@json-render/core";

export type Layout = { chatWidth: number; textSize: number; canvasShare: number };
export type Screen = { spec: Spec | null; artifact: number; layout: Layout };

export const LAYOUT_LIMITS: Record<keyof Layout, { min: number; max: number; start: number; about: string }> = {
  chatWidth: { min: 420, max: 2400, start: 860, about: "chat column width in px" },
  textSize: { min: 13, max: 28, start: 17, about: "chat text size in px" },
  canvasShare: { min: 20, max: 80, start: 55, about: "percent of the screen the canvas takes while it shows something" },
};
export const START: Screen = {
  spec: null,
  artifact: 0,
  layout: Object.fromEntries(Object.entries(LAYOUT_LIMITS).map(([k, l]) => [k, l.start])) as Layout,
};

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

const DRAWABLE = /^\/(root$|elements(\/|$)|state(\/|$))/;
const UNSAFE = /\/(__proto__|constructor|prototype)(\/|$)/;

export function applyPatches(screen: Screen, patches: SpecStreamLine[]): Screen {
  if (!patches.length) return screen;
  const next = structuredClone(screen);
  for (const patch of patches) {
    const paths = [patch.path, patch.from ?? ""];
    if (paths.some((p) => typeof p !== "string" || UNSAFE.test(p))) continue;
    const setting = /^\/layout\/(\w+)$/.exec(patch.path)?.[1] as keyof Layout | undefined;
    if (setting) {
      const limit = Object.hasOwn(LAYOUT_LIMITS, setting) ? LAYOUT_LIMITS[setting] : null;
      const value = patch.op === "remove" ? limit?.start : Number(patch.value);
      if (limit && Number.isFinite(value)) next.layout[setting] = Math.min(limit.max, Math.max(limit.min, value!));
    } else if (patch.path === "/root") {
      next.spec = patch.op === "remove" ? null : { root: String(patch.value), elements: {}, state: {} };
      next.artifact += 1;
    } else if (next.spec && DRAWABLE.test(patch.path)) {
      try { applySpecPatch(next.spec, patch); } catch { /* one bad patch must not lose the rest */ }
    }
  }
  return next;
}
