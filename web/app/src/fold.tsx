/**
 * The chat gets small when the person presses anywhere else: the line to write in stays, and one line of what is going on.
 * Nothing in it goes away; it is only out of sight (app.css, `.small`).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { startOf } from "./start-of";

type Fold = { small: boolean; seen: string };
const KEY = "void.chat.small";
const saved = (): Fold => { try { return { small: false, seen: "", ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { small: false, seen: "" }; } };

/** `box` is the whole chat, `last` its newest answer. `inside` goes on what React draws for it: menus of it that stand elsewhere count too. */
export function useFold(box: HTMLElement | null, last: string) {
  const [fold, setFold] = useState(saved);
  const now = useRef(last); now.current = last;
  const pressed = useRef(false);

  useEffect(() => {
    if (!box) return;
    let away = false; // the window was left: the field gets the keyboard back with it, and nobody asked for the chat
    const make = (small: boolean) => setFold((f) => (f.small === small ? f : { small, seen: now.current }));
    // Over a terminal the field writes to the copilot while the terminal stays out of sight: only the line brings that back.
    const terminal = () => Boolean(box.querySelector(".cs-term"));
    const field = (e: Event) => (e.target as Element).id === "cs-input" && !terminal();
    const onDown = (e: PointerEvent) => {
      if (box.contains(e.target as Node)) return;
      pressed.current = false;
      setTimeout(() => { if (!pressed.current) make(true); });
    };
    const onBlur = () => {
      away = true;
      setTimeout(() => { const at = document.activeElement; if (at?.matches("iframe") && !box.contains(at)) make(true); }); // a press in a frame is not told to the page
    };
    const onFocus = () => setTimeout(() => { away = false; });
    const onEnter = (e: Event) => { if (field(e) && !away && !box.hasAttribute("data-quiet")) make(false); };
    const onInput = (e: Event) => { if (field(e)) make(false); };
    const onPress = (e: Event) => { const at = e.target as Element; if (terminal() ? at.closest(".cs-line") : !at.closest(".cs-asks")) make(false); };
    const onUnfold = () => make(false);
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || at?.closest(".xterm, [role=dialog], [popover]")) return;
      if (!at || at === document.body || box.contains(at)) make(true);
    };
    addEventListener("pointerdown", onDown, true);
    addEventListener("blur", onBlur);
    addEventListener("focus", onFocus);
    addEventListener("keydown", onKey);
    addEventListener("void-chat-unfold", onUnfold);
    box.addEventListener("focusin", onEnter);
    box.addEventListener("input", onInput);
    box.addEventListener("click", onPress);
    return () => {
      removeEventListener("pointerdown", onDown, true);
      removeEventListener("blur", onBlur);
      removeEventListener("focus", onFocus);
      removeEventListener("keydown", onKey);
      removeEventListener("void-chat-unfold", onUnfold);
      box.removeEventListener("focusin", onEnter);
      box.removeEventListener("input", onInput);
      box.removeEventListener("click", onPress);
    };
  }, [box]);

  const first = useRef(true);
  useLayoutEffect(() => {
    if (!box) return;
    const from = box.offsetHeight;
    box.classList.toggle("small", fold.small);
    try { localStorage.setItem(KEY, JSON.stringify(fold)); } catch { /* private window */ }
    dispatchEvent(new CustomEvent("void-chat-fold", { detail: { small: fold.small, first: first.current } }));
    if (first.current) { first.current = false; return; }
    const to = box.offsetHeight;
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // A terminal tells its program each size it gets, so it has its own from the start and only comes into sight.
    const steps = document.body.classList.contains("chat-terminal")
      ? [{ clipPath: `inset(${to - from}px 0 0 round 26px)` }, { clipPath: "inset(0 round 26px)" }]
      : [{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }];
    box.animate(steps, { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [box, fold]);

  return { more: fold.small && Boolean(last) && fold.seen !== last, inside: { onPointerDownCapture: () => { pressed.current = true; } } };
}

/** The one line of the small chat: what it is doing, or how the last words begin. */
export function OneLine({ place, doing, text, more }: { place: HTMLElement; doing: string; text: string; more: boolean }) {
  const line = doing || startOf(text) || "Open the chat";
  return createPortal(
    <button type="button" className="cs-line" data-more={more || undefined} aria-expanded={false} title="Open the chat">
      <span aria-live="polite">{line}</span>{more && <i role="img" aria-label="There is more to read" />}
    </button>, place);
}
