/**
 * The one chat of the page. It stays where it is and talks to Claude; a press on a card opens a tab on it for that card's
 * agent, and the chat takes the agent's colour. copilot.js builds its field and its box, tabs.ts has the rules, fold.tsx
 * makes it small. The chat of this Void has a panel of its own (void-chat.tsx).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Talk } from "./agent-chat";
import { agentsNow, readAgents, useAgents, useLog } from "./agent-log";
import { takeAnswer } from "./answer";
import { arrived, Attached, hasFiles, pass, Stays, withFiles } from "./attach";
import type { Agent } from "./crew";
import { useWayBack } from "./back";
import { fold, OneLine, unfold, useFold, WayBack } from "./fold";
import { Picker, type Choice } from "./picker";
import { assign } from "./places";
import { slopOf, small as phone, useSmall } from "./small";
import { LeadWords } from "./lead";
import { bringWords, Standing } from "./open-words";
import { latestOf } from "./start-of";
import { readThread, ROOM_THREAD, say, threadWith, useRooms, watchRooms, type Actor, type Words } from "./rooms";
import { aimAt, allOf, CLAUDE, closeTab, keyOf, openOf, openTab, present, turnsOf, type Aim, type Asked, type Tabs } from "./tabs";
import { TabTerminal } from "./tab-terminal";
import { watchThings } from "./things";
import { callable, whoIsHere, type Here } from "./here";
import { Drawer, NAME, RoomTalk, useRead } from "./void-chat";

// ---- Whom it is for ----
/** `seen`: for each tab, the last thing in it that was in front of the person. `terms`: the terminal that a tab shows in place of its words. `room`: the panel of the Void chat is open. `left`: what is not here any more, and where its words are. */
type State = { tabs: Tabs; terms: Record<string, string>; room: boolean | null; seen: Record<string, string>; failed: string; left: string };
const KEPT = "void.tabs", DRAFT = "void.draft:", SENDING = "void.sending:";
const saved = (): Partial<State> => { try { return JSON.parse(sessionStorage.getItem(KEPT) ?? "{}"); } catch { return {}; } };
const FIRST: State = { tabs: { list: [], at: keyOf(CLAUDE) }, terms: {}, room: null, seen: {}, failed: "", left: "" };
let state: State = { ...FIRST, ...saved(), ...(phone.matches && { room: null }), failed: "", left: "" }; // a phone begins at the cards
const watchers = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  const { failed: _, left: __, ...rest } = state;
  try { sessionStorage.setItem(KEPT, JSON.stringify(rest)); } catch { /* private window */ }
  watchers.forEach((f) => f());
}
const useUnit = () => useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => state);
export const useOpenTab = () => useUnit().tabs.at;

const field = () => document.getElementById("cs-input") as HTMLTextAreaElement | null;
const draftOf = (key: string) => { try { return sessionStorage.getItem(DRAFT + key) ?? ""; } catch { return ""; } };
function keep(key: string, words: string) {
  try { if (words) sessionStorage.setItem(DRAFT + key, words); else sessionStorage.removeItem(DRAFT + key); } catch { /* private window */ }
}
function write(words: string) {
  const input = field();
  if (!input || input.value === words) return;
  input.value = words;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
addEventListener("input", (e) => { if (e.target === field()) { keep(state.tabs.at, field()!.value); if (state.failed || state.left) set({ failed: "", left: "" }); } });

const guest = () => Boolean(window.VoidChatState?.guest);
/** Whom an admin asks in Claude's place: the owner's copilot, in a talk of their own. The agents they only watch. */
const talk = () => window.VoidChatState?.talk;
/** Changes the tabs. Half-written words stay with those they are for, also when their tab closes. */
function turn(tabs: Tabs) {
  const before = state.tabs.at, input = field(), moved = tabs.at !== before;
  if (input && moved) keep(before, input.value);
  const terms = Object.fromEntries(Object.entries(state.terms).filter(([key]) => tabs.list.some((a) => keyOf(a) === key)));
  set({ tabs, terms, ...(moved && { failed: "", left: "" }) });
  if (!moved) return;
  dispatchEvent(new Event("void-aim")); // dictation belongs to whom it was begun for
  if (input) { input.value = draftOf(tabs.at); input.dispatchEvent(new Event("input", { bubbles: true })); }
}
const toField = () => { if (!matchMedia("(pointer: coarse)").matches) field()?.focus({ preventScroll: true }); };
/** Opens somebody's tab, or goes to it. `typing`: the person goes on in the field. */
export function go(aim: Aim, typing = true) {
  gone.delete(keyOf(aim));
  turn(openTab(state.tabs, aim));
  if (phone.matches && state.room) set({ room: false }); // there one place at a time
  unfold();
  if (typing) toField();
}
export const home = () => go(CLAUDE);
/** Puts a terminal in the place of a tab's words; without one the words are back. */
export function show(key: string, name?: string) {
  const { [key]: _, ...terms } = state.terms;
  set({ terms: name ? { ...terms, [key]: name } : terms });
  dispatchEvent(new Event("void-terminal"));
}
function close(key: string) { turn(closeTab(state.tabs, key)); toField(); }
export const showRoom = (room: boolean) => set({ room });

/** Tabs that closed because what they were for is not here any more. */
const gone = new Set<string>();
/** What was half written there goes on to Claude, with the name of what it was about. */
function hand(aim: Aim, words: string, typing = false) {
  const from = keyOf(aim), to = keyOf(CLAUDE), files = hasFiles(from), here = state.tabs.at === to, name = "title" in aim ? aim.title : aim.card!.title;
  keep(from, "");
  if (!words.trim() && !files) return "";
  pass(from, to);
  const had = here ? field()?.value ?? "" : draftOf(to), its = `About “${name}”: ${words}`, all = (typing ? [had, its] : [its, had]).filter(Boolean).join(" "); // what they are writing stays last, at the cursor
  keep(to, all);
  if (here) write(all);
  return ` What you had begun about it is ${here ? "here now" : "in the first tab now"}, for ${window.VoidChatState?.name ?? "Claude"}.`;
}
/** Closes the tabs of what is not here any more. `seen`: the open one is in front of the person, who is told. */
function sweep(cards: Parameters<typeof present>[1], agents: Agent[] | null, seen: boolean, done: Set<string>) {
  const { tabs } = state, { at } = tabs, now = present(tabs, cards, agents);
  if (now.tabs === tabs) return;
  const were = now.gone.map((aim) => {
    const open = keyOf(aim) === at, card = "card" in aim && aim.card?.id;
    return { aim, open, words: [open ? field()?.value : draftOf(keyOf(aim)), card && takeAnswer(card)].filter(Boolean).join(" ") };
  });
  turn(now.tabs);
  const told = were.flatMap(({ aim, open, words }) => {
    gone.add(keyOf(aim));
    const where = hand(aim, words, open), card = "card" in aim ? aim.card?.id : undefined;
    return where || (open && seen && !(card && done.has(card))) ? `“${"title" in aim ? aim.title : aim.card!.title}” is not here any more.${where}` : [];
  });
  if (told.length) set({ left: told.join(" ") });
}

async function post(aim: Aim, text: string, files: string[] = []): Promise<{ ok: boolean; gone?: string[] }> {
  if (aim.to === "person") return { ok: await say(threadWith(aim.id), text) };
  const asked = talk();
  if (asked) {
    if (aim.to === "agent") throw new Error("Only the owner writes to it.");
    return { ok: await say(threadWith(asked), text) };
  }
  const whom = aim.to === "agent" ? { agent: aim.id } : { card: aim.card?.id };
  const r = await fetch("/api/copilot/message", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, ...whom, ...(files.length && { files }) }), signal: AbortSignal.timeout(files.length ? 90_000 : 15_000) }); // the bridge waits a minute for files
  const d = await r.json();
  if (!d.ok && d.message && !d.gone) throw new Error(d.message);
  if (d.ok && aim.to === "agent") void readAgents();
  return d;
}
const lines = new Map<string, Promise<unknown>>(); // to each tab one thing after the other: words do not overtake files
/** Sends the words to the open tab, `along` with the files that stand above them. When that fails they are back in the field, or wait in that tab. */
async function deliver(text: string, along = false) {
  const aim = openOf(state.tabs), key = keyOf(aim), onWay = `${SENDING}${Date.now()}:${key}`;
  try { sessionStorage.setItem(onWay, text); } catch { /* private window */ }
  dispatchEvent(new Event("void-sent"));
  const before = lines.get(key), mine = along && hasFiles(key) ? withFiles(key, text, async (ids) => { await before; return post(aim, text, ids); }) : (async () => { await before; return post(aim, text); })();
  lines.set(key, mine.catch(() => {}));
  try {
    if ((await mine).ok) return;
    throw new Error("It was not sent. Try again.");
  } catch (err) {
    if (gone.has(key)) { const where = hand(aim, text); return set({ failed: "", left: `It was not sent.${where}` }); }
    const why = err instanceof Error && err.name === "Error" ? err.message : "Void does not answer. Your words are still here.";
    const here = state.tabs.at === key;
    // In front of what was begun since.
    if (here) write([text, field()?.value].filter(Boolean).join(" ")); else keep(key, [text, draftOf(key)].filter(Boolean).join(" "));
    if (here && !(err instanceof Stays)) set({ failed: why });
  } finally { try { sessionStorage.removeItem(onWay); } catch { /* private window */ } }
}
/** Words that were on their way when the page went away: nobody saw whether they arrived, so they wait to be sent. */
try {
  for (const key of Object.keys(sessionStorage).filter((k) => k.startsWith(SENDING)).sort()) {
    const to = key.slice(SENDING.length).replace(/^\d+:/, "");
    keep(to, [draftOf(to), sessionStorage.getItem(key)].filter(Boolean).join(" "));
    sessionStorage.removeItem(key);
    if (to === state.tabs.at) state = { ...state, failed: "This may not have gone out. Your words are still here." };
  }
} catch { /* private window */ }
declare global { interface Window { VoidUnit?: { aim: () => Aim; atHome: () => boolean; go: typeof go; home: typeof home; terminal: () => string | undefined; watch(card: { id: string; title: string }, name: string): void; deliver: typeof deliver; files(): boolean; draft(aim: Aim, words?: string): string } } }
window.VoidUnit = {
  aim: () => openOf(state.tabs), atHome: () => state.tabs.at === keyOf(CLAUDE), go, home, deliver, files: () => hasFiles(state.tabs.at),
  terminal: () => state.terms[state.tabs.at],
  /** Opens the tab of who works on a card, with what they do in a terminal. */
  watch(card, name) {
    const aim = aimAt(card, { agent: name }, agentsNow());
    go(aim, false);
    show(keyOf(aim), name);
  },
  /** What waits unsent for somebody; with `words` it is written there first. */
  draft(aim, words) {
    const key = keyOf(aim), here = key === state.tabs.at;
    if (words !== undefined) { keep(key, words); if (here) write(words); }
    return here ? field()?.value ?? "" : draftOf(key);
  },
};
watchRooms();

/** What is kept in this browser tab belongs to whoever was signed in. Somebody else who signs in here starts with nothing. */
const OF = "void.tabs.of";
function mine() {
  const me = window.VoidViewer?.()?.id;
  if (!me) return;
  try {
    const before = sessionStorage.getItem(OF);
    sessionStorage.setItem(OF, me);
    if (!before || before === me) return;
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(DRAFT) || key.startsWith(SENDING) || key === KEPT) sessionStorage.removeItem(key);
  } catch { return; /* private window: nothing is kept */ }
  state = FIRST;
  location.reload();
}
addEventListener("matrix-viewer-ready", mine);
mine();

// ---- A press on a card ----
const CONTROLS = "button, a, input, textarea, select, label, summary, video, audio, [role=button], [contenteditable], .lp-screen, .va-ask";
type Pressed = { id: string; title: string; data: Record<string, unknown> | null };

/** The card answers once, in the colour the chat takes, so that it is clear which one they are connected to. */
function pulse(card: string, color?: string) {
  const el = window.VoidField?.card(card)?.el, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el?.animate([{ outline: `2px solid ${color ?? "var(--space-accent)"}`, outlineOffset: "0px" }, { outline: "2px solid transparent", outlineOffset: still ? "0px" : "9px" }], { duration: 520, easing: "ease-out" });
}
function usePresses(find: (id: string) => Pressed | null, agents: Agent[]) {
  const now = useRef({ find, agents }); now.current = { find, agents };
  useEffect(() => {
    const world = window.VoidField?.viewport;
    if (!world) return;
    let down = { x: 0, y: 0, behind: false };
    const press = (id: string | null | undefined, named?: string | null) => {
      const { agents, find } = now.current, card = id ? find(id) : null, one = card ? undefined : agents.find((a) => a.id === named);
      if (guest() || !(card || one)) return false;
      const aim: Aim = card ? aimAt({ id: card.id, title: card.title }, named === undefined ? card.data : { agent: named }, agents) : { to: "agent", id: one!.id, title: one!.title };
      if (talk() && aim.to === "claude") return false; // their talk has no part for each card
      go(aim);
      return true;
    };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, behind: Boolean((e.target as Element).closest('.va:is([data-form="short"], [data-form="line"])')) }; };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      // A click that the canvas took hold of names the canvas, not the card under it. One from inside a face has no place.
      const from = e.target as Element, target = from.closest(".va") || !e.detail ? from : document.elementFromPoint(e.clientX, e.clientY);
      if (!target || target.closest(CONTROLS) || (from !== e.currentTarget && from.closest(CONTROLS)) || (e.detail && Math.hypot(e.clientX - down.x, e.clientY - down.y) > slopOf(e)) || !getSelection()?.isCollapsed) return;
      if (phone.matches && down.behind) return; // there a press on a short card shows it, and the chat would cover it
      press(target.closest<HTMLElement>(".va")?.dataset.id);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && (e.target as Element).matches(".va-head")) { e.preventDefault(); press((e.target as Element).closest<HTMLElement>(".va")?.dataset.id); } };
    // A card that says itself whom it is about (worker.tsx), or a ship, which may have no card (web/matrix/fleet.js).
    const onAttach = (e: Event) => { const { card, agent } = (e as CustomEvent).detail ?? {}; if (press(card, agent)) e.preventDefault(); };
    world.addEventListener("pointerdown", onDown, true);
    world.addEventListener("click", onClick);
    world.addEventListener("keydown", onKey);
    addEventListener("void-attach", onAttach);
    return () => { world.removeEventListener("pointerdown", onDown, true); world.removeEventListener("click", onClick); world.removeEventListener("keydown", onKey); removeEventListener("void-attach", onAttach); };
  }, []);
}
/** A press on Claude's ship goes to Claude's tab. There, the next one shows its numbers, as ever. */
function useShip() {
  useEffect(() => {
    const onShip = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.(".dk-ship") || state.tabs.at === keyOf(CLAUDE)) return;
      e.stopPropagation();
      home();
    };
    addEventListener("click", onShip, true);
    return () => removeEventListener("click", onShip, true);
  }, []);
}

// ---- The tabs ----
/** What a tab says about itself: `color` is what the whole chat takes, `dot` only the tab's own point; `mark` changes when somebody wrote in it, `line` is how the last words begin. */
type Shown = { aim: Aim; open?: () => void; key: string; name: string; color?: string; dot?: string; mark: string; doing: string; line: string; sign?: "new" | "done" | "failed" };
const ENDED: Record<string, string> = { done: "finished", failed: "stopped" };

const ROOM = "room";
function TabRow({ tabs, at, small, onBack }: { tabs: Shown[]; at: string; small: boolean; onBack?: () => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { row.current?.querySelector(".un-tab[data-open]")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [at, tabs.length, small]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to !== undefined) { (tabs[to]!.open ?? (() => go(tabs[to]!.aim, false)))(); row.current?.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus(); }
    else if (e.key === "Delete" && stays(tabs[i]!)) return;
    else if (e.key === "Delete") close(tabs[i]!.key);
    else return;
    e.preventDefault();
  };
  const stays = (t: Shown) => t.key === keyOf(CLAUDE) || t.key === ROOM;
  const all = (
    <div ref={row} className="un-tabs" role="tablist" aria-label="Who you talk to" onWheel={(e) => { if (!e.deltaX) row.current!.scrollLeft += e.deltaY; }}>
      {tabs.map((t, i) => {
        const says = t.sign === "new" ? "something new" : ENDED[t.sign ?? ""];
        return (
          <div key={t.key} role="presentation" className="un-tab" data-open={t.key === at || undefined} style={{ "--who": t.color ?? t.dot ?? "var(--space-accent)" } as React.CSSProperties}
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); /* no scrolling cross */ }}
            onAuxClick={(e) => { if (e.button === 1 && !stays(t)) close(t.key); }}>
            <button type="button" role="tab" id={`un-tab-${at === ROOM ? "room-" : ""}${i}`} aria-selected={t.key === at} aria-controls={t.key === ROOM ? "void-room" : "cs-sky-chat"} tabIndex={t.key === at ? 0 : -1} title={t.name}
              aria-label={says ? `${t.name}, ${says}` : t.name} onClick={t.open ?? (() => go(t.aim))} onKeyDown={(e) => onKey(e, i)}>
              <i data-sign={t.sign} aria-hidden="true">{{ new: "", done: "✓", failed: "!" }[t.sign ?? "new"]}</i><span>{t.name}</span>
            </button>
            {!stays(t) && <button type="button" className="un-close" tabIndex={-1} aria-label={`Close ${t.name}`} title="Close" onClick={() => close(t.key)}>×</button>}
          </div>
        );
      })}
    </div>
  );
  return onBack ? <div className="un-places"><WayBack onBack={onBack} />{all}</div> : all;
}

/** `carded`: its card stands above, with what it does now. */
function AgentWords({ agent, id, title, carded }: { agent?: Agent; id: string; title: string; carded: boolean }) {
  const log = useLog(id, agent?.news ?? "");
  return <div className="ac un-talk"><Talk log={log} name={title} color={agent?.color} state={agent?.state} now={carded ? undefined : agent?.now} /></div>;
}

type Chat = NonNullable<Window["VoidChatState"]>;
/** Claude's own tab has the answers that no card's tab has. That words were passed on to an agent is no answer. */
function shownOf(aim: Aim, tabs: Tabs, chat: Chat, agents: Agent[], threads: Map<string, Words[]>): Omit<Shown, "sign"> {
  const key = keyOf(aim);
  if (aim.to === "claude" && chat.talk) {
    const last = threads.get(threadWith(chat.talk))?.findLast((m) => m.sender_id === chat.talk);
    return { aim, key, name: chat.name, dot: chat.color, mark: last?.id ?? "", doing: "", line: last?.text ?? "" };
  }
  if (aim.to === "claude") {
    const cards = tabs.list.flatMap((a) => (a.to === "claude" && a.card ? [a.card.id] : [])), { card } = aim;
    const last = turnsOf(chat.messages, (m) => (card ? m.about?.id === card.id : !m.to && !cards.includes(m.about?.id ?? "")), !card).findLast((m) => m.from === "copilot");
    return { aim, key, name: aim.card?.title ?? chat.name, dot: card ? undefined : chat.color, mark: last?.id ?? "", doing: !card || chat.messages.findLast((m) => m.from === "human")?.about?.id === card.id ? chat.stuck || latestOf(chat.streaming) || chat.doing : "", line: last?.text ?? "" };
  }
  if (aim.to === "person") {
    const last = threads.get(threadWith(aim.id))?.findLast((m) => m.sender_id === aim.id);
    return { aim, key, name: aim.title, mark: last?.id ?? "", doing: "", line: last?.text ?? "" };
  }
  const agent = agents.find((a) => a.id === aim.id), said = agent?.now ?? agent?.report ?? "";
  return { aim, key, name: agent?.title ?? aim.title, color: agent?.color, mark: said, doing: "", line: said || ENDED[agent?.state ?? ""] || "" };
}

/** Whom @ can mean: agents at work, then those that ended, then the others in this Void. */
function whoIs({ query }: Asked, at: string, chat: Chat, agents: Agent[], actors: Actor[], cards: ReturnType<Parameters<typeof Unit>[0]["cards"]>): Choice[] {
  const pick = (aim: Aim, more: Partial<Choice>): Choice => ({ key: keyOf(aim), name: "", note: "", ...more, face: { name: more.name ?? "", color: more.color, ship: true, ...more.face }, choose: (rest) => { write(""); go(aim); if (rest) write([draftOf(keyOf(aim)), rest].filter(Boolean).join(" ")); } });
  const placed = assign(agents, cards).sort((a, b) => Number(Boolean(a.ended_at)) - Number(Boolean(b.ended_at)) || a.title.localeCompare(b.title));
  return [
    ...(at === keyOf(CLAUDE) ? [] : [pick(CLAUDE, { name: chat.name, color: chat.color })]),
    ...placed.map((a): Choice => {
      const card = cards.find((c) => c.id === a.card);
      const one = pick({ to: "agent", id: a.id, title: a.title, ...(card && { card: { id: card.id, title: card.title } }) }, { name: a.title, color: a.color, note: a.leads ? `leads ${a.leads}` : ENDED[a.state] ?? "at work" });
      return { ...one, choose: (rest, ask) => { one.choose(rest, ask); if (card) window.VoidField?.show({ card: card.id }); } };
    }),
    ...actors.filter((a) => !agents.some((g) => g.id === a.id) && a.id !== window.VoidViewer?.()?.id && !/^copilot-/.test(a.id)).map((a) => pick({ to: "person", id: a.id, title: a.name }, { name: a.name, color: a.color, note: a.kind === "human" ? "person" : "agent", face: { name: a.name, color: a.color, picture: a.picture, ship: a.kind !== "human" } })),
  ].filter((c) => c.name.toLowerCase().includes(query));
}

/** Claude's own terminal has the place of the words (copilot.js). */
const useTerminalOn = () => useSyncExternalStore((f) => { const o = new MutationObserver(f); o.observe(document.body, { attributeFilter: ["class"] }); return () => o.disconnect(); }, () => document.body.classList.contains("chat-terminal"));

/** The time, again each minute while `on`: an overseer that stays silent is away without any news. */
function useMinute(on: boolean) {
  const [, again] = useState(0);
  useEffect(() => { if (!on) return; const t = setInterval(() => again((n) => n + 1), 60_000); return () => clearInterval(t); }, [on]);
  return Date.now();
}

/** Everything in the chat that changes with whom it is for. `claude` draws what was said with Claude, about a card or not. */
/** `ready`: it is known which cards there are. `card` draws one as its tab shows it on a phone. */
export function Unit({ chat, find, cards, ready, card: draw, claude }: { chat: Chat; find: (id: string) => Pressed | null; cards: () => { id: string; title: string; data: Record<string, unknown> }[]; ready: boolean; card: (id: string) => React.ReactNode; claude: (card: string | undefined, hidden: boolean, onAway: (away: boolean) => void) => React.ReactNode }) {
  const { tabs, terms, room, seen, failed, left } = useUnit(), terminal = chat.guest ? undefined : terms[tabs.at];
  const { agents, known: knows } = useAgents();
  const rooms = useRooms();
  const box = chat.host.parentElement;
  const { small, inside } = useFold(box), [away, setAway] = useState(false);
  // Claude's words and those of agents stand on the canvas. A talk with a person, an admin's with Claude, too, is a small panel.
  const aim = openOf(tabs), person = aim.to === "person" ? aim.id : null, words = !chat.guest && !person && !(chat.talk && aim.to === "claude");
  const all = allOf(tabs).filter((a) => (chat.guest ? a.to === "person" : !(chat.talk && a.to === "claude" && a.card))).map((a): Shown => {
    const shown = shownOf(a, tabs, chat, agents, rooms.threads), known = seen[shown.key];
    const state = a.to === "agent" && agents.find((g) => g.id === a.id)?.state;
    return { ...shown, sign: known !== undefined && known !== shown.mark ? "new" : state === "done" || state === "failed" ? state : undefined };
  });
  const open = all.find((t) => t.key === tabs.at);
  // On a phone the chat is one place at a time over the whole screen: the shared chat is one of its tabs, and one way leads back to the cards.
  const narrow = useSmall() > 0, inRoom = room ?? Boolean(chat.guest), said = rooms.threads.get(ROOM_THREAD) ?? [], unread = useRead(said, inRoom);
  const leave = () => { if (inRoom) showRoom(false); fold(); };
  const shared: Shown = { aim: CLAUDE, open: () => showRoom(true), key: ROOM, name: NAME, mark: "", doing: "", line: "", sign: unread ? "new" : undefined };
  const places = narrow ? [...all.slice(0, chat.guest ? 0 : 1), shared, ...all.slice(chat.guest ? 0 : 1)] : all;
  useWayBack(narrow && (inRoom || !small), leave);
  const about = !chat.talk && aim.to === "claude" && aim.card, lead = aim.to === "agent" && agents.find((a) => a.id === aim.id && a.leads);
  const now = useMinute(agents.some((a) => a.leads));
  const here = whoIsHere({ me: window.VoidViewer?.()?.id, actors: rooms.actors, agents, now,
    copilot: chat.guest ? null : { id: window.VoidCopilot?.get()?.id, name: chat.name, color: chat.color, connected: window.VoidCopilot?.get()?.status === "connected", busy: Boolean(chat.doing || chat.streaming), stuck: Boolean(chat.stuck) } });
  const me = window.VoidViewer?.(), calls = callable({ here, actors: rooms.actors, me: me?.id, owner: me?.role === "owner" });
  const ended = agents.filter((a) => !here.some((w) => w.key === `agent ${a.id}`)).map((a): Here => ({ key: `agent ${a.id}`, names: [a.title, a.id], name: a.title, color: a.color, ship: true, word: "", says: "", here: true, aim: { to: "agent", id: a.id, title: a.title } }));
  const known = [...here, ...calls.filter((w) => !here.includes(w)), ...ended];
  const terminalOn = useTerminalOn();
  const label = `Talk to ${about ? `${chat.name} about ${about.title}` : open?.name ?? chat.name}…`;

  const takes = !chat.guest && !chat.talk && aim.to !== "person"; // whoever may write to it may send it files
  useEffect(() => arrived(chat.messages.flatMap((m) => m.files ?? [])), [chat.messages]);
  usePresses(find, agents);
  useShip();
  // A link may name somebody to talk to (`?dm=`). It counts once.
  useEffect(() => {
    const url = new URL(location.href), who = rooms.actors.find((a) => a.id === url.searchParams.get("dm")), me = window.VoidViewer?.()?.id;
    if (!who || !me) return;
    url.searchParams.delete("dm");
    history.replaceState(history.state, "", url);
    if (who.id !== me) go({ to: "person", id: who.id, title: who.name });
  }, [rooms.actors]);
  const other = person ?? (aim.to === "claude" ? chat.talk : undefined);
  useEffect(() => { if (other) void readThread(threadWith(other)); }, [other]);
  const [, again] = useState(0), done = useRef(new Set<string>());
  useEffect(() => watchThings(() => again((n) => n + 1)), []); // which card an agent works on may change
  useEffect(() => { if (!chat.guest) sweep(ready ? cards() : null, knows ? agents : null, !small, done.current); });
  // The person said yes to it: on a phone they see it go, and what comes next.
  useEffect(() => {
    const onPoof = (e: Event) => { const { card } = (e as CustomEvent).detail, at = openOf(state.tabs); done.current.add(card); if (phone.matches && "card" in at && at.card?.id === card) fold(); };
    addEventListener("void-poof", onPoof);
    return () => removeEventListener("void-poof", onPoof);
  }, []);
  useEffect(() => {
    const now = Object.fromEntries(all.filter((t) => seen[t.key] === undefined || (t.key === tabs.at && !small && seen[t.key] !== t.mark)).map((t) => [t.key, t.mark]));
    if (Object.keys(now).length) set({ seen: { ...seen, ...now } });
  });
  const card = "card" in aim ? aim.card?.id : undefined;
  // On a phone the card itself is the top of its tab. One that is opened again begins there, or at what was said since.
  const page = narrow && !small && !terminal ? card ?? (aim.to === "agent" && !lead ? assign(agents, cards()).find((a) => a.id === aim.id)?.card : null) : null, face = page ? draw(page) : null;
  const begun = useRef({ as: "", news: false }), as = `${tabs.at} ${small}`;
  if (begun.current.as !== as) begun.current = { as, news: open?.sign === "new" };
  const was = useRef(tabs.at);
  useEffect(() => { if (was.current !== tabs.at && card) pulse(card, open?.color); was.current = tabs.at; }, [tabs.at]);
  // The field is built again now and then (copilot.js): it says whom it is for, and has their words, each time.
  useLayoutEffect(() => {
    if (!box) return;
    box.toggleAttribute("data-open-words", words && !narrow); // on a phone the chat is a page of its own, and they stand in it
    box.toggleAttribute("data-away", words && !narrow && away && !small);
    box.dataset.to = chat.guest && aim.to !== "person" ? "nobody" : about ? "card" : chat.talk && aim.to === "agent" ? "watched" : aim.to;
    if (open?.color) box.style.setProperty("--who", open.color); else box.style.removeProperty("--who");
    chat.host.setAttribute("role", "tabpanel");
    const input = field();
    if (!input) return;
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    if (!input.value) write(draftOf(tabs.at));
  });

  return (
    <>
    <div style={{ display: "contents" }} {...inside}>
      {createPortal(<>{(places.length > 1 || (chat.guest && all.length > 0)) && <TabRow tabs={places} at={tabs.at} small={small} onBack={narrow ? leave : undefined} />}{failed && <p className="un-failed" role="alert">{failed}</p>}{left && <p className="un-left" role="status">{left}</p>}
        <Picker input={field()} find={(ask) => ask.sign === "@" ? whoIs(ask, tabs.at, chat, agents, rooms.actors, cards())
          : rooms.title.toLowerCase().includes(ask.query) ? [{ key: "room", name: rooms.title, note: "the Void chat, everybody reads it", choose: (rest) => { write(rest); showRoom(true); } }] : []} /></>, chat.head)}
      {chat.files && <Attached place={chat.files} to={takes ? tabs.at : null} name={open?.name ?? chat.name} onNone={() => { if (!chat.guest && !chat.talk) set({ failed: "Files can go to Claude and to agents, not to people." }); }} />}
      {terminal && <TabTerminal key={tabs.at + terminal} place={chat.term} name={terminal} title={open?.name ?? ""} agent={agents.find((a) => a.id === terminal)} onBack={() => { show(tabs.at); toField(); }} />}
      {face && <section key={`card ${page}`} className="ow-card" data-id={page} data-news={begun.current.news || undefined}>{face}</section>}
      {aim.to === "claude" && chat.talk ? <RoomTalk words={rooms.threads.get(threadWith(chat.talk)) ?? []} quiet="Ask it something. It answers here, apart from what it talks about with its owner." />
        : aim.to === "claude" ? claude(aim.card?.id, small || Boolean(chat.guest) || Boolean(terminalOn), setAway)
        : aim.to === "agent" ? <Standing of={tabs.at} beside={aim.card?.id ?? aim.id} writing={false} hidden={small || Boolean(terminal)} label={`What ${open?.name ?? aim.title} says`} stick onAway={setAway}>
          {lead ? <LeadWords key={aim.id} agent={lead} /> : <AgentWords key={aim.id} agent={agents.find((a) => a.id === aim.id)} id={aim.id} title={open?.name ?? aim.title} carded={Boolean(face)} />}
          {chat.talk && !lead && <p className="ac-quiet">Only the owner writes to it. You can ask {chat.name}.</p>}
        </Standing>
        : <RoomTalk words={rooms.threads.get(threadWith(aim.id)) ?? []} quiet={`Nothing said yet between you and ${aim.title}.`} />}
      <OneLine place={chat.line} doing={open?.doing ?? ""} text={open?.line ?? ""} more={small && open?.sign === "new"} onOpen={away ? bringWords : undefined} />
    </div>
    <Drawer words={said} open={inRoom} who={here} calls={calls} known={known} places={narrow ? <TabRow tabs={places} at={ROOM} small={!inRoom} onBack={leave} /> : undefined} />
    </>
  );
}
