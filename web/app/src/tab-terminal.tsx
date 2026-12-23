/**
 * A tab of the chat in its terminal view, where Claude's own terminal stands (copilot.js). A terminal of this computer is
 * that terminal. A subagent has none: it works inside Claude's, so here one can watch what it does, and not type.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLog } from "./agent-log";
import type { Agent } from "./crew";
import { printed, printer, type Screen } from "./printed";
import { isTerminal } from "./things";

type Mounted = { focus(): void; toEnd(): void; close(): void };
export type Terminals = {
  openTab(id: string): void;
  mountTerminal(el: HTMLElement, id: string): Mounted;
  mountScreen(el: HTMLElement, label: string): Mounted & { term: Screen & { cols: number; onResize(told: (size: { cols: number }) => void): void } };
};

export function TabTerminal({ place, name, title, agent, onBack }: { place: HTMLElement; name: string; title: string; agent?: Agent; onBack: () => void }) {
  const mount = useRef<HTMLDivElement>(null), watched = !isTerminal(name);
  const [screen, setScreen] = useState<{ print: ReturnType<typeof printer>; cols: number } | null>(null);
  const log = useLog(watched ? name : "", agent?.news ?? "", true);
  useEffect(() => {
    const at = window.VoidWorkbench;
    if (!at) return;
    let shown: Mounted;
    if (watched) {
      const { term } = shown = at.mountScreen(mount.current!, `What ${title} does`);
      const print = printer(term);
      setScreen({ print, cols: term.cols });
      term.onResize(({ cols }) => setScreen({ print, cols }));
    } else shown = at.mountTerminal(mount.current!, name);
    shown.focus();
    // A small chat keeps it out of sight. The press that opens the chat goes on there.
    const onFold = (e: Event) => { if (!(e as CustomEvent).detail.small) { shown.toEnd(); shown.focus(); } };
    addEventListener("void-chat-fold", onFold);
    return () => { removeEventListener("void-chat-fold", onFold); setScreen(null); shown.close(); };
  }, [name]);
  useEffect(() => { if (screen && (log.entries.length || log.waiting.length || log.note)) void screen.print(printed(log, agent, screen.cols)); }, [screen, log, agent]);
  return createPortal(
    <div className="cs-term" data-watched={watched || undefined}>
      <button type="button" className="cs-term-back" title="Back to the canvas" onClick={onBack}>Back</button>
      <div ref={mount} className="cs-term-mount" />
      {watched && <p className="cs-term-note">You can only watch here. To write to it, press Back.</p>}
    </div>, place);
}
