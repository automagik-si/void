/**
 * A web page, live and usable: a real Chrome tab on the computer Void runs on (bridge/tabs.mjs), drawn here.
 *
 * The tab has the size it is shown at, times the screen's pixels and the canvas zoom, so words stay sharp. Keys go to
 * the page only while it has the focus and Escape gives them back; a wheel or a drag over a page without the focus
 * moves the canvas. A page nobody can see sends nothing and keeps its last picture.
 */
import { useEffect, useRef, useState } from "react";

const PHONE = 390;
const LOCAL = ["127.0.0.1", "localhost", "[::1]"];
/** Whether this window, open at that host, runs on the computer Void runs on. */
export const isHere = (voidHost: string) => LOCAL.includes(voidHost) || voidHost.endsWith(".localhost");

/** What is wrong, said over the page and in the line above it. */
export const SAYS: Record<string, [string, string]> = {
  refused: ["This address is not opened here: only web pages over http or https, and never Void itself.", "Address refused"],
  unreachable: ["Nothing answers at this address. A server of this computer shows by itself when it does.", "Not answering"],
  gone: ["The page is gone. A server of this computer comes back by itself.", "Gone. It comes back when it answers."],
  restarted: ["It restarted. It loads again when you leave the page.", "Restarted. It loads when you leave the page."],
  busy: ["Too many pages are open. This one shows when another is closed or out of sight.", "Waiting for its turn"],
  nobrowser: ["There is no Chrome on this computer to show pages with.", "No Chrome here"],
};

/** Where "open in a tab" goes, or null when it must not. A page of this computer goes under a name Void is never at,
 *  because cookies do not know ports: Void's session would otherwise go along to the agent's server. */
export function tabHref(url: string, voidHost: string): string | null {
  let to: URL;
  try { to = new URL(url); } catch { return null; }
  if (to.protocol !== "http:" && to.protocol !== "https:") return null;
  if (!LOCAL.includes(to.hostname)) return to.hostname === voidHost ? null : to.href;
  if (!isHere(voidHost)) return null; // that computer is another one
  to.hostname = `preview-${to.port || 80}.localhost`;
  return to.href;
}

type State = { url: string; title: string; loading: boolean; problem: string | null; canBack: boolean };
type Props = { url: string | null; title?: string; interactive?: boolean; bar?: boolean; onAnswers?: (yes: boolean) => void };

const bits = (e: MouseEvent | KeyboardEvent) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

/** `onAnswers` hears whether there is a page to see. `interactive: false` shows the page and takes nothing from the person; `bar: false` leaves out the line with its address. */
export function LivePage({ url, title, interactive = true, bar = interactive, onAnswers }: Props) {
  if (!url) return <p className="vc lp-none">Nothing to look at yet.</p>;
  return <Page url={url} title={title || "Web page"} interactive={interactive} bar={bar} onAnswers={onAnswers} />;
}

function Page({ url, title, interactive, bar, onAnswers }: { url: string; title: string; interactive: boolean; bar: boolean; onAnswers?: Props["onAnswers"] }) {
  const screen = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const socket = useRef<WebSocket | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [pictured, setPictured] = useState(false);
  const [down, setDown] = useState(false);
  const [phone, setPhone] = useState(false);
  const [focused, setFocused] = useState(false);
  // Another address does not take the page from under the person's hands: it waits until they leave it.
  const held = useRef(url);
  if (!focused) held.current = url;
  const at = held.current;

  const send = (message: object) => { if (socket.current?.readyState === 1) socket.current.send(JSON.stringify(message)); };

  // The line to the tab, and what the tab is told about how it is seen.
  useEffect(() => {
    const el = screen.current!;
    let stopped = false, inView = false, told = "", seen: boolean | null = null, wait = 1000, later = 0, since = 0, again = 0;
    setState(null);
    setPictured(false);
    const measure = () => {
      const box = el.getBoundingClientRect();
      if (socket.current?.readyState !== 1 || !el.clientWidth) return;
      const zoom = el.offsetWidth ? box.width / el.offsetWidth : 1;
      const size = { w: el.clientWidth, h: el.clientHeight, scale: Math.round(devicePixelRatio * zoom * 4) / 4 };
      const visible = inView && !document.hidden && box.width >= 80 && box.height >= 50 && !el.closest(".far"); // from far away nobody reads it
      const now = `${size.w} ${size.h} ${size.scale}`;
      if (seen === null) send({ type: "open", url: at, ...size, dpr: devicePixelRatio, visible });
      else {
        if (now !== told) send({ type: "size", ...size });
        if (visible !== seen) send({ type: "see", visible });
      }
      told = now;
      seen = visible;
    };
    // Once a zoom has settled, and within a second even on a canvas that never does.
    const soon = () => {
      const now = performance.now();
      since ||= now;
      clearTimeout(later);
      later = window.setTimeout(() => { since = 0; measure(); }, Math.max(0, Math.min(150, since + 1000 - now)));
    };
    const connect = () => {
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/tab`);
      socket.current = ws;
      seen = null;
      ws.onopen = () => { wait = 1000; setDown(false); soon(); };
      ws.onmessage = async ({ data }) => {
        if (typeof data === "string") return setState(JSON.parse(data));
        try {
          const picture = await createImageBitmap(data as Blob), c = canvas.current;
          if (c) {
            if (c.width !== picture.width || c.height !== picture.height) Object.assign(c, { width: picture.width, height: picture.height });
            c.getContext("2d")!.drawImage(picture, 0, 0);
            setPictured(true);
          }
          picture.close();
        } catch { /* a broken picture: the next one covers it */ }
        requestAnimationFrame(() => send({ type: "ack" })); // only what was drawn asks for more
      };
      ws.onclose = () => {
        if (stopped) return;
        setDown(true);
        again = window.setTimeout(connect, wait);
        wait = Math.min(15_000, wait * 2);
      };
    };
    const size = new ResizeObserver(soon);
    size.observe(el);
    const sight = new IntersectionObserver(([entry]) => { inView = entry!.isIntersecting; soon(); });
    sight.observe(el);
    const leave = window.VoidField?.onChange?.(soon);
    addEventListener("resize", soon);
    document.addEventListener("visibilitychange", soon);
    connect();
    return () => {
      stopped = true;
      clearTimeout(later);
      clearTimeout(again);
      size.disconnect();
      sight.disconnect();
      leave?.();
      removeEventListener("resize", soon);
      document.removeEventListener("visibilitychange", soon);
      socket.current?.close();
      socket.current = null;
    };
  }, [at]);

  // What the person does with it. Native listeners: the canvas below listens natively too, and must be stopped in time.
  useEffect(() => {
    const el = screen.current!, field = keys.current;
    if (!interactive || !field) return;
    const holds = () => document.activeElement === field;
    const point = (e: MouseEvent) => {
      const box = el.getBoundingClientRect();
      return { x: ((e.clientX - box.left) / box.width) * el.clientWidth, y: ((e.clientY - box.top) / box.height) * el.clientHeight, modifiers: bits(e) };
    };
    let pressed: string | null = null, moving = 0, last = { time: 0, x: 0, y: 0, clicks: 0 }, stopWaiting = () => {};
    const mouse = (kind: string, where: object, button: string, buttons: number) => send({ type: "pointer", kind, ...where, button, buttons, clicks: last.clicks });
    const onDown = (e: PointerEvent) => {
      const button = ["left", "middle", "right"][e.button];
      if (!button) return;
      const near = e.timeStamp - last.time < 400 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5;
      last = { time: e.timeStamp, x: e.clientX, y: e.clientY, clicks: near ? last.clicks + 1 : 1 };
      if (holds()) {
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        pressed = button;
        return mouse("mousePressed", point(e), button, e.buttons);
      }
      if (e.button !== 0) return;
      // Without the focus a drag moves the canvas; a click takes the focus and is the page's too.
      const { clientX, clientY } = e;
      const onUp = (up: PointerEvent) => {
        stopWaiting();
        if (Math.hypot(up.clientX - clientX, up.clientY - clientY) >= 5) return;
        const where = point(up); // read before the focus can move anything
        field.focus({ preventScroll: true });
        mouse("mousePressed", where, "left", 1);
        mouse("mouseReleased", where, "left", 0);
      };
      stopWaiting = () => { removeEventListener("pointerup", onUp); removeEventListener("pointercancel", stopWaiting); };
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stopWaiting);
    };
    const onMove = (e: PointerEvent) => {
      if (moving || (!pressed && e.buttons)) return;
      moving = requestAnimationFrame(() => { moving = 0; mouse("mouseMoved", point(e), pressed || "none", e.buttons); });
    };
    const onUp = (e: PointerEvent) => { if (pressed) mouse("mouseReleased", point(e), pressed, e.buttons); pressed = null; };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || (!holds() && el.closest(".pf-viewport"))) return; // the canvas moves
      e.preventDefault();
      e.stopPropagation();
      const unit = e.deltaMode === 1 ? 16 : 1;
      send({ type: "wheel", ...point(e), dx: e.deltaX * unit, dy: e.deltaY * unit });
    };
    const onMenu = (e: Event) => { if (holds()) e.preventDefault(); };

    const key = (e: KeyboardEvent, isDown: boolean) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault(); // or a dialog around the page would close too
        if (isDown) field.blur();
        return;
      }
      // An accent or an input method composes in the field and arrives as words; so does what is pasted.
      if (e.isComposing || ["Dead", "Process", "Unidentified"].includes(e.key) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v")) return;
      e.preventDefault();
      const typed = e.key.length === 1 && !e.metaKey && (!e.ctrlKey || e.altKey) ? e.key : e.key === "Enter" ? "\r" : "";
      send({ type: "key", down: isDown, key: e.key, code: e.code, keyCode: e.keyCode, modifiers: bits(e), text: isDown ? typed : "" });
    };
    const onKeyDown = (e: KeyboardEvent) => key(e, true), onKeyUp = (e: KeyboardEvent) => key(e, false);
    const words = (text: string) => { if (text) send({ type: "text", text }); field.value = ""; };
    const onInput = (e: Event) => { if (!(e as InputEvent).isComposing) words(field.value); };
    const onComposed = () => words(field.value);
    const onPaste = (e: ClipboardEvent) => { e.preventDefault(); words(e.clipboardData?.getData("text/plain") ?? ""); };
    const onFocus = () => { setFocused(true); send({ type: "focus", focused: true }); };
    const onBlur = () => { setFocused(false); send({ type: "focus", focused: false }); };

    const pairs: [HTMLElement, string, (e: never) => void, AddEventListenerOptions?][] = [
      [el, "pointerdown", onDown], [el, "pointermove", onMove], [el, "pointerup", onUp], [el, "wheel", onWheel, { passive: false }], [el, "contextmenu", onMenu],
      [field, "keydown", onKeyDown], [field, "keyup", onKeyUp], [field, "input", onInput], [field, "compositionend", onComposed], [field, "paste", onPaste],
      [field, "focus", onFocus], [field, "blur", onBlur],
    ];
    for (const [on, type, f, options] of pairs) on.addEventListener(type, f as EventListener, options);
    return () => {
      stopWaiting();
      cancelAnimationFrame(moving);
      for (const [on, type, f, options] of pairs) on.removeEventListener(type, f as EventListener, options);
    };
  }, [interactive]);

  const problem = state?.problem ?? null, answers = pictured && (!problem || problem === "restarted");
  useEffect(() => { onAnswers?.(answers); return () => onAnswers?.(false); }, [answers]);
  // Over the last picture when there is none to keep, or when what Chrome drew says less than these words.
  const over = down && !pictured ? "Void is not showing this page. Trying again."
    : problem && (!pictured || ["refused", "unreachable", "nobrowser"].includes(problem)) ? SAYS[problem]?.[0]
    : pictured ? "" : "Loading…";
  const note = down ? "Void does not answer. Trying again." : problem ? SAYS[problem]?.[1] : state?.loading ? "Loading…" : "";
  const address = state?.url || at;
  const href = problem === "refused" ? null : tabHref(address, typeof location === "undefined" ? "" : location.hostname);

  return (
    <section className="vc lp" aria-label={title}>
      {bar && (
        <header className="lp-bar">
          <button type="button" onClick={() => send({ type: "back" })} disabled={!state?.canBack}>Back</button>
          <button type="button" onClick={() => send({ type: "reload" })}>Reload</button>
          <span className="lp-address" title={state?.title ? `${state.title}\n${address}` : address}>{address.replace(/^https?:\/\//, "")}</span>
          <span className="lp-note" role="status">{note}</span>
          <span className="lp-widths" role="group" aria-label="Width of the page">
            <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>Desktop</button>
            <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>Phone</button>
          </span>
          {href && <a href={href} target="_blank" rel="noopener noreferrer">Open in a tab</a>}
        </header>
      )}
      <div className="lp-stage">
        <div ref={screen} className="lp-screen" style={phone ? { maxWidth: PHONE } : undefined}>
          <canvas ref={canvas} role="img" aria-label={state?.title || title} />
          {interactive && <textarea ref={keys} className="lp-keys" rows={1} autoComplete="off" spellCheck={false} aria-label={`${title}. What you type goes to the page; Escape leaves it.`} />}
          {over && <p className="lp-over">{over}</p>}
        </div>
      </div>
    </section>
  );
}
