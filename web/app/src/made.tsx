/**
 * What stands in an answer besides words: charts, drawings and pictures. It is loaded with the first answer that has one
 * (parts.tsx), so a page that opens on words does not wait for it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Chart } from "./chart";
import type { Say } from "./parts";
import { Large, Shown } from "./proof";
import type { Proof } from "./queue";
import type { Part } from "./said";
import { FRAME_URL, guard, look } from "./things";

// ---- What the bridge made of a block: it reads Claude's own text and never what this page says ----
type Made = { code?: string; image?: string; video?: string; error?: string };
const made = new Map<string, Promise<Made>>();
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
function ask(key: string) {
  let one = made.get(key);
  if (!one) made.set(key, one = (async () => {
    for (let n = 0; n < 6; n++) { // the bridge may still be reading the same words
      const r = await fetch(`/api/answer/${key}`).catch(() => null);
      if (r?.ok) return r.json() as Promise<Made>;
      await wait(250 * (n + 1));
    }
    made.delete(key);
    return { error: "Void did not answer." };
  })());
  return one;
}
const useMade = (key: string, ready = true) => {
  const [is, set] = useState<Made | null>(null);
  useEffect(() => { let on = true; if (ready) void ask(key).then((m) => { if (on) set(m); }); return () => { on = false; }; }, [key, ready]);
  return is;
};
const srcOf = (name: string) => `/api/answer/file/${encodeURIComponent(name)}`;

function Shot({ label, file, id }: { label: string; file: string; id: string }) {
  const is = useMade(id), [large, setLarge] = useState(false), [lost, setLost] = useState(false);
  const name = file.split("/").at(-1)!;
  if (is?.error || lost) return <p className="ow-trouble">{label || name} <small>{is?.error ?? "It can not be shown."}</small></p>;
  const one = { label: label || name, image: is?.image, video: is?.video } as Proof;
  return (
    <figure className="ow-shot">
      {is ? <button type="button" aria-label={`Make it large: ${one.label}`} onClick={() => setLarge(true)}><Shown one={one} src={srcOf} onLost={() => setLost(true)} /></button> : <span className="ow-wait" />}
      {label && <figcaption>{label}</figcaption>}
      {large && <Large one={one} src={srcOf} onClose={() => setLarge(false)} />}
    </figure>
  );
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
/** One drawing in a frame of its own. Its text shows when it does not work. */
function Drawing({ id, text, open, say }: { id: string; text: string; open?: boolean; say: Say }) {
  const is = useMade(id, !open), [h, setH] = useState(0), [bad, setBad] = useState(""), el = useRef<HTMLIFrameElement>(null);
  const why = is?.error ?? bad, talk = useRef(say); talk.current = say;
  useLayoutEffect(() => {
    if (!is?.code || bad) return;
    guard();
    let last = 0;
    const win = () => el.current?.contentWindow;
    const show = (code?: string) => win()?.postMessage({ t: "show", trouble: "", face: id, vars: look(undefined), ...(code && { code }),
      state: { me: { id, kind: "drawing", version: 1, status: "", data: {} }, world: [], live: {}, view: { day: document.documentElement.dataset.theme === "day", still: calm.matches, open: true } } }, "*");
    const hear = (e: MessageEvent & { userActivation?: UserActivation }) => {
      const m = e.data;
      if (!win() || e.source !== win() || e.origin !== "null" || !m || typeof m !== "object") return;
      if (m.t === "hello") show(is.code);
      else if (m.t === "size" && Number.isFinite(m.h)) setH(Math.max(0, Math.min(2400, m.h)));
      else if (m.t === "canvas" && m.how === "wheel") el.current!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: m.dx, deltaY: m.dy, deltaMode: m.mode, ctrlKey: m.ctrl, clientX: el.current!.getBoundingClientRect().left + m.x, clientY: el.current!.getBoundingClientRect().top + m.y }));
      else if (m.t === "bad") {
        const said = String(m.why).slice(0, 300);
        setBad(said);
        void fetch("/api/answer/bad", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: id, why: said }) }).catch(() => {});
      } else if (m.t === "act" && m.name === "say") {
        if ((e.userActivation && !e.userActivation.isActive) || Date.now() - last < 1000) return;
        const words = String(m.args?.text ?? "").trim().slice(0, 600);
        if (words) { last = Date.now(); talk.current(words); }
      }
    };
    const again = () => show();
    const theme = new MutationObserver(again);
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    addEventListener("message", hear);
    return () => { removeEventListener("message", hear); theme.disconnect(); };
  }, [is, bad, id]);
  if (why) return <div className="ow-trouble"><pre className="ow-plain">{text}</pre><small>This drawing does not work: {why}</small></div>;
  return <div className="ow-draw" data-drawn={h > 0 || undefined}>{!h && <p className="ow-wait">{open ? "Drawing…" : ""}</p>}{is?.code && <iframe ref={el} title="A drawing" sandbox="allow-scripts" src={FRAME_URL} style={{ height: h }} />}</div>;
}

export default function Piece({ part: p, say }: { part: Exclude<Part, { t: "words" }>; say: Say }) {
  if (p.t === "chart") return p.open ? <p className="ow-wait">Drawing…</p> : <Chart text={p.text} />;
  return p.t === "draw" ? <Drawing id={p.key} text={p.text} open={p.open} say={say} /> : <Shot id={p.key} label={p.label} file={p.file} />;
}
