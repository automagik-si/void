/** Claude's ship in the world view of a phone. It is at home beside the line one writes in, and still there. It flies only to a card it means, taps
 * it and comes back. Its engine is lit while Claude works. A press opens the talk with Claude; held down it listens, and what was said goes out when the finger
 * lets go, or stays in the field when it was drawn away before. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const TURNS = [-0.95, -0.62, -0.3, 0, 0.3, 0.62, 0.95], AHEAD = 3, CELL = 228; // px of one picture: sharp on a phone's screen
const AWAY = 0.62; // its size at a card
export const still = matchMedia("(prefers-reduced-motion: reduce)");
const session = () => window.VoidCopilot?.get() as { id?: string; profile?: string; color?: string; name?: string } | null | undefined;

/** Its pictures, from the renderer of the other ships (web/matrix/portrait.js): made once, so that no 3D runs here. Null: there is none. */
let sheets = new Map<string, Promise<HTMLCanvasElement | null>>();
function sheetOf(look: string) {
  if (!sheets.has(look)) sheets.set(look, import(`${location.origin}/matrix/portrait.js`).then((m) => m.poses(look, TURNS, CELL) as HTMLCanvasElement).catch(() => null));
  return sheets.get(look)!;
}

type Point = { x: number; y: number };
let fly: ((to: Point, onTap?: () => void) => Promise<void>) | null = null;
/** Sends it to a point of the screen, where it taps and turns home. */
export const sendShip = (to: Point, onTap?: () => void) => (still.matches || document.hidden || !fly ? onTap?.() : fly(to, onTap));

const HOLD = 260; // ms: a press that lasts longer means the voice
const mic = () => document.getElementById("cs-mic-btn");
/** The microphone of the field, without opening the chat, which a press in it does. */
const pressMic = () => mic()?.dispatchEvent(new MouseEvent("click", { bubbles: false }));
const heard = (f: () => void) => { const seen = new MutationObserver(f); seen.observe(document.getElementById("copilot-strip") ?? document.body, { subtree: true, childList: true, attributeFilter: ["data-voice"] }); return () => seen.disconnect(); };

export type Heard = "" | "on" | "away";
/** `looks`: where what it means lies, -1 left to 1 right. It looks there. `onHeard`: whether it listens now, and that the finger is drawn away. */
export function ClaudeShip({ looks, works, hidden, onPress, onHeard, onSent }: { looks: number; works: boolean; hidden: boolean; onPress: () => void; onHeard: (now: Heard) => void; onSent: () => void }) {
  const box = useRef<HTMLButtonElement>(null), rig = useRef<HTMLElement>(null), pic = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false), away = useRef(false);
  const own = session(), look = own?.id === "claude" ? "#D97757" : own?.profile || own?.id || "claude", color = own?.id === "claude" ? "#D97757" : own?.color ?? "#8a8f9e";
  const voice = useSyncExternalStore(heard, () => mic()?.dataset.voice ?? ""), listens = voice === "on" || voice === "asked", held = useRef<Heard>(""), from = useRef({ y: 0, id: 0 }), wait = useRef(0);

  const show = (turn: number, burns = false) => void sheetOf(look).then((sheet) => {
    const c = pic.current;
    if (!c) return;
    setFlat(!sheet);
    if (!sheet) return;
    if (c.width !== CELL) c.width = c.height = CELL;
    const pen = c.getContext("2d")!;
    pen.clearRect(0, 0, CELL, CELL);
    pen.drawImage(sheet, turn * CELL, burns ? CELL : 0, CELL, CELL, 0, 0, CELL, CELL);
  });
  const rest = AHEAD + Math.sign(looks) * 2;
  useEffect(() => { if (!away.current) show(rest, works); }, [rest, works, look]);
  useEffect(() => {
    fly = async (to, onTap) => {
      if (away.current || !rig.current || box.current?.hidden) return onTap?.();
      const home = box.current!.getBoundingClientRect(), dx = to.x - home.left - home.width / 2, dy = to.y - home.top - home.height / 2;
      const turn = AHEAD + Math.round(Math.max(-1, Math.min(1, dx / 160)) * AHEAD), ms = Math.max(360, Math.min(620, 260 + Math.hypot(dx, dy) * 0.55));
      away.current = true;
      /** Up in an arc, leaning into it; the whole way is given to the compositor at once. */
      const way = (back: boolean) => Array.from({ length: 15 }, (_, i) => {
        const t = i / 14, e = t * t * (3 - 2 * t), k = back ? 1 - e : e, arc = Math.sin(Math.PI * e), side = Math.sign(dx) || 1;
        return { transform: `translate(${dx * k - side * arc * 18}px, ${dy * k - arc * 14}px) scale(${1 + (AWAY - 1) * k}) rotate(${(back ? -1 : 1) * side * arc * 13}deg)` };
      });
      try {
        show(turn, true);
        await rig.current.animate(way(false), { duration: ms, fill: "forwards" }).finished;
        show(AHEAD);
        setTimeout(() => onTap?.(), 120);
        await rig.current.animate([{ translate: "0 0" }, { translate: "0 7px", offset: 0.45, easing: "ease-out" }, { translate: "0 0" }], { duration: 260, easing: "ease-in" }).finished; // the tap
        show(2 * AHEAD - turn, true);
        await rig.current.animate(way(true), { duration: ms, fill: "forwards" }).finished;
      } catch { /* the page took it away */ } finally {
        for (const a of rig.current?.getAnimations() ?? []) a.cancel();
        away.current = false;
        show(rest, works);
      }
    };
    return () => { fly = null; };
  });

  // Let go, the words go out. Before the microphone is there nothing was said.
  const down = (e: React.PointerEvent) => {
    if (e.button > 0) return;
    held.current = "";
    from.current = { y: e.clientY, id: e.pointerId };
    box.current!.setPointerCapture(e.pointerId);
    wait.current = window.setTimeout(() => {
      if (!mic() || window.VoidUnit?.aim().to !== "claude") return;
      onHeard((held.current = "on"));
      navigator.vibrate?.(12);
      if (!listens) pressMic();
    }, HOLD);
  };
  const move = (e: React.PointerEvent) => {
    if (!held.current || e.pointerId !== from.current.id) return;
    const now = from.current.y - e.clientY > 90 ? "away" : "on";
    if (now !== held.current) onHeard((held.current = now));
  };
  const up = (e: React.PointerEvent) => {
    clearTimeout(wait.current);
    if (!held.current) return;
    onHeard("");
    if (e.type === "pointerup" && held.current === "on" && mic()?.dataset.voice !== "asked") { onSent(); (document.getElementById("cs-form") as HTMLFormElement | null)?.requestSubmit(); } else pressMic();
  };
  const name = own?.name ?? "Claude";
  return createPortal(
    <button ref={box} type="button" className="pw-ship" hidden={hidden} data-flat={flat || undefined} data-listens={listens || undefined} style={{ "--ship": color } as React.CSSProperties} aria-label={`Open the talk with ${name}${mic() ? ". Hold it to speak" : ""}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()} onClick={() => { if (!held.current) onPress(); held.current = ""; }}>
      <i ref={rig}><canvas ref={pic} /></i>
    </button>, document.body);
}
