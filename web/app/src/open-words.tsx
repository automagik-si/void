/**
 * What Claude and the agents say stands on the canvas itself, without a box: in free room inside what the person sees,
 * beside what it is about (free.ts finds the place). It is as large as a page is read, at every zoom, and moves with the
 * canvas. Below it is only the line to write in. On a phone the chat is a page of its own (small.css): there it stands in that.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Along } from "./along";
import type { Sent } from "./attached";
import { fold, unfold } from "./fold";
import { hits, nook, room, type Rect, type Scene, type Spot } from "./free";
import { Parts } from "./parts";
import { keptFor } from "./question";
import { blocksOf, idOf, read, spoken } from "./said";
import { small as phone, useSmall } from "./small";
import { startOf } from "./start-of";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const boxOf = (el: Element): Rect | null => { const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
const boxes = (which: string) => [...document.querySelectorAll(which)].flatMap((el) => boxOf(el) ?? []);
const STANDS = ".va, .vq-name, .fl-ship, .fl-berth, .ld-ship, .vt-past", FIXED = "#copilot-strip, .ck-radar, .dk-zone, .dk-ship, .rm[data-open], .rm-handle, .workbench";

/** A card by its id or its name, or the ship of an agent. */
export function findStanding(name: string): Element | null {
  if (!name) return null;
  const cards = [...document.querySelectorAll<HTMLElement>(".va[data-id]")], id = idOf(name), low = name.toLowerCase();
  return cards.find((c) => c.dataset.id === name) ?? cards.find((c) => c.dataset.id === id || c.getAttribute("aria-label")?.toLowerCase() === low) ?? document.querySelector(`:is(.ld-ship, .fl-ship)[data-id="${CSS.escape(name)}"]`);
}
function sceneOf(beside: string): Scene {
  const strip = document.getElementById("copilot-strip"), line = (strip && boxOf(strip)) ?? { x: innerWidth / 2, y: innerHeight - 80, w: 0, h: 0 }, by = findStanding(beside);
  return { win: { w: innerWidth, h: innerHeight }, top: 72, fixed: boxes(FIXED), cards: boxes(STANDS), about: by && boxOf(by), line: { x: line.x + line.w / 2, y: line.y }, zoom: window.VoidField?.camera().z };
}

type At = { x: number; y: number; w: number; h: number; kind: "nook" | "room" };
type Placing = { of: string; beside: string; writing: boolean; onAway: (away: boolean) => void };
/** Finds the place once, before the first word, and holds it there. A short word stands right over the line; what grows out of that goes up once, and stays. */
function usePlace(outer: React.RefObject<HTMLDivElement | null>, inner: React.RefObject<HTMLDivElement | null>, on: boolean, { of, beside, writing, onAway }: Placing) {
  const at = useRef<At | null>(null), stood = useRef(""), now = useRef({ beside, writing, onAway }); now.current = { beside, writing, onAway };
  useLayoutEffect(() => {
    const el = outer.current!, field = window.VoidField;
    if (!on || !field) { el.removeAttribute("style"); return; }
    let later = 0, away = false;
    const hold = () => {
      const a = at.current;
      if (!a) return;
      const c = field.camera(), x = Math.round(a.x * c.z + c.x), y = Math.round(a.y * c.z + c.y);
      el.style.transform = `translate(${x}px, ${y}px)`;
      const out = x + a.w < 80 || x > innerWidth - 80 || y > innerHeight - 120 || y + Math.min(a.h, el.offsetHeight) < 90;
      if (out !== away) now.current.onAway(away = out);
    };
    const put = (spot: Spot, kind: At["kind"], glide: boolean) => {
      const c = field.camera(), W = innerWidth, H = innerHeight, to = { z: c.z * spot.k, x: (c.x - W / 2) * spot.k + W / 2 + spot.dx, y: (c.y - H / 2) * spot.k + H / 2 + spot.dy };
      const from = el.getBoundingClientRect();
      at.current = { x: (spot.x - to.x) / to.z, y: (spot.y - to.y) / to.z, w: spot.w, h: spot.h, kind };
      el.style.width = `${spot.w}px`; el.style.maxHeight = `${spot.h}px`; el.dataset.at = kind;
      if (spot.k !== 1 || spot.dx || spot.dy) field.fly(to);
      hold();
      if (glide && !still.matches && from.width) el.animate([{ translate: `${from.left - spot.x}px ${from.top - spot.y}px` }, { translate: "0 0" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
    };
    const find = (move: boolean, glide = false) => {
      const scene = sceneOf(now.current.beside), grown = inner.current!.offsetHeight > 104;
      const short = !scene.about && !grown ? nook(scene) : null;
      const spot = short ?? room(scene, move && field.mayFly() && !field.camera().flying) ?? room(scene);
      // Nothing is free, however small the canvas gets: then it stands on paper of its own in the middle.
      el.toggleAttribute("data-over", !spot);
      const w = Math.min(620, innerWidth - 40), h = Math.max(200, scene.line.y - scene.top - 40);
      put(spot ?? { x: (innerWidth - w) / 2, y: scene.top, w, h, k: 1, dx: 0, dy: 0 }, short ? "nook" : "room", glide);
    };
    find(true, stood.current === of); // the same answer says whom it is about: it goes there
    stood.current = of;
    const grown = new ResizeObserver(() => { if (at.current?.kind === "nook" && inner.current!.offsetHeight > at.current.h) find(true, true); });
    grown.observe(inner.current!);
    /** After the person moved the view, or a card came: it goes aside only when it stands over something now, and nobody reads in it. */
    const check = () => {
      const a = at.current, r = boxOf(el);
      if (!a || !r || away || field.camera().flying || el.matches(":hover, :focus-within") || el.hasAttribute("data-over") || !getSelection()?.isCollapsed) return;
      if ([...boxes(STANDS), ...boxes(FIXED)].some((b) => hits({ ...r, h: Math.min(r.h, inner.current!.offsetHeight) }, b, -6))) find(false, true);
    };
    const stop = field.onChange(() => { hold(); clearTimeout(later); later = window.setTimeout(check, 700); });
    const again = () => { find(false); };
    addEventListener("resize", again);
    const back = () => { find(true); };
    el.addEventListener("void-here", back);
    return () => { stop(); grown.disconnect(); clearTimeout(later); removeEventListener("resize", again); el.removeEventListener("void-here", back); at.current = null; now.current.onAway(false); };
  }, [on, of, beside]);
}
/** Brings words that are out of sight back to where the person looks. */
export const bringWords = () => document.querySelector(".ow")?.dispatchEvent(new Event("void-here"));

/** The words themselves, wherever they stand. `of` changes when it is about something else; `foot` stands below them. */
export function Standing(all: Words) {
  if (useSmall() > 0) return all.hidden ? null : <div className="ow-page">{all.children}{all.foot}</div>;
  return window.VoidField ? <InField {...all} /> : null;
}
type Words = Placing & { hidden: boolean; label: string; stick?: boolean; foot?: React.ReactNode; children: React.ReactNode };
function InField({ of, beside, writing, hidden, label, stick = false, onAway, foot, children }: Words) {
  const outer = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), [more, setMore] = useState({ up: false, down: false });
  usePlace(outer, inner, !hidden, { of, beside, writing, onAway });
  const look = () => { const s = scroll.current; if (s) setMore((m) => { const up = s.scrollTop > 4, down = s.scrollHeight - s.scrollTop - s.clientHeight > 6; return m.up === up && m.down === down ? m : { up, down }; }); };
  const reader = useRef({ of: "", end: stick, top: 0 }); // where they read: put away and back, they go on there
  useLayoutEffect(() => {
    if (hidden) return;
    const s = scroll.current!, at = reader.current.of === of ? reader.current : (reader.current = { of, end: stick, top: 0 });
    let height = s.clientHeight;
    const onScroll = () => { if (s.clientHeight === height) { at.top = s.scrollTop; at.end = s.scrollHeight - s.scrollTop - s.clientHeight < 40; } look(); }; // a new height is not the reader's doing
    const size = new ResizeObserver(() => { height = s.clientHeight; if (at.end && stick) s.scrollTop = s.scrollHeight; look(); });
    size.observe(s); size.observe(inner.current!);
    s.scrollTop = stick && at.end ? s.scrollHeight : at.top;
    s.addEventListener("scroll", onScroll, { passive: true });
    return () => { size.disconnect(); s.removeEventListener("scroll", onScroll); };
  }, [of, stick, hidden]);
  // With the next question the old words go back to the line.
  const last = useRef(of);
  if (last.current !== of && outer.current && !hidden && !still.matches) { const gone = outer.current.cloneNode(true) as HTMLElement; goesBack(gone, outer.current); }
  last.current = of;
  return createPortal(
    <div className="ow-layer" hidden={hidden}>
      <div ref={outer} className="ow" role="region" aria-label={label} data-up={more.up || undefined} data-down={more.down || undefined} data-writing={writing || undefined}
        onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}
        onWheel={(e) => { const s = scroll.current!; if (s.scrollHeight <= s.clientHeight + 1 || e.ctrlKey) window.VoidField?.viewport.dispatchEvent(new WheelEvent("wheel", e.nativeEvent)); }}>
        <div ref={scroll} className="ow-scroll" tabIndex={more.up || more.down ? 0 : undefined}><div ref={inner} className="ow-in vc vc-chat">{children}{foot}</div></div>
        {more.down && <button type="button" className="ow-more" onClick={() => scroll.current!.scrollBy({ top: scroll.current!.clientHeight * 0.85, behavior: still.matches ? "auto" : "smooth" })}>More</button>}
      </div>
    </div>, window.VoidField!.field);
}
function goesBack(gone: HTMLElement, from: HTMLElement) {
  for (const f of gone.querySelectorAll("iframe, video")) f.remove();
  gone.classList.add("ow-gone");
  gone.setAttribute("aria-hidden", "true"); gone.inert = true;
  from.parentElement!.append(gone);
  void gone.animate([{ opacity: 1 }, { opacity: 0, translate: "0 26px" }], { duration: 260, easing: "ease-in", fill: "forwards" }).finished.finally(() => gone.remove());
}

// ---- Claude ----
type Message = { id: string; from: "human" | "copilot"; author?: string; author_id?: string; text: string; breaks?: number[]; to?: { title: string }; about?: { id: string; title: string }; waits?: boolean; files?: Sent[] };
type Chat = { name: string; messages: Message[]; streaming: string; breaks?: number[]; doing: string; stuck: string; since?: number | string | null };
type Exchange = { id: string; asked?: Message; said: Message[]; other?: string };

/** Who wrote it, when it was not the person who looks. What has no id was the owner's. */
const otherWho = (m: Message) => { const me = window.VoidViewer?.(); return me && (m.author_id ? m.author_id !== me.id : me.role !== "owner") ? m.author ?? "Somebody" : undefined; };
export function exchangesOf(messages: Message[], card?: string): Exchange[] {
  const out: Exchange[] = [];
  for (const m of messages) {
    if (m.from === "human") out.push({ id: m.id, asked: m, said: [], other: otherWho(m) });
    else (out.at(-1) ?? (out.push({ id: `before ${m.id}`, said: [] }), out[0]!)).said.push(m);
  }
  return card ? out.filter((e) => e.asked?.about?.id === card) : out;
}
const say = (text: string) => void window.VoidUnit?.deliver(text);
/** Takes the person to a card. On a phone the words lie over the cards: they go first. */
function toCard(id: string) {
  if (!phone.matches) return void window.VoidField?.show({ card: id });
  setTimeout(fold); // after this press, which would open the chat
  setTimeout(() => window.VoidField?.read(id), 60);
}

function Said({ text, breaks, writing = false }: { text: string; breaks?: number[]; writing?: boolean }) {
  const { main, notes } = blocksOf(text, breaks), [open, setOpen] = useState(false);
  return <>
    {main.map((t, i) => {
      const last = writing && i === main.length - 1, { parts, cards } = read(t, last);
      return <div key={i} className="ow-body">
        <Parts parts={parts} writing={last} say={say} />
        {!writing && cards.length > 0 && <p className="ow-cards">{cards.map((c) => <button key={c.name} type="button" onClick={() => toCard(idOf(c.name))}>{c.name}</button>)}</p>}
      </div>;
    })}
    {notes.length > 0 && !writing && <div className="ow-notes"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>On the way</button>{open && notes.map((n, i) => <p key={i}>{n.trim()}</p>)}</div>}
  </>;
}

const sinceOf = (at: number | string | null | undefined) => { const s = Math.floor((Date.now() - new Date(at ?? Date.now()).getTime()) / 1000); return s < 5 ? "" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`; };
function Working({ since }: { since: Chat["since"] }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  return <p className="ow-work"><span>Working {sinceOf(since)}</span><button type="button" onClick={() => void fetch("/api/copilot/cancel", { method: "POST" }).catch(() => {})}>Stop</button></p>;
}

/** The last exchange with Claude, in the open. With `card`, the last one about it: that stands beside the card. */
export function ClaudeWords({ chat, card, hidden, onAway }: { chat: Chat; card?: string; hidden: boolean; onAway: (away: boolean) => void }) {
  const all = useMemo(() => exchangesOf(chat.messages, card), [chat.messages, card]);
  const now = all.findLast((e) => !e.other) ?? all.at(-1), since = all.at(-1) !== now ? all.at(-1)?.other : undefined, newest = chat.messages.findLast((m) => m.from === "human");
  const mine = !newest || !otherWho(newest), here = mine && (!card || newest?.about?.id === card);
  const streaming = here ? chat.streaming : "", busy = here && Boolean(chat.doing || streaming);
  const [openedAt, setOpenedAt] = useState<string | null>(null), [kept, setKept] = useState<Record<string, { card?: string }>>({}) /* what was kept, and as which card; without one it failed */, more = all.length > (now ? 1 : 0), earlier = openedAt === now?.id;
  const ended = now?.said.at(-1);
  const beside = useMemo(() => [...(now?.said.map((m) => m.text) ?? []), ...blocksOf(streaming, chat.breaks).main].map((t) => read(t, true).beside).findLast(Boolean) ?? "", [now, streaming]);
  const first = useRef(now?.id);
  useEffect(() => { if (first.current !== now?.id) { first.current = now?.id; if (!document.getElementById("copilot-strip")?.dataset.terminal) unfold(); } }, [now?.id]); // a new question brings its answer into sight
  const narrow = useSmall() > 0;
  const box = useRef<HTMLDivElement>(null), at = useRef(busy); at.current = busy && !hidden;
  useEffect(() => { if (busy && !hidden) window.VoidField?.attend?.(() => { const r = box.current?.closest(".ow")?.getBoundingClientRect(); return r?.width ? { x: r.right - 24, y: r.top + 18 } : null; }, () => at.current); }, [busy && !hidden, now?.id]);
  // Heard once, when it is whole, and not word by word.
  const [heard, setHeard] = useState(""), was = useRef(ended?.id);
  useEffect(() => { if (ended && was.current !== ended.id) { was.current = ended.id; if (!hidden) setHeard(spoken(ended.text) || startOf(ended.text)); } }, [ended?.id]);
  if (!now && !busy) return card && narrow && !hidden ? <p className="ac-quiet">{chat.name} knows which card you mean. What do you want to say about it?</p> : null;
  const keep = async () => {
    const el = box.current!.closest(".ow")?.getBoundingClientRect(), c = window.VoidField!.camera(), id = ended!.id; // on a phone they stand on no place of the canvas: the card gets a free one
    const place = el && { x: Math.round((el.left - c.x) / c.z), y: Math.round((el.top - c.y) / c.z), w: Math.round(el.width) };
    const d = await fetch("/api/answer/keep", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: id, ...place }) }).then((r) => r.json()).catch(() => null);
    setKept((k) => ({ ...k, [id]: { card: d?.ok ? d.id : undefined } }));
  };
  const as = ended && kept[ended.id];
  if (as?.card && !narrow && !streaming && !busy) return <div role="status" className="ow-sr">It is a card now.</div>;
  const show = (e: Exchange, live = false, before?: Exchange) => <article key={e.id} className="ow-turn">
    {e.asked && (e.asked.text || e.other || e.asked.to) && <p className="ow-asked">{e.other && (before?.other !== e.other || before.said.length > 0) && <b className="vc-who">{e.other}</b>}{e.asked.to && <span className="vc-to">To {e.asked.to.title}</span>}{e.asked.text}</p>}
    <Along files={e.asked?.files} />
    {e.asked?.waits && <p className="ow-work" role="status">{keptFor(chat.name)}</p>}
    {e.said.map((m) => <Said key={m.id} text={m.text} breaks={m.breaks} />)}
    {live && streaming && <Said text={streaming} breaks={chat.breaks} writing />}
  </article>;
  return <>
    <Standing of={now?.id ?? "now"} beside={beside || card || ""} writing={busy} hidden={hidden} label={`${chat.name}'s answer`} onAway={onAway}
      foot={<footer className="ow-foot">
        {chat.stuck && here ? <p className="ow-work">{chat.stuck}</p> : busy && <Working since={chat.since} />}
        {!busy && ended && <div className="ow-tools">
          {as?.card ? <button type="button" onClick={() => toCard(as.card!)}>See the card</button> : <button type="button" title="It stays here as a card" onClick={() => void keep()}>Keep</button>}
          <button type="button" onClick={(e) => { const b = e.currentTarget; void navigator.clipboard?.writeText(ended.text).then(() => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1500); }); }}>Copy</button>
          {more && <button type="button" aria-expanded={earlier} onClick={() => setOpenedAt(earlier ? null : now!.id)}>{earlier ? "Only the last" : since ? `${since} asked, too` : "Earlier"}</button>}
          {as && !as.card && <span role="alert">That did not work.</span>}
        </div>}
      </footer>}>
      <div ref={box} className="ow-turns">
        {(earlier ? all : now ? [now] : []).map((e, i, its) => show(e, e === now, its[i - 1]))}
      </div>
    </Standing>
    <div role="status" className="ow-sr">{heard}</div>
  </>;
}
