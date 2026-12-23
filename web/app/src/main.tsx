/**
 * The conversation, and the cards on the canvas. The canvas is kept by Void (bridge/canvas.mjs) and arrives as
 * `canvas` events; a reply that is still being written is drawn on top of it. `purposes.js` owns the window they
 * stand in: the camera, the dragging and the arrow. `copilot.js` owns the session, the input and the voice call; it publishes
 * `window.VoidChatState` and fires `void-chat` whenever that changes.
 */
import { JSONUIProvider, Renderer } from "@json-render/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Approvals } from "./approvals";
import { useAgents } from "./agent-log";
import type { CrewHost } from "./crew";
import { Markdown } from "./markdown";
import { Preview, type PreviewOptions } from "./preview";
import { applyPatches, type Box, type Card, readReply, START, titleOf, type Layout, type Look, looker } from "./protocol";
import { registry, reply } from "./registry";
import { assign, type Assigned } from "./places";
import { thingOf, watchThings } from "./things";
import { turnsOf } from "./tabs";
import { Unit, useOpenTab } from "./unit";

type Message = { id: string; from: "human" | "copilot"; author?: string; text: string; to?: { title: string }; about?: { id: string; title: string } };
/** `head` stands above the words, `line` takes their place while the chat is small, `asks` stands below. While it
 * works `doing` is one plain word; `stuck` says why it does not go on. A `guest` has the chat of this Void and no copilot. */
type ChatState = { host: HTMLElement; head: HTMLElement; line: HTMLElement; asks: HTMLElement; name: string; color?: string; messages: Message[]; streaming: string; doing: string; stuck: string; guest?: boolean } | null;
type Stored = Card & { by?: { name?: string; color?: string } | null };
type Placed = Box & { el: HTMLElement; title: string };
type Field = {
  world: HTMLElement;
  field: HTMLElement;
  viewport: HTMLElement;
  card(id: string): Placed | null;
  camera(): { x: number; y: number; z: number };
  fly(to: { x: number; y: number; z: number }): void;
  setCard(id: string, card: Placed | null): void;
  drag(card: HTMLElement, head: HTMLElement, at: () => { x: number; y: number }, moveTo: (x: number, y: number) => void, save: () => void): void;
  deploy(id: string, writing: () => boolean): void;
  build(id: string, pieces: HTMLElement[]): void;
  view(): Box | null;
  pan(dx: number, dy: number): void;
  onChange(tell: () => void): () => void;
  show(look: Look): boolean;
  tow(id: string, from: { x: number; y: number }, to: { x: number; y: number }, done: () => void): { x: number; y: number } | null;
};
declare global { interface Window { VoidChatState?: ChatState; VoidField?: Field; VoidWorkbench?: { openTab(id: string): void }; openHcTerminal?(id: string, title: string): void; VoidShips?: { tell(agents: Assigned[]): void }; VoidPurposes?: { boxes?: () => Box[]; crew?: CrewHost }; VoidMarkdown?: (el: HTMLElement, text: string | null) => void; VoidPreview?: (el: HTMLElement, text: string | null, options?: PreviewOptions) => void } }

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

async function send(action: string, body: object) {
  try { return (await fetch(`/api/canvas/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).ok; } catch { return false; }
}

/** What Void keeps on the canvas. `ready` is false until it was read once: what was there before is not drawn anew. */
type Kept = { cards: Stored[]; ready: boolean; revision: number };
let kept: Kept = { cards: [], ready: false, revision: 0 };
const looks = new Set<(look: Look) => void>();
const keptChanged = new Set<() => void>();
const setKept = (next: Partial<Kept>) => { kept = { ...kept, ...next, revision: kept.revision + 1 }; keptChanged.forEach((f) => f()); };
async function load() {
  try {
    const d = await (await fetch("/api/canvas", { cache: "no-store" })).json();
    if (d.ok) setKept({ cards: d.cards, ready: true });
  } catch { /* the next connection reads it */ }
}
addEventListener("void-sse-event", (e) => {
  const d = (e as CustomEvent).detail;
  if (d?.type === "init") void load();
  if (d?.type !== "canvas") return;
  const cards = kept.cards.filter((c) => !d.removed.includes(c.id));
  for (const c of d.changed as Stored[]) {
    const i = cards.findIndex((o) => o.id === c.id);
    if (i >= 0 && d.towed?.includes(c.id)) towing.set(c.id, { x: cards[i].x, y: cards[i].y });
    if (i < 0) cards.push(c); else cards[i] = c;
  }
  if (d.changed.length || d.removed.length) setKept({ cards });
  if (d.look) looks.forEach((f) => f(d.look));
});
void load();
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
    const { cards, look, current } = applyPatches({ ...START, cards: base.cards }, readReply(text, Boolean(streaming)).patches, window.VoidPurposes?.boxes?.() ?? [], { view: start.current.view });
    return { cards: cards as Stored[], look, ready: base.ready, pen: streaming ? current : null };
  }, [text, base, streaming]);
  const chosen = streaming ? JSON.stringify(drawn.cards.filter((c) => !base.cards.some((b) => b.id === c.id)).map(({ id, x, y }) => ({ id, x, y }))) : "[]";
  useEffect(() => { for (const at of JSON.parse(chosen)) void send("place", at); }, [chosen]);
  return drawn;
}

const CanvasCard = memo(function CanvasCard({ card, writing, fresh }: { card: Stored; writing: boolean; fresh: boolean }) {
  const el = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement>(null);
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const { x, y } = moved ?? card;
  const at = useRef({ x, y }); at.current = { x, y };
  const pen = useRef(writing); pen.current = writing;
  const title = card.title || titleOf(card.id, card.spec);
  const field = window.VoidField!;

  useLayoutEffect(() => {
    const node = el.current!;
    const tell = () => field.setCard(card.id, { ...at.current, w: card.w, h: node.offsetHeight || card.h, el: node, title });
    tell();
    const size = new ResizeObserver(tell);
    size.observe(node);
    return () => size.disconnect();
  }, [card.id, card.w, x, y, title]);
  useEffect(() => () => field.setCard(card.id, null), [card.id]);
  useEffect(() => {
    field.drag(el.current!, head.current!, () => at.current, (nx, ny) => setMoved({ x: nx, y: ny }), () => {
      const to = { x: Math.round(at.current.x), y: Math.round(at.current.y) };
      void send("move", { id: card.id, ...to }).then((ok) => { if (!ok) setMoved(null); });
    });
  }, [card.id]);
  // Void's word is final: once it has the new place, or another one, this stops insisting on its own.
  useLayoutEffect(() => {
    const from = towing.get(card.id);
    towing.delete(card.id);
    setMoved(from ? field.tow(card.id, from, { x: card.x, y: card.y }, () => setMoved(null)) : null);
  }, [card.x, card.y]);
  useLayoutEffect(() => { if (fresh) field.deploy(card.id, () => pen.current); }, [card.id, card.version]);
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
    if (writing || !node) return;
    let later = 0;
    const tell = () => {
      clearTimeout(later);
      later = window.setTimeout(() => { if (Math.abs(node.offsetHeight - card.h) >= 8) void send("measure", { id: card.id, h: node.offsetHeight }); }, 1500);
    };
    const grown = new ResizeObserver(tell);
    grown.observe(node);
    return () => { clearTimeout(later); grown.disconnect(); };
  }, [writing, card.id, card.version, card.h]);

  return (
    <article ref={el} className={`va vc${({ Card: " plain", Crew: " plain", FleetMap: " bare", Thing: " bare" } as Record<string, string>)[card.spec.elements[card.spec.root]?.type ?? ""] ?? ""}`} data-id={card.id} aria-label={title}
      style={{ width: card.w, transform: `translate(${x}px, ${y}px)`, "--by": card.by?.color } as React.CSSProperties}>
      <header ref={head} className="va-head" tabIndex={0} title="Press to talk about it, drag to move it. With the keyboard: Enter and the arrow keys.">
        <span className="va-title">{title}</span>
        <span className="va-at">{Math.round(x)}, {Math.round(y)}</span>
        {asking
          ? <span className="va-ask">Remove it for good? <button type="button" onClick={() => void send("remove", { id: card.id })}>Remove</button><button type="button" onClick={() => setAsking(false)}>Keep</button></span>
          : <button type="button" className="va-close" aria-label={`Remove ${title}`} onClick={() => setAsking(true)}>×</button>}
      </header>
      <div className="va-body">
        <JSONUIProvider key={card.version} registry={registry} initialState={card.spec.state} handlers={actions}>
          <Renderer spec={card.spec} registry={registry} loading={writing} />
        </JSONUIProvider>
      </div>
    </article>
  );
});

function Canvas({ cards: all, look, ready, pen }: ReturnType<typeof useCanvas>) {
  // A card that has only its name so far has nothing to show, and is not there yet.
  const cards = useMemo(() => all.filter((c) => c.spec.elements[c.spec.root]), [all]);
  // The versions this page has shown. A card that is new to it, or drawn again, is worth watching.
  const seen = useRef<Map<string, number> | null>(null);
  const before = seen.current;
  useEffect(() => { if (ready) seen.current = new Map(cards.map((c) => [c.id, c.version])); }, [cards, ready]);
  const [once] = useState(looker);
  const fly = (to: Look, from: "reply" | "void") => once(JSON.stringify(to), from, () => window.VoidField?.show(to));
  const wanted = look ? JSON.stringify(look) : "";
  useEffect(() => { if (wanted) fly(JSON.parse(wanted), "reply"); }, [wanted]);
  useEffect(() => { const said = (to: Look) => fly(to, "void"); looks.add(said); return () => { looks.delete(said); }; }, []);
  const world = window.VoidField?.world;
  if (!world) return null;
  return createPortal(
    cards.map((c) => (
      <CanvasCard key={c.id} card={c} writing={c.id === pen} fresh={Boolean(before) && before!.get(c.id) !== c.version} />
    )), world);
}

const dataOf = ({ spec }: Stored) => { const root = spec.elements[spec.root], thing = root?.type === "Thing" ? thingOf(String(root.props?.id)) : null; return thing?.data ?? null; };

const placesOf = (cards: Stored[]) => cards.flatMap((c) => { const data = dataOf(c); return data ? [{ id: c.id, title: c.title || titleOf(c.id, c.spec), data }] : []; });

/** Tells the fleet (web/matrix/fleet.js) who is there and which card each agent works on. */
function Fleet({ cards }: { cards: Stored[] }) {
  const { agents } = useAgents();
  const [, again] = useState(0);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  useEffect(() => {
    window.VoidShips?.tell(assign(agents, placesOf(cards)));
  });
  return null;
}

const Line = memo(function Line({ from, author, text, to, about, streaming = false }: { from: string; author: string; text: string; to?: string; about?: string; streaming?: boolean }) {
  // What was written for one of the agents, or about a card, says so.
  if (from === "human") return <div className="vc-line human">{(to || about) && <span className="vc-to">{to ? `To ${to}` : `About ${about}`}</span>}{text}</div>;
  const { prose, patches } = readReply(text, streaming);
  const drawn = [...new Set(patches.filter((p) => (p.path === "/root" || p.path === "/card") && typeof p.value === "string").map((p) => String(p.value)))];
  if (!prose && !drawn.length) return null;
  return (
    <div className="vc-line copilot">
      <span className="vc-author">{author}</span>
      {prose && <Markdown text={prose} streaming={streaming} />}
      {!streaming && drawn.length > 0 && <Drawn ids={drawn} />}
    </div>
  );
});

/** Where a reply drew: a button per card that is still there. */
function Drawn({ ids }: { ids: string[] }) {
  const { cards } = useKept();
  const there = cards.filter((c) => ids.includes(c.id));
  if (!there.length) return null;
  return (
    <div className="vc-drawn">
      {there.map((c) => <button key={c.id} type="button" className="vc-drew" onClick={() => window.VoidField?.show({ card: c.id })}>{c.title || titleOf(c.id, c.spec)} <span>{c.x}, {c.y}</span></button>)}
    </div>
  );
}

/** Follow new words, unless the reader has scrolled up. Another conversation (`whose`) opens at its end. */
function useFollow(host: HTMLElement | undefined, body: React.RefObject<HTMLDivElement | null>, whose: string) {
  useEffect(() => {
    if (!host || !body.current) return;
    let follow = true;
    let was = 0;
    // Only going up is the reader's doing: words that arrive fast also leave the end behind for a moment.
    const onScroll = () => {
      if (host.scrollHeight - host.scrollTop - host.clientHeight < 60) follow = true;
      else if (host.scrollTop < was - 1) follow = false;
      was = host.scrollTop;
    };
    const toEnd = () => { if (follow) host.scrollTop = host.scrollHeight; };
    const grown = new ResizeObserver(toEnd);
    grown.observe(body.current);
    grown.observe(host);
    // What they open stays where they read it.
    const onOpen = (e: Event) => { if ((e.target as Element).closest('.ac-more[aria-expanded="false"]')) follow = false; };
    host.addEventListener("scroll", onScroll, { passive: true });
    host.addEventListener("click", onOpen, true);
    toEnd();
    return () => { grown.disconnect(); host.removeEventListener("scroll", onScroll); host.removeEventListener("click", onOpen, true); };
  }, [host, body, whose]);
}

/** The last exchange with Claude: what was asked last, and everything since. The rest is one press away. With `card`, only what was said about it. */
function ClaudeWords({ chat, card }: { chat: NonNullable<ChatState>; card?: string }) {
  const messages = card ? turnsOf(chat.messages, (m) => m.about?.id === card) : chat.messages;
  const writing = chat.streaming && (!card || chat.messages.findLast((m) => m.from === "human")?.about?.id === card);
  const asked = messages.findLastIndex((m) => m.from === "human");
  const first = asked < 0 ? Math.max(0, messages.length - 1) : asked;
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const now = messages[first]?.id ?? "";
  const all = openedAt === now && first > 0; // asking something new closes it again
  useLayoutEffect(() => { document.body.classList.toggle("chat-all", all); return () => document.body.classList.remove("chat-all"); }, [all]);
  if (card && !messages.length) return <p className="ac-quiet">{chat.name} knows which card you mean. What do you want to say about it?</p>;
  return (
    <>
      {first > 0 && (
        <button type="button" className="vc-earlier" aria-expanded={all} onClick={() => setOpenedAt(all ? null : now)}>{all ? "Only the last" : "Earlier"}</button>
      )}
      {messages.slice(all ? 0 : first).map((m) => <Line key={m.id} from={m.from} author={m.author || chat.name} text={m.text} to={m.to?.title} about={card ? undefined : m.about?.title} />)}
      {writing && <Line from="copilot" author={chat.name} text={chat.streaming} streaming />}
    </>
  );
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
  const canvas = useCanvas(chat?.streaming ?? "");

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
      <Canvas {...canvas} />
      <Fleet cards={canvas.cards} />
      {createPortal(
        <div ref={body} className="vc vc-chat">
          <Unit chat={chat} find={find} cards={() => placesOf(canvas.cards)} claude={(card) => <ClaudeWords chat={chat} card={card} />} />
        </div>,
        chat.host,
      )}
      <Approvals place={chat.asks} />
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
