/** Enter in a form's message field: copilot.js says whether this one sends (`VoidEnterSends`), and Shift+Enter or a phone's Enter adds a line. */
import type { KeyboardEvent } from "react";
declare global { interface Window { VoidEnterSends?: (e: globalThis.KeyboardEvent) => boolean } }

export function onEnter(e: KeyboardEvent<HTMLFormElement>) {
  if (!(e.target instanceof HTMLTextAreaElement) || !window.VoidEnterSends?.(e.nativeEvent)) return;
  e.preventDefault();
  if (!e.repeat) e.currentTarget.requestSubmit();
}
