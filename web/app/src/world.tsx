/**
 * Void on a phone as a world to walk through: one card in front, the projects side by side as the home screens of a phone are, the
 * cards of one below each other, and with two fingers all of it from far away. The browser itself moves the pages, so they stay on the
 * finger whatever the page is busy with; this file says what stands where, and which one is in front. What the ship says is matter.ts.
 * main.tsx draws the cards: the same ones, with the same faces. Whoever wants the list of cards back gets it (web/matrix/phone-app.js).
 */
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAgents } from "./agent-log";
import { useWayBack } from "./back";
import { ClaudeShip, sendShip, still, type Heard } from "./claude-ship";
import { fold, unfold } from "./fold";
import { LeadShip } from "./lead";
import { matterOf, roomsOf, tell, type Piece, type Room } from "./matter";
import { Past } from "./past";
import { assign, type Assigned } from "./places";
import { countOf, needsYou, same, type Places } from "./queue";
import { useSmallTop } from "./small-top";
import { liveOf } from "./things";
import { useFar } from "./world-far";
import { WorldMap } from "./world-map";

const THUMB = 4000; // ms since a finger was here: before that nothing moves by itself
type Left = { room: string; at: number; n: number; w: number; h: number; done: boolean };
type Spot = { card: string; d: number }; // the card in front in a place, and how far down in it one reads

const quiet = (card: string) => { const given = (liveOf(card) as { answer?: { state?: string } } | undefined)?.answer; return Boolean(given && given.state !== "not sent"); };
const pageIn = (list: HTMLElement) => ([...list.children] as HTMLElement[]).findLast((p) => p.offsetTop <= list.scrollTop + list.clientHeight * 0.45);

export function World<T extends Piece>({ cards, places, ready, busy, shown, thing, draw }: { cards: T[]; places: Places | null; ready: boolean; busy: boolean; shown: string | null; thing: (card: T) => string | undefined; draw: (card: T) => React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null), row = useRef<HTMLDivElement>(null), [, again] = useReducer((n: number) => n + 1, 0);
  const [here, setHere] = useState<{ room: string; card: string | null }>({ room: "", card: null });
  const spots = useRef(new Map<string, Spot>()), left = useRef(new Map<string, Left>()), last = useRef(new Map<string, Left>()), moving = useRef(false), goal = useRef<HTMLElement | null>(null), hands = useRef({ at: 0, down: false, ever: false }), born = useRef(0);
  const { agents } = useAgents();
  useSmallTop(true);

  // ---- What stands where. A card that goes while one looks at it leaves its place empty until one goes on ----
  const now = new Set(cards.map((c) => c.id));
  if (ready && here.card && !now.has(here.card) && !left.current.has(here.card) && last.current.has(here.card)) left.current.set(here.card, last.current.get(here.card)!);
  const rooms: Room<T | (Piece & { left: Left })>[] = roomsOf(cards, places?.projects ?? []);
  for (const [id, was] of left.current) {
    if (now.has(id)) { left.current.delete(id); continue; } // it is back
    let room = rooms.find((r) => r.name === was.room);
    if (!room) rooms.splice(was.at, 0, (room = { name: was.room, hue: places?.projects?.find((p) => p.name === was.room)?.hue, cards: [] }));
    room.cards.splice(was.n, 0, { id, title: "", data: null, x: 0, y: 0, left: was });
  }
  const line = cards.filter((c) => c.queue !== undefined).sort((a, b) => a.queue! - b.queue!), first = line[0] ?? rooms[0]?.cards[0];
  useLayoutEffect(() => {
    last.current = new Map(rooms.flatMap((r, at) => r.cards.map((c, n) => { const stand = pageOf(c.id)?.querySelector<HTMLElement>(".pw-stand"); return [c.id, { room: r.name, at, n, w: stand?.offsetWidth ?? 0, h: stand?.offsetHeight ?? 0, done: false }] as const; })));
  });

  // ---- Where one is ----
  const pageOf = (id: string) => row.current?.querySelector<HTMLElement>(`.pw-page[data-card="${CSS.escape(id)}"]`) ?? null;
  const where = () => {
    const all = row.current!, room = all.children[Math.round(all.scrollLeft / (all.clientWidth || 1))] as HTMLElement | undefined, list = room?.querySelector<HTMLElement>(".pw-room") ?? undefined;
    return { room: room?.dataset.room ?? "", list, page: list && pageIn(list) };
  };
  const look = () => { const { room, page } = where(), card = page?.dataset.card ?? null; setHere((h) => (h.room === room && h.card === card ? h : { room, card })); };
  /** Remembers it, once all stands still. */
  const hold = () => {
    const { room, list, page } = where();
    if (list && page) spots.current.set(room, { card: page.dataset.card!, d: list.scrollTop - page.offsetTop });
    for (const [id] of left.current) if (id !== page?.dataset.card) { left.current.delete(id); again(); }
  };
  /** Whatever came, went or grew: what one reads stays where it is. */
  const keep = () => {
    const all = row.current;
    if (!all || moving.current || far.at() > 0) return;
    const fresh = !hands.current.ever && first && performance.now() - born.current < 4000; // the page is still finding out what there is
    if (fresh) return go(first.id, true);
    const mine = (here.card && pageOf(here.card)?.closest<HTMLElement>(".pw-place")?.dataset.room) || here.room;
    if (mine !== here.room && spots.current.get(here.room)?.card === here.card) spots.current.set(mine, spots.current.get(here.room)!); // it belongs to another project now: one goes along
    for (const room of all.children as HTMLCollectionOf<HTMLElement>) {
      const list = room.querySelector<HTMLElement>(".pw-room"), spot = spots.current.get(room.dataset.room!), page = spot && list?.querySelector<HTMLElement>(`:scope > [data-card="${CSS.escape(spot.card)}"]`);
      if (!list) continue;
      const form = list.querySelector("form:focus-within");
      if (form && spot && page) { form.scrollIntoView({ block: "nearest" }); spot.d = list.scrollTop - page.offsetTop; continue; } // the keyboard takes half the page: what one writes and its button stay in sight
      const to = page ? page.offsetTop + Math.min(spot.d, Math.max(0, page.offsetHeight - list.clientHeight)) : 0;
      if (Math.abs(list.scrollTop - to) > 1) list.scrollTop = to;
      if (room.dataset.room === mine && Math.abs(all.scrollLeft - room.offsetLeft) > 1) all.scrollLeft = room.offsetLeft;
    }
    look();
  };
  /** Takes the person to a card. `led`: Claude's ship flies there, too, and taps it. */
  const go = (id: string, atOnce = false, led = false) => {
    const page = pageOf(id), all = row.current!, list = page?.parentElement, room = page?.closest<HTMLElement>(".pw-place");
    if (!page || !list || !room) return;
    const quick = atOnce || still.matches || document.hidden || far.at() > 0, behavior = quick ? "instant" : "smooth", beside = Math.abs(all.scrollLeft - room.offsetLeft) > 1;
    const moves = beside || Math.abs(list.scrollTop - page.offsetTop) > 1;
    spots.current.set(room.dataset.room!, { card: id, d: 0 });
    moving.current = !quick && moves;
    goal.current = !quick && beside ? room : null;
    list.scrollTo({ top: page.offsetTop, behavior: beside ? "instant" : behavior });
    if (beside) {
      const way = room.offsetLeft - all.scrollLeft;
      if (Math.abs(way) > all.clientWidth * 1.5) all.scrollLeft = room.offsetLeft - Math.sign(way) * all.clientWidth; // from however far: one page goes by, not ten
      all.scrollTo({ left: room.offsetLeft, behavior });
    }
    if (quick) { look(); far.into(room.dataset.room!); }
    if (!led) return;
    // To its lower edge, or as low as it can be seen: so it is on nothing that one reads.
    const stand = page.querySelector<HTMLElement>(".pw-stand")!, low = Math.min(stand.offsetTop + stand.offsetHeight, list.clientHeight - 26);
    void sendShip({ x: stand.offsetLeft + 58, y: list.getBoundingClientRect().top + low }, () => { stand.classList.remove("pw-lit"); void stand.offsetWidth; stand.classList.add("pw-lit"); });
  };
  const far = useFar(box, row, () => here.room, (name) => { const room = [...row.current!.children].find((r) => (r as HTMLElement).dataset.room === name) as HTMLElement | undefined; if (room) { row.current!.scrollLeft = room.offsetLeft; look(); hold(); } });
  useWayBack(far.settled, () => far.go(0));

  const does = useRef({ go, keep, look, hold }); does.current = { go, keep, look, hold };
  useLayoutEffect(() => { if (ready) born.current ||= performance.now(); keep(); });
  useEffect(() => {
    const all = row.current!, size = new ResizeObserver(() => {
      for (const page of all.querySelectorAll<HTMLElement>(".pw-page")) { // a small card floats in the middle; the next one waits at the lower edge until its page comes (world.css)
        const stand = page.firstElementChild as HTMLElement, free = `${stand.offsetTop}px`;
        if (page.style.getPropertyValue("--free") !== free) page.style.setProperty("--free", free);
        page.toggleAttribute("data-tall", page.offsetHeight > page.parentElement!.clientHeight + 40);
      }
      does.current.keep();
    });
    const watched = new Set<Element>(), watch = () => { for (const e of [all, ...all.querySelectorAll(".pw-stand")]) if (!watched.has(e)) { watched.add(e); size.observe(e); } };
    const seen = new MutationObserver(watch);
    seen.observe(all, { subtree: true, childList: true });
    watch();
    let frame = 0, stirred = 0;
    const ours = (e: Event) => e.target === all || (e.target as Element).classList.contains("pw-room");
    const onScroll = (e: Event) => { if (!ours(e)) return; moving.current = true; stirred = performance.now(); frame ||= requestAnimationFrame(() => { frame = 0; does.current.look(); }); };
    const rests = () => {
      if (hands.current.down || (goal.current?.isConnected && Math.abs(all.scrollLeft - goal.current.offsetLeft) > 1)) return; // or only the first part of a far way is done
      goal.current = null; moving.current = false; does.current.look(); does.current.hold();
    };
    const onEnd = (e: Event) => { if (ours(e)) rests(); };
    const onHand = (e: TouchEvent) => {
      hands.current = { at: performance.now(), down: e.touches.length > 0, ever: true };
      goal.current = null;
      if (!hands.current.down) setTimeout(() => { if (performance.now() - stirred > 200) rests(); }, 260); // it was only held still: no end is told then
    };
    all.addEventListener("scroll", onScroll, { capture: true, passive: true });
    all.addEventListener("scrollend", onEnd, true);
    for (const type of ["touchstart", "touchend", "touchcancel"] as const) all.addEventListener(type, onHand, { capture: true, passive: true });
    return () => { size.disconnect(); seen.disconnect(); cancelAnimationFrame(frame); all.removeEventListener("scroll", onScroll, true); all.removeEventListener("scrollend", onEnd, true); for (const type of ["touchstart", "touchend", "touchcancel"] as const) all.removeEventListener(type, onHand, true); };
  }, []);

  // ---- What matters, and what the ship does about it ----
  const [points, setPoints] = useState<string | null>(null), talking = useTalking(), at = here.card;
  const own = window.VoidChatState, matter = matterOf({ line, at, answered: (id) => quiet(thing(cards.find((c) => c.id === id)!) ?? ""), shown: points ? cards.find((c) => c.id === points) : null, name: own?.name });
  const roomAt = (id?: string | null) => rooms.findIndex((r) => r.cards.some((c) => c.id === id)), looks = matter.to ? Math.sign(roomAt(matter.to) - rooms.findIndex((r) => r.name === here.room)) : 0;
  const [heard, setHeard] = useState<Heard>(""), [asked, setAsked] = useState(false);
  useEffect(() => { if (!busy) setAsked(false); }, [busy]); // whoever just asked for something wants to see that it is being done
  const speech = heard ? { says: "I am listening", why: heard === "on" ? "Let go to send it" : "Let go to keep it in the field", needs: true } : matter;
  const words = JSON.stringify([speech, asked]), known = ready && line.every((c) => c.data);
  useEffect(() => { tell(known || heard ? { ...speech, first: Boolean(heard) || (matter.needs && !asked), go: () => { if (matter.to) does.current.go(matter.to, false, true); } } : null); }, [words, known]);
  useEffect(() => () => tell(null), []);
  useEffect(() => { if (points && points === at) setPoints(null); }, [points, at]);
  /** Claude shows a card: its ship leads there, unless somebody reads, writes or moves now. Then the line says it, and it waits. */
  const free = () => !talking && !hands.current.down && performance.now() - hands.current.at > THUMB && !document.activeElement?.matches("input, textarea");
  useEffect(() => { if (shown) setPoints(shown); }, [shown]);
  useEffect(() => { if (points && !talking && now.has(points) && free()) does.current.go(points, false, true); }, [points, talking]);

  // Yes was said to a card: it goes into the void, and the ship leads to what matters next.
  const next = useRef<(from: string) => string | undefined>(() => undefined);
  next.current = (from) => {
    if (matter.needs && matter.to) return matter.to;
    const beside = rooms.find((r) => r.cards.some((c) => c.id === from))?.cards ?? [], i = beside.findIndex((c) => c.id === from);
    return (beside[i + 1] ?? beside[i - 1])?.id;
  };
  useEffect(() => {
    const onPoof = (e: Event) => {
      const { card, after } = (e as CustomEvent<{ card: string; after: number }>).detail, was = last.current.get(card);
      if (!was) return;
      left.current.set(card, { ...was, done: true });
      setTimeout(() => {
        if (where().page?.dataset.card !== card) { left.current.delete(card); return again(); }
        const to = next.current(card);
        if (to) does.current.go(to, false, true);
      }, after + 90);
    };
    addEventListener("void-poof", onPoof);
    // What leads to a card elsewhere on the page comes here (open-words.tsx, unit.tsx, phone-app.js).
    const F = window.VoidField!, before = { read: F.read, show: F.show, enter: F.enter };
    F.read = (id, atOnce) => { if (atOnce) hands.current.ever = true; does.current.go(id, atOnce, !atOnce); };
    F.show = ({ card }) => { if (card) setPoints(card); return Boolean(card); };
    F.enter = () => {};
    return () => { removeEventListener("void-poof", onPoof); Object.assign(F, before); };
  }, []);
  useEffect(() => { document.body.classList.toggle("off-front", Boolean(first && at && at !== first.id)); }, [first?.id, at]); // phone-app.js: whoever comes back soon finds the same card

  const crew = assign(agents, cards.flatMap((c) => (c.data ? [{ id: c.id, data: c.data }] : []))), n = rooms.length, asks = cards.map((c) => (c.data?.ask as { from?: unknown } | undefined)?.from);
  const shipsOf = (room: Room) => crew.filter((a) => (a.leads ? same(a.leads, room.name) : !a.ended_at && room.cards.some((c) => c.id === a.card)));
  return createPortal(
    <div ref={box} className="pw" style={{ "--n": n } as React.CSSProperties}>
      <div ref={row} className="pw-row" inert={far.settled}>
        {rooms.map((room, i) => {
          const all = room.cards.flatMap((c) => (c.data ? [c.data] : [])), leads = agents.filter((a) => a.leads && same(a.leads, room.name));
          return (
            <section key={room.name} className="pw-place" data-room={room.name} data-bare={room.hue === undefined || undefined} style={{ "--hue": room.hue } as React.CSSProperties} aria-label={`${room.name}, ${i + 1} of ${n}`}>
              <i className="pw-light" />
              <header>
                <button type="button" className="pw-name" aria-label={`${room.name}. ${countOf(all)}. Show all projects`} onClick={() => far.go(1)}><h2>{room.name}</h2></button>
                {leads.map((a) => <LeadShip key={a.id} agent={a} asks={asks.includes(a.title)} />)}
              </header>
              <ol className="pw-room">
                {room.cards.map((c) => (
                  <li key={c.id} className="pw-page" data-card={c.id}>
                    <div className="pw-stand" style={"left" in c ? { width: c.left.w, height: c.left.h } : undefined}>{"left" in c ? <p className="pw-gone" role="status">{c.left.done ? "Done, and gone." : "This is not here any more."}</p> : draw(c)}</div>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>
      {n > 1 && <div className="pw-dots" aria-hidden="true">{rooms.map((r) => <i key={r.name} data-needs={r.cards.some((c) => c.data && needsYou(c.data)) || undefined} style={{ "--hue": r.hue } as React.CSSProperties} data-bare={r.hue === undefined || undefined} />)}<b /></div>}
      <WorldMap rooms={rooms} at={here.room} shipsOf={shipsOf} open={far.settled} onEnter={(name) => far.enter(name)} foot={places && <Past at={{ x: 0, y: 0 }} standing={cards.map(thing)} />} />
      {ready && !cards.length && <p className="pw-empty">It is empty here, and calm.</p>}
      <ClaudeShip looks={looks} works={busy} onHeard={setHeard} onSent={() => setAsked(true)} hidden={!own || Boolean(own.guest)} onPress={unfold} />
    </div>, window.VoidField!.field);
}

const headOf = (box?: Element | null) => { const r = box?.querySelector("h2")?.getBoundingClientRect(); return r?.height ? r : null; };
/** A card and its talk are one: from where it floats it goes up to the head of its page (`.ow-card`, unit.tsx), and comes back from there. Any other talk comes in from below. */
let up: { id: string; way: string } | null = null;
function glide(small: boolean) {
  const chat = document.getElementById("copilot-strip")!, page = chat.querySelector<HTMLElement>(".ow-card"), id = small ? up?.id : page?.dataset.id;
  const card = id ? document.querySelector(`.pw-page[data-card="${CSS.escape(id)}"] .pw-stand`) : null, from = headOf(card), to = headOf(page), there = from && from.left >= 0 && from.right <= innerWidth;
  const go = (what: Element, a: string, b: string) => { if (!still.matches) what.animate([{ translate: a }, { translate: b }], { duration: 280, easing: "cubic-bezier(.2, .8, .2, 1)" }); };
  if (small) { if (up && there) go(card!, up.way, "0 0"); up = null; return; }
  if (!still.matches) chat.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
  up = there && to && to.top > 0 ? { id: id!, way: `${to.left - from.left}px ${to.top - from.top}px` } : null;
  if (!up) return go(chat, "0 28px", "0 0");
  go(page!, up.way.replace(/-?[\d.]+/g, (n) => `${-n}`), "0 0"); // both go the same way, so one sees one card
  go(card!, "0 0", up.way);
}

/** The chat has the whole screen. */
function useTalking() {
  const [on, setOn] = useState(false);
  useEffect(() => { const f = (e: Event) => {
    const { small } = (e as CustomEvent<{ small: boolean }>).detail;
    setOn(!small);
    requestAnimationFrame(() => glide(small));
    if (small && window.VoidUnit?.atHome() === false) queueMicrotask(() => { window.VoidUnit!.home(); fold(); }); // the field beside Claude's ship is for Claude
  }; addEventListener("void-chat-fold", f); return () => removeEventListener("void-chat-fold", f); }, []);
  return on;
}
