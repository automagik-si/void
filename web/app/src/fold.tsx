/**
 * The chat gets small when the person presses anywhere else: the line to write in stays, and one line of what is going on.
 * Nothing in it goes away; it is only out of sight (app.css, `.small`).
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Live } from "./live";
import { useSaid } from "./matter";
import { isWorld, small as phone } from "./small";
import { startOf } from "./start-of";

const KEY = "void.chat.small";
/** On a small screen it begins small: the card in front has the room. */
const saved = () => { if (phone.matches) return true; try { return localStorage.getItem(KEY) === "yes"; } catch { return false; } };
let small = saved(), opened = 0;
const watchers = new Set<() => void>();
function make(next: boolean) {
  if (!next) opened++;
  if (small === next) return;
  small = next;
  try { localStorage.setItem(KEY, small ? "yes" : "no"); } catch { /* private window */ }
  watchers.forEach((f) => f());
}
export const unfold = () => make(false);
export const fold = () => make(true);

/** `box` is the whole chat. `inside` goes on what React draws for it: menus of it that stand elsewhere count too. */
export function useFold(box: HTMLElement | null) {
  const isSmall = useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => small);
  const pressed = useRef(false);

  useEffect(() => {
    if (!box) return;
    let away = !document.hasFocus(); // the window was left, or never looked at yet: the field gets the keyboard back with it, and nobody asked for the chat
    // Over a terminal the field writes to whom the tab is for while the terminal stays out of sight: only the line brings that back.
    const terminal = () => Boolean(box.dataset.terminal);
    const field = (e: Event) => (e.target as Element).id === "cs-input" && !terminal();
    /** Words on the canvas are in nobody's way: only a small screen puts them away by itself, and the line brings them back. */
    const stays = () => box.hasAttribute("data-open-words") && !phone.matches && !terminal();
    /** Unless the same press opens it: one on a card or a ship brings the chat there, and that must not flicker. */
    const smallAfter = (ms: number) => { const before = opened; setTimeout(() => { if (!pressed.current && opened === before) make(true); }, ms); };
    const onDown = (e: PointerEvent) => {
      if (box.contains(e.target as Node) || (e.target as Element).closest?.(".qn") || stays()) return; // an answer to its question leaves the chat as it is
      pressed.current = false;
      if (!(e.target as Element).closest?.(".va, .fl-ship, .fl-berth")) return smallAfter(0);
      const before = opened;
      addEventListener("pointerup", () => { if (opened === before) smallAfter(60); }, { once: true });
    };
    const onBlur = () => {
      away = true;
      const before = opened;
      setTimeout(() => { const at = document.activeElement; if (at?.matches("iframe") && !stays() && !at.closest(".ow") && !box.contains(at) && opened === before) make(true); }, 180); // a press in a frame is not told to the page, one on its card comes after
    };
    const onFocus = () => setTimeout(() => { away = false; });
    const onEnter = (e: Event) => { if (field(e) && !away && !box.hasAttribute("data-quiet") && !stays()) make(false); };
    const onInput = (e: Event) => { if (field(e) && e.isTrusted && !stays()) make(false); };
    const onPress = (e: Event) => { const at = e.target as Element; if (at.closest("[data-matter]")) return; if (terminal() || stays() ? at.closest(".cs-line") : !at.closest(".cs-asks, .un-close, .cs-fold")) make(false); };
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || at?.closest(".xterm, [role=dialog], [popover]")) return;
      if (!at || at === document.body || box.contains(at) || at.closest(".pf-viewport, .ow, .topbar")) make(true);
    };
    addEventListener("pointerdown", onDown, true);
    addEventListener("blur", onBlur);
    addEventListener("focus", onFocus);
    addEventListener("keydown", onKey);
    box.addEventListener("focusin", onEnter);
    box.addEventListener("input", onInput);
    box.addEventListener("click", onPress);
    return () => {
      removeEventListener("pointerdown", onDown, true);
      removeEventListener("blur", onBlur);
      removeEventListener("focus", onFocus);
      removeEventListener("keydown", onKey);
      box.removeEventListener("focusin", onEnter);
      box.removeEventListener("input", onInput);
      box.removeEventListener("click", onPress);
    };
  }, [box]);

  const first = useRef(true);
  useLayoutEffect(() => {
    if (!box) return;
    const from = box.offsetHeight;
    box.classList.toggle("small", isSmall);
    dispatchEvent(new CustomEvent("void-chat-fold", { detail: { small: isSmall, first: first.current } }));
    if (first.current) { first.current = false; return; }
    const to = box.offsetHeight;
    if (from === to || isWorld() || matchMedia("(prefers-reduced-motion: reduce)").matches) return; // the world view of a phone has its own way (world.tsx)
    // A terminal tells its program each size it gets, so it has its own from the start and only comes into sight.
    const steps = document.body.classList.contains("chat-terminal")
      ? [{ clipPath: `inset(${to - from}px 0 0 round 26px)` }, { clipPath: "inset(0 round 26px)" }]
      : [{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }];
    box.animate(steps, { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [box, isSmall]);

  return { small: isSmall, inside: { onPointerDownCapture: () => { pressed.current = true; } } };
}

/** On a small screen the open chat is a place over the whole page: this leads back to the cards. */
export const WayBack = ({ onBack }: { onBack: () => void }) => (
  <button type="button" className="cs-fold" aria-label="Back to the cards" onClick={onBack}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
);

/** The one line of the small chat: what it is doing, or how the last words begin. */
export function OneLine({ place, doing, text, more, onOpen }: { place: HTMLElement; doing: string; text: string; more: boolean; onOpen?: () => void }) {
  const line = doing || startOf(text) || "Open the chat", said = useSaid();
  // In the world view of a phone Claude's ship stands beside it, and it says what matters now while there is nothing new to read, and also while Claude works if something waits for the person. A press leads there.
  if (said && !more && (!doing || said.first)) return createPortal(
    <button type="button" className="cs-line" data-matter data-needs={said.needs || undefined} disabled={!said.to} onClick={said.go}>
      <span aria-live="polite"><b>{said.says}</b> <Live text={said.why} /></span>{said.to && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>}
    </button>, place);
  return createPortal(
    <button type="button" className="cs-line" data-more={more || undefined} data-doing={Boolean(doing) || undefined} aria-expanded={false} title="Show the words" onClick={onOpen}>
      <span aria-live="polite">{line}</span>{more && <i role="img" aria-label="There is more to read" />}
    </button>, place);
}
