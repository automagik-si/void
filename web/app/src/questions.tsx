/**
 * What the copilot's program asks before it may run something, over whatever is open, on every page of the owner. The terminal
 * asks the same at the same time, and whoever answers first counts (bridge/questions.mjs). No script of the page can press here.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pictureOf } from "./card-ship";
import { led } from "./linked";
import { asks, inSight, meaning, plainly, says, stoodStill, STANDS, type Question } from "./question";
import { small } from "./small";

type News = { question: Question | null; more: number };
const NONE: News = { question: null, more: 0 };
const buzzed = new Set<string>();

export function Questions() {
  const [{ question, more }, setNews] = useState(NONE);
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (window.VoidViewer?.()?.role !== "owner") return setNews(NONE); // nobody else is told
    const mine = ++turn.current;
    try {
      const d = await (await fetch(`/api/questions${led.to ? `?at=${led.to}` : ""}`, { cache: "no-store" })).json();
      if (mine === turn.current) setNews(d.ok && d.question ? d : NONE);
    } catch { /* the next news asks again */ }
  }, []);
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => { const t = (e as CustomEvent).detail?.type; if (t === "init" || t === "question") void load(); };
    addEventListener("void-sse-event", onEvent);
    addEventListener("matrix-viewer-ready", load);
    return () => { removeEventListener("void-sse-event", onEvent); removeEventListener("matrix-viewer-ready", load); };
  }, [load]);

  // Seen from another tab. Not what is asked: a title is read over shoulders.
  const waits = question !== null;
  useLayoutEffect(() => {
    if (!waits) return;
    const before = document.title;
    document.title = "● A question waits · Void";
    return () => { document.title = before; };
  }, [waits]);

  // The same question while it is answered: its id is over then, and it must not begin again.
  const same = question && [question.where, question.agent, question.command, question.what].join("\n");
  return question && createPortal(<Notice key={same} q={question} more={more} again={load} />, document.body);
}

function Notice({ q, more, again }: { q: Question; more: number; again: () => Promise<void> }) {
  const box = useRef<HTMLElement>(null), text = useRef<HTMLPreElement>(null), pic = useRef<HTMLCanvasElement>(null), since = useRef(Infinity), back = useRef(0);
  const [open, setOpen] = useState(false), [over, setOver] = useState(false), [flat, setFlat] = useState(true), [held, setHeld] = useState(false), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState(""), [away, setAway] = useState(() => !q.answerable && led.to === q.at.replace("question", "terminal")), [later, setLater] = useState(false);
  const color = /^#[0-9a-f]{6}$/i.test(q.color ?? "") ? q.color! : "#8a8f9e", command = plainly(q.command), { begin, rest } = inSight(command), hidden = Boolean(rest) && !open;

  // Over everything, also over what the browser itself puts on top. The keyboard comes here only when nothing else has it.
  useLayoutEffect(() => {
    const e = box.current!;
    e.showPopover?.();
    const begin = () => { since.current = document.visibilityState === "visible" ? performance.now() : Infinity; }, onBack = () => { back.current = performance.now(); };
    document.addEventListener("visibilitychange", begin);
    addEventListener("focus", onBack);
    const at = document.activeElement;
    if ((!at || at === document.body) && !matchMedia("(pointer: coarse)").matches) e.focus({ preventScroll: true });
    return () => { document.removeEventListener("visibilitychange", begin); removeEventListener("focus", onBack); };
  }, []);
  useEffect(() => () => { led.to = null; }, []); // the link was for this one
  useEffect(() => {
    if (buzzed.has(q.id)) return;
    buzzed.add(q.id);
    if (small.matches && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(60);
  }, []);
  useEffect(() => {
    let here = true;
    if (window.VoidShips) void pictureOf(color).then((from) => {
      const c = pic.current;
      if (!here || !c || !from) return;
      c.width = from.width; c.height = from.height;
      c.getContext("2d")!.drawImage(from, 0, 0);
      setFlat(false);
    });
    return () => { here = false; };
  }, [color]);
  useLayoutEffect(() => { since.current = document.visibilityState === "visible" ? performance.now() : Infinity; setTrouble(""); }, [q.id]); // the same words can be asked again

  useLayoutEffect(() => { const e = text.current; setOver(Boolean(e && e.scrollHeight > e.clientHeight + 1)); }, [open, command]);

  const can = q.answerable && !q.pressing && !busy;
  async function answer(allow: boolean, e: Event) {
    // Only a person's own press, and not one that was on its way when this came.
    const byKey = !(e instanceof MouseEvent) || e.detail === 0; // a key also counts from when the window came back; a click there was aimed
    if (!e.isTrusted || !can || performance.now() - Math.max(since.current, byKey ? back.current : 0) < STANDS) return;
    setBusy(true);
    setTrouble("");
    try {
      const r = await fetch("/api/questions/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: q.id, allow }) }), out = await r.json();
      if (!out.ok && out.error !== "gone") setTrouble(out.message);
    } catch { setTrouble("Void did not answer. Nothing may have been pressed: look in the terminal."); }
    await again();
    setBusy(false);
  }
  /** The keyboard goes on from the notice, where Enter counts anew. */
  function show(all: boolean) {
    setOpen(all);
    back.current = performance.now();
    box.current!.focus({ preventScroll: true });
  }
  /** In a low window even a short command can stand outside of what is seen. */
  function outOfSight() {
    if (!text.current) return false;
    const a = text.current.getBoundingClientRect(), b = text.current.parentElement!.getBoundingClientRect();
    return !open && (a.top < b.top - 1 || a.bottom > b.bottom + 1);
  }
  function onKey(e: React.KeyboardEvent) {
    const at = (e.target as Element).closest("[data-answer]")?.getAttribute("data-answer"), on = e.target === box.current || e.target === text.current ? "sheet" : at === "allow" || at === "deny" ? at : "other";
    const does = meaning(e.key, on, q.for_good, hidden || outOfSight());
    if (does === "its own" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation(); // Escape would fold the chat, too
    if (does === "nothing" || e.repeat) return;
    if (does !== "open") return void answer(does === "allow", e.nativeEvent);
    if (rest) return show(true);
    text.current?.scrollIntoView({ block: "nearest" });
    back.current = performance.now();
  }

  /** Its terminal, inside Void. This waits behind it, and comes back when it closes. */
  function look() {
    setAway(true);
    if (!q.where) return window.VoidCopilot?.terminal?.();
    window.VoidWorkbench?.openTab(q.where);
  }

  const words = q.trouble || trouble, unread = !q.answerable && !q.pressing && !busy;
  return (
    <section ref={box} className="qn" popover="manual" role="alertdialog" aria-label={`${q.name} ${says(q.kind)}`} tabIndex={-1} data-away={away || undefined} data-later={later || undefined} data-good={q.for_good || undefined} data-busy={busy || q.pressing || undefined} style={{ "--asks": color } as React.CSSProperties}
      onKeyDown={onKey} onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}>
      <span className="qn-ship" data-flat={flat || undefined} aria-hidden="true"><canvas ref={pic} /></span>
      <div className="qn-words">
        <p className="qn-who">{q.name} {says(q.kind)}{more > 0 && <span> · {more === 1 ? "one more waits" : `${more} more wait`}</span>}</p>
        <h2 data-open={open || undefined}>{asks(q)}</h2>
        {command && <pre ref={text} tabIndex={open ? 0 : undefined} data-open={open || undefined}>{hidden ? begin : command}{hidden && <span> …</span>}</pre>}
        {rest && <button type="button" className="qn-fold" aria-expanded={open} onClick={() => show(!open)}>{open ? `All ${rest} are here${over ? ", scroll to read on" : ""}. Show\u00a0less` : `Show all ${rest}`}</button>}
        {q.why && <p className="qn-why">{plainly(q.why)}</p>}
        {q.stood && <p className="qn-why">{stoodStill(q.stood)}</p>}
        {q.for_good && <p className="qn-good">This may delete something for good.</p>}
        {words && <p className="qn-trouble" role="status">{words}</p>}
        {unread && !words && <p className="qn-trouble" role="status">{q.kind === "permission" ? "Void cannot see all of this question in the terminal, so answer it there." : "Answer this one in its terminal."}</p>}
      </div>
      <button type="button" className="qn-later" aria-expanded={!later} onClick={() => setLater(!later)}>{later ? (more ? `${more + 1} questions wait` : "A question waits") : "Later"}</button>
      <footer>
        {unread
          ? <button type="button" onClick={look}>Open the terminal</button>
          : <>
              <button type="button" data-answer="deny" aria-disabled={!can} onClick={(e) => void answer(false, e.nativeEvent)}>Don’t allow</button>
              <button type="button" data-answer="allow" aria-disabled={!can} onClick={(e) => void answer(true, e.nativeEvent)}>{busy || q.pressing ? "Telling it…" : hidden ? "Allow without reading all" : "Allow"}</button>
            </>}
      </footer>
      {held && !unread && <p className="qn-keys">{hidden ? "Enter shows all of it, Escape does not allow." : q.for_good ? "Escape does not allow. To allow, press the button." : "Enter allows, Escape does not."}</p>}
    </section>
  );
}
