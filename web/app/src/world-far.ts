/** Going away from a place until all are in sight, and into one again (world.tsx). Two fingers lead it, 0 is in the place and 1 far away; let go it
 * settles with their speed, and can be caught on its way. Only two layers move, by transform and opacity. */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { still } from "./claude-ship";

const NEAR = 3.4, SMALL = 0.14; // how large the sky is while one is in a place, and the place once one is far away
const SPREAD = Math.log(2.3); // how far two fingers go for the whole way
const clamp = (v: number) => Math.min(1, Math.max(0, v)), soft = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
type Point = { x: number; y: number };

export function useFar(box: RefObject<HTMLElement | null>, row: RefObject<HTMLElement | null>, place: () => string, enter: (name: string) => void) {
  const [settled, setSettled] = useState(false), now = useRef({ place, enter }); now.current = { place, enter };
  const far = useMemo(() => {
    let p = 0, v = 0, frame = 0, before = 0, to = 0, name = "", push: Point = { x: 0, y: 0 }, pinch: { spread: number; p: number; mid: Point } | null = null;
    const map = () => box.current!.querySelector<HTMLElement>(".pw-map")!;
    const sun = (of: string) => map().querySelector<HTMLElement>(`[data-to="${CSS.escape(of)}"] .pw-sun`);
    /** The middle of its light, where it stands when one is far away. */
    const lightOf = (of: string): Point => {
      const mine = map(), was = mine.style.transform;
      mine.style.transform = "none";
      const a = sun(of)?.getBoundingClientRect(), b = box.current!.getBoundingClientRect();
      mine.style.transform = was;
      return a ? { x: a.left + a.width / 2 - b.left, y: a.top + a.height / 2 - b.top } : { x: b.width / 2, y: b.height / 2 };
    };
    let light: Point = { x: 0, y: 0 };
    const aim = (of: string) => { name = of; light = lightOf(of); };
    const paint = () => {
      const all = box.current;
      if (!all) return;
      const sky = map(), near = row.current!, mid = { x: all.clientWidth / 2, y: all.clientHeight / 2 }, at = { x: mid.x + (light.x - mid.x) * p + push.x, y: mid.y + (light.y - mid.y) * p + push.y };
      const k = NEAR ** (1 - p), s = SMALL ** p;
      if (all.hasAttribute("data-far") !== p > 0) all.toggleAttribute("data-far", p > 0);
      sky.style.transform = p === 1 || !p ? "" : `translate(${at.x - light.x * k}px, ${at.y - light.y * k}px) scale(${k})`;
      sky.style.opacity = String(soft((p - 0.12) / 0.6));
      near.style.transform = p ? `translate(${at.x - mid.x * s}px, ${at.y - mid.y * s}px) scale(${s})` : "";
      near.style.opacity = String(1 - soft((p - 0.3) / 0.55));
      const dots = all.querySelector<HTMLElement>(".pw-dots"); // set there: a value for all that is inside would make the browser look at every card again
      if (dots) dots.style.opacity = String(1 - soft(p / 0.12));
    };
    const rest = () => { cancelAnimationFrame(frame); frame = 0; before = 0; v = 0; p = to; push = { x: 0, y: 0 }; paint(); setSettled(p === 1); };
    const step = (t: number) => {
      const dt = before ? Math.min(0.032, (t - before) / 1000) : 1 / 60;
      before = t;
      for (let i = 0; i < 4; i++) { v += (-210 * (p - to) - 27 * v) * (dt / 4); p += v * (dt / 4); }
      p = clamp(p);
      const k = Math.exp(-dt * 12); push = { x: push.x * k, y: push.y * k };
      if (Math.abs(p - to) < 0.002 && Math.abs(v) < 0.05) return rest();
      paint();
      frame = requestAnimationFrame(step);
    };
    const go = (where: 0 | 1) => {
      to = where;
      if (p === to && !v) return rest();
      if (!p) aim(now.current.place());
      if (still.matches || document.hidden) return rest(); // what can be reached changes only once it stands: that makes the browser look at every card again
      frame ||= requestAnimationFrame(step);
    };
    return {
      go, paint, at: () => p,
      /** Into one of them. */
      enter(of: string) { aim(of); now.current.enter(of); go(0); },
      /** The page went to another place by itself while one was far away. */
      into(of: string) { if (p) { aim(of); go(0); } },
      down(e: TouchEvent) {
        if (e.touches.length !== 2) return;
        const [a, b] = [e.touches[0]!, e.touches[1]!], mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
        if (e.cancelable) e.preventDefault(); // else the browser scrolls with two fingers
        cancelAnimationFrame(frame); frame = 0; before = 0; v = 0;
        if (p === 1) { // it opens what is between the fingers
          const suns = [...map().querySelectorAll<HTMLElement>("[data-to]")].map((el) => { const r = el.getBoundingClientRect(); return { of: el.dataset.to!, d: Math.hypot(r.left + r.width / 2 - mid.x, r.top + r.height / 2 - mid.y) }; }).sort((x, y) => x.d - y.d);
          if (suns[0]) { aim(suns[0].of); now.current.enter(suns[0].of); }
        } else if (!p) aim(now.current.place());
        box.current!.toggleAttribute("data-held", true);
        pinch = { spread: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, p, mid: { x: mid.x - push.x, y: mid.y - push.y } };
      },
      move(e: TouchEvent) {
        if (!pinch || e.touches.length < 2) return;
        const [a, b] = [e.touches[0]!, e.touches[1]!], was = p, dt = Math.max(0.004, (e.timeStamp - (before || e.timeStamp - 16)) / 1000);
        before = e.timeStamp;
        p = clamp(pinch.p - Math.log(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.spread) / SPREAD);
        v += ((p - was) / dt - v) * 0.4;
        push = { x: (a.clientX + b.clientX) / 2 - pinch.mid.x, y: (a.clientY + b.clientY) / 2 - pinch.mid.y };
        frame ||= requestAnimationFrame(() => { frame = 0; paint(); });
      },
      up(e: TouchEvent) {
        if (!pinch || e.touches.length > 1) return;
        pinch = null;
        cancelAnimationFrame(frame); frame = 0;
        if (e.timeStamp - before > 80) v = 0; // the fingers rested before they let go
        before = 0;
        box.current?.toggleAttribute("data-held", false);
        to = p + v * 0.16 > 0.5 ? 1 : 0;
        if (still.matches) return rest();
        frame = requestAnimationFrame(step);
      },
    };
  }, []);
  useLayoutEffect(() => {
    const el = box.current!, down = (e: TouchEvent) => far.down(e), move = (e: TouchEvent) => far.move(e), up = (e: TouchEvent) => far.up(e);
    far.paint();
    el.addEventListener("touchstart", down, { passive: false });
    el.addEventListener("touchmove", move, { passive: true });
    el.addEventListener("touchend", up); el.addEventListener("touchcancel", up);
    return () => { el.removeEventListener("touchstart", down); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", up); };
  }, []);
  return { settled, ...far };
}
