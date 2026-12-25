/** A phone: the same words as in web/matrix/small.css and purposes.js. */
import { useSyncExternalStore } from "react";
import { QUEUE } from "./queue";

export const small = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)");

/** How wide the cards of the queue are there, with a little air at both sides. 0 on a larger screen. */
const wide = () => (small.matches ? Math.min(QUEUE.w, innerWidth - 24) : 0);
export const useSmall = () => useSyncExternalStore((f) => { addEventListener("resize", f); return () => removeEventListener("resize", f); }, wide);

/** The world view, for who asked for it (web/matrix/phone-app.js says so on the root). */
export const isWorld = () => document.documentElement.dataset.phone === "world";
export const useWorld = () => useSyncExternalStore((f) => { const seen = new MutationObserver(f); seen.observe(document.documentElement, { attributeFilter: ["data-phone"] }); return () => seen.disconnect(); }, isWorld);

/** What is made to be large, such as a map or a wall of charts, keeps its size: it is there for two fingers. `fits`: its face can also be read in one column. */
export const wideOf = (own: number, wide: number, fits = false) => (own > 620 && !fits ? own : wide);

/** How far a press may move and still be one. A finger is never still. */
export const slopOf = (e: Event) => ((e as PointerEvent).pointerType === "touch" ? 14 : 4);
