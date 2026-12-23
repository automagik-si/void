/**
 * On a phone the phone's own way back closes what was opened last, and leaves Void only when nothing is open. The history of the
 * page has one step for each open thing. Dialogs and popovers of the browser close by the way back themselves, before that.
 */
import { useEffect, useRef } from "react";
import { small } from "./small";

type Open = { close: () => void };
const open: Open[] = [];
const depth = () => Number(history.state?.voidDepth) || 0;
let ours = 0, later = 0; // `ours`: a step back that the page itself takes is on its way

/** Brings the history to as many steps as there are open things, once all that changes together has changed. */
function settle() {
  clearTimeout(later);
  later = window.setTimeout(() => {
    if (ours) return;
    for (let n = depth(); n < open.length; n++) history.pushState({ ...history.state, voidDepth: n + 1 }, "");
    if (depth() <= open.length) return;
    ours = window.setTimeout(stepped, 1000); // in case the browser does not say that it went
    history.go(open.length - depth());
  });
}
function stepped() { clearTimeout(ours); ours = 0; settle(); }

/** Something is open now, until the answer is called. */
function opens(close: () => void) {
  const one = { close };
  open.push(one);
  settle();
  return () => { open.splice(open.indexOf(one), 1); settle(); };
}

export function useWayBack(inside: boolean, out: () => void) {
  const now = useRef(out); now.current = out;
  useEffect(() => (inside && small.matches ? opens(() => now.current()) : undefined), [inside]);
}

/** What the scripts of the page open themselves (web/matrix): whether it is, and the button that closes it. */
const PLACES: [string, string][] = [["#term-sheet:not([hidden])", "#btn-term-close"], ["#pair-modal:not([hidden])", "#btn-pair-close"], [".pf-reader:not([hidden])", ".pf-reader > .pf-close"], ["body[data-workbench]", "#btn-workbench"]];
if (typeof document !== "undefined") {
  addEventListener("popstate", () => {
    if (ours) return stepped();
    for (const one of open.slice(depth()).reverse()) one.close();
    settle(); // also for a step forward to what is not open any more
  });
  const there = new Map<string, () => void>();
  const look = () => {
    for (const [is, button] of PLACES) {
      const now = small.matches && Boolean(document.querySelector(is));
      if (now && !there.has(is)) there.set(is, opens(() => document.querySelector<HTMLElement>(button)?.click()));
      else if (!now && there.has(is)) { there.get(is)!(); there.delete(is); }
    }
  };
  const seen = new MutationObserver(look);
  seen.observe(document.body, { attributeFilter: ["data-workbench"] });
  for (const e of document.querySelectorAll("#term-sheet, #pair-modal, .pf-reader")) seen.observe(e, { attributeFilter: ["hidden"] });
  look();
  settle(); // a page that was loaded again begins with nothing open
}
