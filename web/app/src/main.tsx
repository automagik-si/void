/**
 * The conversation (open-words.tsx), and the cards on the canvas. The canvas is kept by Void (bridge/canvas.mjs) and arrives as
 * `canvas` events; a reply that is still being written is drawn on top of it. `purposes.js` owns the window they
 * stand in: the camera, the dragging and the arrow. `copilot.js` owns the session, the input and the voice call; it publishes
 * `window.VoidChatState` and fires `void-chat` whenever that changes.
 */
import { JSONUIProvider, Renderer } from "@json-render/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Adding } from "./adding";
import { Forgetting } from "./forgetting";
import { Approvals } from "./approvals";
import type { Sent } from "./attached";
import { useAgents } from "./agent-log";
import { useWayBack } from "./back";
import { Computers } from "./computers";
import type { CrewHost } from "./crew";
import { Markdown } from "./markdown";
import { GuestLine } from "./guest-line";
import { Linked } from "./linked";
import { ClaudeWords } from "./open-words";
import { Preview, type PreviewOptions } from "./preview";
import { applyPatches, type Box, type Card, readReply, START, titleOf, type Layout, type Look, looker } from "./protocol";
import { Questions } from "./questions";
import { registry, reply } from "./registry";
import { Past } from "./past";
import { assign, type Assigned } from "./places";
import { poof } from "./poof";
import { Ground, Project } from "./project";
import { areaOf, column, formOf, isRead, needsYou, QUEUE, same, stack, type Form, type Places } from "./queue";
import { slopOf, useSmall, useWorld, wideOf } from "./small";
import { useSmallTop } from "./small-top";
import { drawsOf } from "./said";
import { asItIs } from "./facts";
import { liveOf, thingOf, watchThings } from "./things";
import { Unit, useOpenTab } from "./unit";
import type { Terminals } from "./tab-terminal";
import { Stand } from "./worker";
import { World } from "./world";

type Message = { id: string; from: "human" | "copilot"; author?: string; author_id?: string; text: string; breaks?: number[]; to?: { title: string }; about?: { id: string; title: string }; waits?: boolean; files?: Sent[] };
/** `head` stands above the words, `line` takes their place while the chat is small, `asks` stands below, and `files` in the line above what is typed. While it
 * works `doing` is one plain word; `stuck` says why it does not go on. A `guest` has the chat of this Void and no copilot; an
 * admin asks it something in a `talk` of their own. */
type ChatState = { host: HTMLElement; head: HTMLElement; line: HTMLElement; term: HTMLElement; asks: HTMLElement; files?: HTMLElement; name: string; color?: string; messages: Message[]; streaming: string; breaks?: number[]; doing: string; since?: number | null; stuck: string; renews?: boolean; guest?: boolean; talk?: string } | null;
/** `queue`: its number in the queue of work. `loose`: somebody took it out of there. */
type Stored = Card & { by?: { name?: string; color?: string } | null; queue?: number; project?: string; loose?: boolean };
type Placed = Box & { el: HTMLElement; title: string };
type Drawn = { x: number; y: number; h: number };
type Field = {
  world: HTMLElement;
  field: HTMLElement;
  viewport: HTMLElement;
  card(id: string): Placed | null;
  camera(): { x: number; y: number; z: number; flying: boolean };
  fly(to: { x: number; y: number; z: number }): void;
  setCard(id: string, card: Placed | null): void;
  setPlaces(all: Box[], queue: { x: number; y: number; w: number }): void; needs?(cards: string[]): void;
  enter(place: Box): void;
  drag(card: HTMLElement, head: HTMLElement, at: () => { x: number; y: number }, moveTo: (x: number, y: number) => void, save: () => void): void;
  deploy(id: string, writing: () => boolean): void;
  attend?(at: () => { x: number; y: number } | null, busy: () => boolean): void;
  mayFly(): boolean;
  build(id: string, pieces: HTMLElement[]): void;
  view(): Box | null;
  pan(dx: number, dy: number): void;
  read(id: string, atOnce?: boolean): void;
  visit(id: string): void;
  onChange(tell: () => void): () => void;
  show(look: Look): boolean;
  slide(id: string, node: HTMLElement, from: Drawn, to: Drawn): void;
  sliding(id: string): boolean;
  hold(ms: number): void;
  lean?(to: { x: number; y: number; k: number } | null): void;
  tow(id: string, from: { x: number; y: number }, to: { x: number; y: number }, done: () => void): { x: number; y: number } | null;
};
declare global { interface Window { VoidCopilot?: { forMe(): boolean; terminal?(on?: boolean): void; get(): { id?: string; status?: string; hc_id?: string } | null }; VoidChatState?: ChatState; VoidField?: Field; VoidWorkbench?: Terminals; VoidShips?: { tell(agents: Assigned[]): void; portrait(c: HTMLCanvasElement, color: string, aside?: boolean): Promise<boolean>; picture(color: string): Promise<string | null> }; VoidFace?: (at: HTMLElement, person: { name: string; picture?: string }) => void; VoidPurposes?: { boxes?: () => Box[]; crew?: CrewHost }; VoidMarkdown?: (el: HTMLElement, text: string | null) => void; VoidPreview?: (el: HTMLElement, text: string | null, options?: PreviewOptions) => void } }

const subscribe = (changed: () => void) => {
  addEventListener("void-chat", changed);
  return () => removeEventListener("void-chat", changed);
};
const actions = { reply: (params: Record<string, unknown>) => reply(String(params.text ?? "")) };

const LAYOUT_KEY = "void.chat.layout.3", OLD_LAYOUT_KEY = "void.chat.layout.2";
function savedLayout(): Layout {
  try {
    const old = JSON.parse(localStorage.getItem(OLD_LAYOUT_KEY) ?? "{}");
    if (old.chatHeight === 30) delete old.chatHeight; // it was the standard, and saved without anybody choosing it
    return { ...START.layout, ...old, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") };
  } catch { return START.layout; }
}

async function send(action: string, body: object): Promise<{ ok: boolean; card?: Stored }> {
  try { return await (await fetch(`/api/canvas/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(); } catch { return { ok: false }; }
}

/** What Void keeps on the canvas. `ready` is false until it was read once: what was there before is not drawn anew. */
type Kept = { cards: Stored[]; queue: Places | null; ready: boolean; revision: number };
let kept: Kept = { cards: [], queue: null, ready: false, revision: 0 };
let born = 0; // while the page still finds out what is there, nothing glides
const looks = new Set<(look: Look) => void>();
const keptChanged = new Set<() => void>();
const setKept = (next: Partial<Kept>) => { kept = { ...kept, ...next, revision: kept.revision + 1 }; keptChanged.forEach((f) => f()); };
async function load() {
  try {
    const d = await (await fetch("/api/canvas", { cache: "no-store" })).json();
    if (!d.ok) return;
    born ||= performance.now();
    setKept({ cards: d.cards, queue: d.queue ?? null, ready: true });
  } catch { /* the next connection reads it */ }
}
addEventListener("void-sse-event", (e) => {
  const d = (e as CustomEvent).detail;
  if (d?.type === "init") void load();
  if (d?.type !== "canvas") return;
  for (const id of d.removed as string[]) goes(kept.cards.find((c) => c.id === id));
  const cards = kept.cards.filter((c) => !d.removed.includes(c.id));
  for (const c of d.changed as Stored[]) {
    const i = cards.findIndex((o) => o.id === c.id);
    if (i >= 0 && d.towed?.includes(c.id)) towing.set(c.id, { x: cards[i].x, y: cards[i].y });
    if (i < 0) cards.push(c); else cards[i] = c;
  }
  if (d.changed.length || d.removed.length || d.queue) setKept({ cards, queue: d.queue ?? kept.queue });
  if (d.look) looks.forEach((f) => f(d.look));
});
void load();
const thingIn = ({ spec }: Card) => { const root = spec.elements[spec.root]; return root?.type === "Thing" ? thingOf(String(root.props?.id)) : null; };
/** A card whose report was read does not just vanish. `void-poof` tells who stands beside it. */
function goes(card?: Stored) {
  const thing = card && thingIn(card), node = thing && isRead(thing.data) && document.querySelector<HTMLElement>(`.va[data-id="${CSS.escape(card.id)}"]`);
  if (!node) return;
  const after = poof(node);
  window.VoidField?.hold(after);
  dispatchEvent(new CustomEvent("void-poof", { detail: { card: card.id, after } }));
}
/** Cards a copilot moved, with the place its ship still has to fetch them from. */
const towing = new Map<string, { x: number; y: number }>();
const useKept = () => useSyncExternalStore((f) => { keptChanged.add(f); return () => keptChanged.delete(f); }, () => kept);

/** The canvas with the reply being written on it. The reply stays drawn until Void has kept it. */
function useCanvas(streaming: string) {
  const base = useKept();
  const [held, setHeld] = useState({ text: "", revision: -1 });
  useEffect(() => {
    if (streaming) { setHeld({ text: streaming, revision: base.revision }); return; }
    const later = setTimeout(() => setHeld({ text: "", revision: -1 }), 4000);
    return () => clearTimeout(later);
  }, [streaming, base.revision]);
  const text = streaming || (held.revision === base.revision ? held.text : "");
  // New cards open where the person was looking when the reply began, and stay there while the view goes on.
  const start = useRef<{ writing: boolean; view: Box | null }>({ writing: false, view: null });
  if (Boolean(streaming) !== start.current.writing) start.current = { writing: Boolean(streaming), view: streaming ? window.VoidField?.view() ?? null : start.current.view };
  const drawn = useMemo(() => {
    const { cards, look, current } = applyPatches({ ...START, cards: base.cards }, drawsOf(text, Boolean(streaming)), [...(window.VoidPurposes?.boxes?.() ?? []), ...(base.queue?.projects ?? []).map(areaOf)], { view: start.current.view });
    return { cards: cards as Stored[], queue: base.queue, look, ready: base.ready, pen: streaming ? current : null };
  }, [text, base, streaming]);
  const chosen = streaming ? JSON.stringify(drawn.cards.filter((c) => !base.cards.some((b) => b.id === c.id)).map(({ id, x, y }) => ({ id, x, y }))) : "[]";
  useEffect(() => { for (const at of JSON.parse(chosen)) void send("place", at); }, [chosen]);
  return drawn;
}

type Standing = React.ComponentProps<typeof Stand>["value"];
/** What a card holds: on the canvas, and on a phone also at the top of its tab. */
const Holds = ({ card, writing = false, stand }: { card: Stored; writing?: boolean; stand: Standing }) => (
  <JSONUIProvider key={card.version} registry={registry} initialState={card.spec.state} handlers={actions}>
    <Stand value={stand}><Renderer spec={card.spec} registry={registry} loading={writing} /></Stand>
  </JSONUIProvider>
);
const classOf = (card: Stored) => `va vc${({ Card: " plain", Crew: " plain", FleetMap: " bare", Thing: " bare" } as Record<string, string>)[card.spec.elements[card.spec.root]?.type ?? ""] ?? ""}`;
const IN_TAB: Standing = { inTab: true };

/** `wide`: how wide it is on a small screen. There all stand in one column. */
type Place = { x?: number; y?: number; form?: Form; wide?: number; opened?: boolean; onOpen: (id: string | null) => void; onTall: (id: string, h: number) => void };
const CanvasCard = memo(function CanvasCard({ card, writing, fresh, x: toX = card.x, y: toY = card.y, form, wide, opened = false, onOpen, onTall }: { card: Stored; writing: boolean; fresh: boolean } & Place) {
  const el = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement>(null);
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const { x, y } = moved ?? { x: toX, y: toY }, small = Boolean(form) && form !== "whole" && !opened;
  const at = useRef({ x, y }); at.current = { x, y };
  const pen = useRef(writing); pen.current = writing;
  const title = card.title || titleOf(card.id, card.spec), w = wide || card.w;
  const field = window.VoidField!;

  useLayoutEffect(() => {
    const node = el.current!;
    const tell = () => field.setCard(card.id, { ...at.current, w, h: node.offsetHeight || card.h, el: node, title });
    tell();
    const size = new ResizeObserver(tell);
    size.observe(node);
    return () => size.disconnect();
  }, [card.id, w, x, y, title]);
  useEffect(() => () => field.setCard(card.id, null), [card.id]);
  useEffect(() => {
    field.drag(el.current!, head.current!, () => at.current, (nx, ny) => setMoved({ x: nx, y: ny }), () => {
      const to = { x: Math.round(at.current.x), y: Math.round(at.current.y) };
      void send("move", { id: card.id, ...to }).then((d) => { if (!d.ok || d.card?.queue !== undefined) setMoved(null); }); // in the queue it goes back to its place
    });
  }, [card.id]);
  // In the queue it glides to where it belongs, and grows or shrinks on the way. How tall it is says where the others go.
  const last = useRef<Drawn | null>(null), [, look] = useState(0);
  useLayoutEffect(() => {
    const node = el.current!, held = node.style.height;
    if (held) node.style.height = "";
    const to = { x, y, h: node.offsetHeight }, was = last.current;
    if (held) node.style.height = held;
    last.current = to;
    onTall(card.id, to.h);
    if ((form || wide || field.sliding(card.id)) && !moved && was && performance.now() - born > 2500 && (was.x !== x || was.y !== y || was.h !== to.h)) field.slide(card.id, node, was, to);
  });
  useEffect(() => {
    if (!form && !wide) return;
    const grown = new ResizeObserver(() => { if (!field.sliding(card.id) && el.current!.offsetHeight !== last.current?.h) flushSync(() => look((n) => n + 1)); });
    grown.observe(el.current!);
    return () => grown.disconnect();
  }, [card.id, Boolean(form || wide)]);
  // Void's word is final: once it has the new place, or another one, this stops insisting on its own.
  useLayoutEffect(() => {
    const from = towing.get(card.id);
    towing.delete(card.id);
    if (from || !el.current!.classList.contains("dragging")) setMoved(from && !wide ? field.tow(card.id, from, { x: card.x, y: card.y }, () => setMoved(null)) : null);
  }, [card.x, card.y, card.loose]);
  useLayoutEffect(() => { if (fresh && !form) field.deploy(card.id, () => pen.current); }, [card.id, card.version]);
  // A piece that was added to a card that stands here already: the ship brings it.
  const parts = () => new Set(el.current?.querySelectorAll(".va-body *"));
  const before = useRef({ spec: card.spec, parts: new Set<Element>() });
  if (before.current.spec !== card.spec) before.current = { spec: card.spec, parts: parts() };
  useLayoutEffect(() => {
    const had = before.current.parts;
    if (fresh || writing || !had.size) return;
    const added = [...parts()].filter((n) => !had.has(n) && had.has(n.parentElement!)) as HTMLElement[];
    if (added.length) field.build(card.id, added);
  }, [card.spec]);
  // Void keeps how tall it came out, so that nothing is put on top of it. Live numbers can make it grow long after it was drawn.
  useEffect(() => {
    const node = el.current;
    if (writing || !node || opened || wide) return; // opened for a look, or on a small screen: that is of this page alone
    let later = 0;
    const tell = () => {
      clearTimeout(later);
      later = window.setTimeout(() => { if (Math.abs(node.offsetHeight - card.h) >= 8) void send("measure", { id: card.id, h: node.offsetHeight }); }, 1500);
    };
    const grown = new ResizeObserver(tell);
    grown.observe(node);
    return () => { clearTimeout(later); grown.disconnect(); };
  }, [writing, card.id, card.version, card.h, form, opened, wide]);

  const pressed = useRef({ x: 0, y: 0 });
  const stand = useMemo(() => ({
    form: opened ? "whole" as const : form,
    open: () => onOpen(card.id),
    ...(opened && { close: () => onOpen(null) }),
    ...(card.loose && { back: () => void send("move", { id: card.id, back: true }) }),
  }), [form, opened, card.id, card.loose, onOpen]);

  return (
    <article ref={el} className={classOf(card)} data-id={card.id} data-form={form && (opened ? "opened" : form)} data-new={(fresh && Boolean(form)) || undefined} data-asks={Boolean(dataOf(card)?.ask) || undefined} aria-label={title}
      style={{ width: w, transform: `translate(${x}px, ${y}px)`, "--by": card.by?.color } as React.CSSProperties}>
      <header ref={head} className="va-head" tabIndex={0} title={`Press to ${small ? "open it" : "talk about it"}, drag to ${form ? "take it out of the queue" : "move it"}. With the keyboard: Enter and the arrow keys.`}
        onPointerDownCapture={(e) => { pressed.current = { x: e.clientX, y: e.clientY }; }}
        onClick={(e) => { if (small && !(e.target as Element).closest("button") && Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) < slopOf(e.nativeEvent)) onOpen(card.id); }}>
        <span className="va-title">{title}</span>
        <span className="va-at">{Math.round(x)}, {Math.round(y)}</span>
        {asking
          ? <span className="va-ask">Remove it for good? <button type="button" onClick={() => void send("remove", { id: card.id })}>Remove</button><button type="button" onClick={() => setAsking(false)}>Keep</button></span>
          : <button type="button" className="va-close" aria-label={`Remove ${title}`} onClick={() => setAsking(true)}>×</button>}
      </header>
      <div className="va-body">
        <Holds card={card} writing={writing} stand={stand} />
      </div>
      {!small && <GuestLine id={thingIn(card)?.id ?? ""} />}
    </article>
  );
});

function Canvas({ cards: all, queue, look, ready, pen }: ReturnType<typeof useCanvas>) {
  // A card that has only its name so far has nothing to show, and is not there yet.
  const cards = useMemo(() => all.filter((c) => c.spec.elements[c.spec.root]), [all]);
  // The versions this page has shown. A card that is new to it, or drawn again, is worth watching.
  const seen = useRef<Map<string, number> | null>(null);
  const before = seen.current;
  useEffect(() => { if (ready) seen.current = new Map(cards.map((c) => [c.id, c.version])); }, [cards, ready]);
  const [once] = useState(looker);
  const fly = (to: Look, from: "reply" | "void") => once(JSON.stringify(to), from, () => window.VoidCopilot?.forMe() !== false && window.VoidField?.show(to));
  const wanted = look ? JSON.stringify(look) : "";
  useEffect(() => { if (wanted) fly(JSON.parse(wanted), "reply"); }, [wanted]);
  useEffect(() => { const said = (to: Look) => fly(to, "void"); looks.add(said); return () => { looks.delete(said); }; }, []);
  // The queues: Void says the order and where each project is, this page knows how tall each card really is and says where it stands.
  const tall = useRef(new Map<string, number>()), [, again] = useState(0), [opened, onOpen] = useState<string | null>(null);
  const [onTall] = useState(() => (id: string, h: number) => { if (tall.current.get(id) !== h) { tall.current.set(id, h); again((n) => n + 1); } });
  const wide = useSmall();
  useWayBack(wide > 0 && opened !== null, () => onOpen(null));
  const boxOf = (c: Stored) => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: tall.current.get(c.id) ?? c.h });
  const line = cards.filter((c) => c.queue !== undefined).sort((a, b) => a.queue! - b.queue!);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  const own = line.map((c) => ({ ...boxOf(c), project: c.project })), loose = cards.filter((c) => c.queue === undefined).map(boxOf), from = queue ?? { x: 0, y: 0 };
  const inOne = wide ? column(own, from, loose) : null;
  const { spots, names } = inOne ?? stack(own, from, [...(window.VoidPurposes?.boxes?.() ?? []), ...loose]);
  // On a small screen a project's place is its heading.
  const places = JSON.stringify(wide ? names.map((p) => ({ x: p.x, y: p.y, w: wide, h: QUEUE.title })) : (queue?.projects ?? []).map(areaOf));
  useEffect(() => window.VoidField?.setPlaces(JSON.parse(places), { x: QUEUE.aside, y: 70, w: QUEUE.w }), [places]);
  const needs = JSON.stringify(line.filter((c) => { const data = dataOf(c); return data && needsYou(data); }).map((c) => c.id));
  useEffect(() => window.VoidField?.needs?.(JSON.parse(needs)), [needs]);
  useSmallTop(wide > 0);
  // On a small screen one that opens comes to the top, to be read from there. Closed again it is still what one sees.
  const lastOpened = useRef<string | null>(null);
  useEffect(() => { const id = opened ?? lastOpened.current; lastOpened.current = opened; if (wide && id) setTimeout(() => window.VoidField?.read(id), 60); /* once the others made room */ }, [opened]);
  const world = window.VoidField?.world;
  if (!world) return null;
  const placeOf = (c: Stored): Pick<Place, "x" | "y" | "form"> => {
    const spot = spots.get(c.id), data = spot && dataOf(c);
    if (!spot) return inOne?.loose.get(c.id) ?? {};
    return { x: spot.x, y: spot.y, form: formOf(spot.n, names.length === 1 || Boolean(data && needsYou(data)) || (wide > 0 && c === line[0])) };
  };
  return createPortal(
    <>
      {!wide && queue?.projects?.map((p) => <Ground key={p.name} {...p} />)}
      {names.map((p) => (
        <Project key={`${p.name.toLowerCase()} ${Boolean(wide)}`} {...p} wide={wide} all={line.filter((c) => same(c.project, p.name)).map((c) => dataOf(c) ?? {})} onMove={(to) => send("move", { project: p.name, ...to })} />
      ))}
      {cards.map((c) => {
        const place = placeOf(c);
        return <CanvasCard key={c.id} card={c} writing={c.id === pen} fresh={Boolean(before) && before!.get(c.id) !== c.version} {...place} wide={wide ? wideOf(c.w, wide, thingIn(c)?.data.fits_phone === true) : undefined} opened={c.id === opened && Boolean(place.form) && place.form !== "whole"} onOpen={onOpen} onTall={onTall} />;
      })}
      {queue && <Past at={inOne?.end ?? { x: queue.x, y: queue.y - 60 }} standing={cards.map((c) => thingIn(c)?.id)} />}
    </>, world);
}

/** The same cards in the world view of a phone (world.tsx): one at a time, whole. */
const WorldCard = memo(function WorldCard({ card, writing }: { card: Stored; writing: boolean }) {
  const title = card.title || titleOf(card.id, card.spec), wide = useSmall(), fits = thingIn(card)?.data.fits_phone === true, w = wideOf(card.w, wide, fits);
  const stand = useMemo((): Standing => ({ ...(card.queue !== undefined && { form: "whole" }), ...(card.loose && { back: () => void send("move", { id: card.id, back: true }) }) }), [card.queue === undefined, card.loose, card.id]);
  const talk = (e: React.MouseEvent) => { // a card of work does it by itself (worker.tsx)
    if (!(e.target as Element).closest("button, a, input, textarea, select, label, summary, video, audio, [role=button], .vt-card, .lp-screen") && getSelection()?.isCollapsed) dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { card: card.id } }));
  };
  return (
    <article className={classOf(card)} data-id={card.id} aria-label={title} style={{ width: w, ...(w > wide && { zoom: wide / w }) }} onClick={talk}>
      <header className="va-head"><span className="va-title">{title}</span></header>
      <div className="va-body"><Holds card={card} writing={writing} stand={stand} /></div>
      <GuestLine id={thingIn(card)?.id ?? ""} />
    </article>
  );
});
function WorldOf({ cards: all, queue, look, ready, pen, busy }: ReturnType<typeof useCanvas> & { busy: boolean }) {
  const [, again] = useState(0), [said, setSaid] = useState<Look | null>(null), [once] = useState(looker), [shown, setShown] = useState<string | null>(null);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  useEffect(() => { looks.add(setSaid); return () => { looks.delete(setSaid); }; }, []);
  const show = (to: Look | null, from: "reply" | "void") => { if (to && "card" in to && to.card) once(JSON.stringify(to), from, () => window.VoidCopilot?.forMe() !== false && setShown(to.card as string)); };
  useEffect(() => show(look, "reply"), [JSON.stringify(look)]);
  useEffect(() => show(said, "void"), [said]);
  const cards = all.filter((c) => c.spec.elements[c.spec.root]).map((c) => ({ ...c, title: c.title || titleOf(c.id, c.spec), data: dataOf(c), card: c }));
  return window.VoidField ? <World cards={cards} places={queue} ready={ready} busy={busy} shown={shown} thing={(c) => thingIn(c.card)?.id} draw={(c) => <WorldCard card={c.card} writing={c.id === pen} />} /> : null;
}

/** What a card says of itself, laid under what Void knows of it. */
const dataOf = (card: Stored) => { const thing = thingIn(card); return thing ? asItIs(thing.data, liveOf(thing.id)) : null; };

const placesOf = (cards: Stored[]) => cards.map((c) => ({ id: c.id, title: c.title || titleOf(c.id, c.spec), data: dataOf(c) ?? {} }));
/** What is made to be large has no room in a tab. */
const inTab = (card?: Stored) => card && (wideOf(card.w, 0, thingIn(card)?.data.fits_phone === true) === 0 ? <Holds card={card} stand={IN_TAB} /> : <p className="ac-quiet">{card.title || titleOf(card.id, card.spec)} is too wide to stand here, too. It is among the cards.</p>);

/** Tells the fleet (web/matrix/fleet.js) who is there and which card each agent works on. */
function Fleet({ cards, queue }: { cards: Stored[]; queue: Places | null }) {
  const { agents } = useAgents();
  const [, again] = useState(0);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  useEffect(() => {
    // An overseer's home is beside the name of its project (project.tsx), and the berth while that has no place. Void says which card it works on.
    window.VoidShips?.tell(assign(agents, placesOf(cards)).map((a) => {
      if (!a.leads) return a;
      const card = a.on ? cards.find((c) => thingIn(c)?.id === a.on) : undefined;
      return { ...a, card: card?.id ?? null, asks: card ? (dataOf(card)?.ask as { from?: unknown } | undefined)?.from === a.title : false, home: queue?.projects?.some((p) => same(p.name, a.leads)) };
    }));
  });
  return null;
}

/** Follow new words, unless the reader has scrolled up. Another conversation (`whose`) opens at its end. */
function useFollow(host: HTMLElement | undefined, body: React.RefObject<HTMLDivElement | null>, whose: string) {
  useEffect(() => {
    if (!host || !body.current) return;
    const find = (what: string) => body.current?.querySelector<HTMLElement>(what);
    let follow: boolean | null = null; // null: as the page begins, at its end, or at the card on top of it when nothing was said since
    let was = 0, tall = 0, begins = 0;
    // Only going up is the reader's doing: words that arrive fast also leave the end behind for a moment.
    const onScroll = () => {
      if (!host.scrollTop && find(".ow-card")) follow &&= false; // at the card, not at an end
      else if (host.scrollHeight - host.scrollTop - host.clientHeight < 60) follow = true;
      else if (host.scrollTop < was - 1 && host.scrollHeight >= tall) follow = false; // a new question makes the page short: nobody went up
      was = host.scrollTop; tall = host.scrollHeight;
    };
    const toEnd = () => {
      const card = find(".ow-card");
      if ((follow ?? (!card || Boolean(card.dataset.news))) && (!card || find(".ow-turn, .un-talk li"))) host.scrollTop = host.scrollHeight;
    };
    const onSent = () => { follow = true; toEnd(); }, onOpened = () => { if (!find(".ow-card")) return; follow = null; host.scrollTop = begins = 0; toEnd(); };
    // The keyboard takes half the page: the line on the card they write in stays in sight, or the question they are about to answer.
    const grown = new ResizeObserver(() => {
      const at = document.activeElement, line = at?.closest(".ow-card form");
      if (line) return line.scrollIntoView({ block: "nearest" });
      toEnd();
      if (at?.id === "cs-input" && host.scrollTop === begins) { find(".ow-card .vt-ask")?.scrollIntoView({ block: "nearest" }); begins = host.scrollTop; }
    });
    grown.observe(body.current);
    grown.observe(host);
    // What they open stays where they read it.
    const onOpen = (e: Event) => { if ((e.target as Element).closest('.ac-more[aria-expanded="false"]')) follow = false; };
    host.addEventListener("scroll", onScroll, { passive: true });
    host.addEventListener("click", onOpen, true);
    addEventListener("void-sent", onSent); addEventListener("void-chat-fold", onOpened);
    onOpened(); // not where the page before it stood
    toEnd();
    return () => { grown.disconnect(); host.removeEventListener("scroll", onScroll); host.removeEventListener("click", onOpen, true); removeEventListener("void-sent", onSent); removeEventListener("void-chat-fold", onOpened); };
  }, [host, body, whose]);
}

function App() {
  const chat = useSyncExternalStore(subscribe, () => window.VoidChatState ?? null);
  const body = useRef<HTMLDivElement>(null);
  const [start] = useState(() => ({ ...START, layout: savedLayout() }));
  useFollow(chat?.host, body, useOpenTab());

  const layout = useMemo(
    () => [...(chat?.messages ?? []).filter((m) => m.from === "copilot").map((m) => readReply(m.text).patches), chat?.streaming ? readReply(chat.streaming, true).patches : []]
      .reduce((s, patches) => applyPatches(s, patches.filter((p) => p.path.startsWith("/layout/"))), start).layout,
    [chat?.messages, chat?.streaming, start],
  );
  const canvas = useCanvas(chat?.streaming ?? ""), world = useWorld();

  useLayoutEffect(() => {
    const css = document.documentElement.style;
    css.setProperty("--chat-width", `${layout.chatWidth}px`);
    css.setProperty("--chat-text", `${layout.textSize}px`);
    css.setProperty("--chat-height", `${layout.chatHeight}vh`);
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* private window */ }
  }, [layout.chatWidth, layout.textSize, layout.chatHeight]);

  if (!chat) return null;
  const find = (id: string) => {
    const card = canvas.cards.find((c) => c.id === id);
    return card ? { id, title: card.title || titleOf(card.id, card.spec), data: dataOf(card) } : null;
  };
  return (
    <>
      {world ? <WorldOf {...canvas} busy={Boolean(chat?.doing || chat?.streaming)} /> : <Canvas {...canvas} />}
      <Fleet cards={canvas.cards} queue={canvas.queue} />
      {createPortal(
        <div ref={body} className="vc vc-chat">
          <Unit chat={chat} find={find} cards={() => placesOf(canvas.cards)} ready={canvas.ready} card={(id) => inTab(canvas.cards.find((c) => c.id === id))} claude={(card, hidden, onAway) => <ClaudeWords key={card ?? ""} chat={chat} card={card} hidden={hidden} onAway={onAway} />} />
        </div>,
        chat.host,
      )}
      <Approvals place={chat.asks} />
      <Computers place={chat.asks} />
      <Adding place={chat.asks} />
      <Forgetting place={chat.asks} />
      <Questions />
      <Linked cards={canvas.cards} ready={canvas.ready} />
    </>
  );
}

const mount = document.createElement("div");
document.body.append(mount);
createRoot(mount).render(<App />);

// The plain scripts beside this one draw agents' markdown with the chat's own renderer, and their previews with preview.tsx.
const drawn = new WeakMap<HTMLElement, Root>();
function drawIn(el: HTMLElement, what: React.ReactNode) {
  if (what === null) { drawn.get(el)?.unmount(); drawn.delete(el); return; } // The element is going away.
  const root = drawn.get(el) ?? createRoot(el);
  drawn.set(el, root);
  root.render(what);
}
window.VoidMarkdown = (el, text) => drawIn(el, text === null ? null : <Markdown text={text} />);
window.VoidPreview = (el, text, options) => drawIn(el, text === null ? null : <Preview text={text} {...options} />);
dispatchEvent(new Event("void-markdown"));
