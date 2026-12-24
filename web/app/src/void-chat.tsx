/** The chat of this Void, for everybody in it: a panel at the side, behind a small handle that says how much is new. */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useStick } from "./agent-chat";
import { callsIn } from "./called";
import { CALLED, type Here } from "./here";
import { PlainMarkdown, type Marks } from "./markdown";
import { Picker } from "./picker";
import { keptFor } from "./question";
import { newSince, ROOM_THREAD, say, tellWriting, useRooms, type Words } from "./rooms";
import { useSmall } from "./small";
import { showRoom } from "./unit";
import { Avatar, Busy, type Face } from "./avatar";
import { talk, WhoIsHere } from "./who";

const today = (ms: number) => new Date(ms).toDateString() === new Date().toDateString();
const when = (ms: number) => new Date(ms).toLocaleString([], { ...(today(ms) ? {} : { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit" });
const SENT: Record<string, string> = { pending: "on its way", queued: "on its way", unconfirmed: "maybe not delivered", waiting: "waits until it is read", delivered: "delivered", timeout: "no answer yet", failed: "not delivered" };

const Known = createContext<Here[]>([]);
/** A name that is called with @, in its color. A press opens the talk with them. */
function Called({ "data-who": key, children }: Parameters<Marks["Draw"]>[0]) {
  const w = useContext(Known).find((k) => k.key === key), style = { "--who": w?.color } as React.CSSProperties;
  return w?.aim ? <button type="button" className="rm-call" style={style} title={`Talk to ${w.name}`} onClick={() => talk(w.aim)}>{children}</button> : <b className="rm-call" style={style}>{children}</b>;
}
/** The words are still to be read by those it calls who are away: people as Void keeps it, an overseer while it has not read them. */
const waitsFor = (m: Words, known: Here[]) => {
  const called = callsIn(m.text, known).flatMap((c) => c.who);
  return [...new Set(called.filter((w) => !w.here && (w.aim?.to === "person" ? m.away?.includes(w.aim.id) : w.leads ? m.delivery === "waiting" : w.aim?.to === "claude" && !m.delivery)).map((w) => w.name))];
};
const callsMe = (m: Words, known: Here[]) => { const me = window.VoidViewer?.()?.id; return callsIn(m.text, known).some((c) => c.who.some((w) => w.key === me)); };
const receipt = (m: Words, known: Here[]) => { const names = waitsFor(m, known); return names.length ? `${new Intl.ListFormat("en").format(names)} ${names.length > 1 ? "read" : "reads"} it when back` : m.delivery === "held" ? keptFor(known.find((k) => k.key === "claude")?.name) : SENT[m.delivery ?? ""]; };

const PAUSE = 10 * 60_000;
/** Somebody else goes on, or the same one after a while. */
const begins = (m: Words, before?: Words) => !before || before.sender_id !== m.sender_id || m.ts - before.ts > PAUSE;
/** Those who write in the room now, and the copilot or an overseer that was called there, has not answered and is at work. */
function busyIn(words: Words[], known: Here[], writing: Map<string, number>) {
  const works = known.filter((w) => {
    if (w.word !== "working" || !(w.leads || w.aim?.to === "claude")) return false;
    const call = words.findLast((m) => callsIn(m.text, known).some((c) => c.who.includes(w)));
    return call && Date.now() - call.ts < CALLED && !words.some((m) => m.ts > call.ts && w.names.includes(m.sender_id));
  });
  return [...known.filter((w) => writing.has(w.key)).map((face) => ({ face, says: `${face.name} is writing` })), ...works.map((face) => ({ face, says: `${face.name} is working` }))];
}

/** Who wrote, when, and the words. `known`: whose names stand out where they are called. */
export function RoomTalk({ words, quiet, known = [] }: { words: Words[]; quiet: string; known?: Here[] }) {
  const me = window.VoidViewer?.()?.id;
  const { actors, writing } = useRooms();
  const faceOf = (m: Words): Face => known.find((w) => w.key === m.sender_id || w.names.includes(m.sender_id)) ?? { name: m.sender_name, color: m.color, ...actors.find((a) => a.id === m.sender_id), ship: m.sender_kind === "agent" }; // who that is now, not what was written down then
  const names = JSON.stringify(known.map(({ key, names }) => ({ key, names })));
  const toMe = (m: Words) => m.sender_id !== me && callsMe(m, known);
  const marks = useMemo((): Marks | undefined => { const all: { key: string; names: string[] }[] = JSON.parse(names); return all.length ? { find: (text) => callsIn(text, all).map(({ at, end, who }) => ({ at, end, key: who[0]!.key })), Draw: Called } : undefined; }, [names]);
  if (!words.length) return <p className="ac-quiet">{quiet}</p>;
  return (
    <Known.Provider value={known}>
    <ol className="rm-words">
      {words.map((m, i) => { const face = faceOf(m), mine = m.sender_id === me, first = begins(m, words[i - 1]); return (
        <li key={m.id} className={mine ? undefined : "av-line"} data-mine={mine || undefined} data-first={first || undefined} data-called={toMe(m) || undefined} style={{ "--who": face.color } as React.CSSProperties}>
          {first && !mine && <Avatar {...face} />}
          {first && <p className="rm-by">{!mine && <b>{face.name}</b>} <time dateTime={new Date(m.ts).toISOString()}>{when(m.ts)}</time></p>}
          <div className="vc"><PlainMarkdown text={m.text} marks={marks} /></div>
          {m.sender_id === me && receipt(m, known) && <small>{receipt(m, known)}</small>}
        </li>
      ); })}
    </ol>
    {known.length > 0 && busyIn(words, known, writing).map((b) => <Busy key={b.says} {...b} />)}
    </Known.Provider>
  );
}

/** Until when the person has read, kept in this browser. Somebody who opens Void for the first time has nothing to catch up on. */
export function useRead(words: Words[], reading: boolean) {
  const me = window.VoidViewer?.()?.id;
  const key = `void.room.read:${me ?? ""}`;
  const [read, setRead] = useState<number | null>(null);
  const last = words.at(-1)?.ts ?? 0;
  useEffect(() => {
    if (!me) return;
    let at = Number(localStorage.getItem(key)) || 0;
    if (!at || (reading && !document.hidden)) { at = Math.max(at, last) || Date.now(); try { localStorage.setItem(key, String(at)); } catch { /* private window */ } }
    setRead(at);
  }, [me, key, last, reading]);
  return read === null || reading ? 0 : newSince(words, read, me);
}

export const NAME = "Void chat";
type Room = { words: Words[]; open: boolean; who: Here[]; calls: Here[]; known: Here[]; places?: React.ReactNode };
/** `who` is here, `calls` can be called, and `known` are all whose names mean somebody. `places`: on a phone, the row of all places of the chat, in place of the heading. */
export function Drawer(room: Room) {
  const { words, open, who, known } = room;
  const fresh = useRead(words, open), online = who.filter((w) => w.here).length, phone = Boolean(useSmall());
  const me = window.VoidViewer?.()?.id, caller = fresh > 0 ? words.filter((m) => m.sender_id !== me).slice(-fresh).findLast((m) => callsMe(m, known)) : undefined;
  useLayoutEffect(() => { document.body.classList.toggle("room-open", open); return () => document.body.classList.remove("room-open"); }, [open]);
  return createPortal(
    <>
      <button type="button" className="rm-handle" aria-expanded={open} aria-controls="void-room" onClick={() => showRoom(!open)}
        aria-label={open ? `Close the ${NAME}` : `Open the ${NAME}, ${online} here${fresh ? `, ${fresh} new` : ""}${caller ? `, ${caller.sender_name} called you` : ""}`}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {open ? <path d="M9 5l7 7-7 7" /> : <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z" />}
        </svg>
        {!open && !phone && <><b>{NAME}</b><small>{online} here</small></>}
        {!open && fresh > 0 && <em>{fresh > 99 ? "99+" : fresh}{!phone && " new"}</em>}
        {!open && caller && <strong>{phone ? "@" : "called you"}</strong>}
      </button>
      <Panel {...room} />
    </>, document.body);
}

const DRAFT = "void.draft:room";
const kept = () => { try { return sessionStorage.getItem(DRAFT) ?? ""; } catch { return ""; } };
function Panel({ words, open, who, calls, known, places }: Room) {
  const stick = useStick(words.filter((m) => m.sender_id === window.VoidViewer?.()?.id).length);
  const [text, setText] = useState(kept);
  const [failed, setFailed] = useState("");
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null), [field, setField] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const form = useRef<HTMLFormElement>(null), small = useSmall() > 0, Field = small ? "textarea" : "input"; // on a phone it grows with a long message (small.css), and Enter sends as ever
  useLayoutEffect(() => setField(input.current));
  const before = useRef(open);
  useEffect(() => {
    if (open && !before.current && !matchMedia("(pointer: coarse)").matches) input.current?.focus({ preventScroll: true });
    before.current = open;
  }, [open]);
  useEffect(() => { try { sessionStorage.setItem(DRAFT, text); } catch { /* private window */ } }, [text]);
  /** Puts a name in, in place of what stands from `from` to `to`, and the keyboard stays. */
  function call(name: string, from: number, to: number) {
    const before = `${text.slice(0, from)}${/\S$/.test(text.slice(0, from)) ? " " : ""}@${name} `;
    flushSync(() => setText(before + text.slice(to).trimStart()));
    input.current!.focus({ preventScroll: true });
    input.current!.setSelectionRange(before.length, before.length);
  }
  useEffect(() => { if (small) input.current!.onbeforeinput = (e) => { if (/^insert(LineBreak|Paragraph)$/.test(e.inputType)) { e.preventDefault(); form.current!.requestSubmit(); } }; }, [small]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const said = text.trim();
    if (!said) return;
    setText(""); setFailed("");
    try { if (!(await say(ROOM_THREAD, said))) throw new Error("It was not sent. Try again."); }
    catch (err) {
      setText((now) => [said, now].filter(Boolean).join(" "));
      setFailed(err instanceof Error && err.name === "Error" ? err.message : "Void does not answer. Your words are still here.");
    }
  }
  return (
    <aside id="void-room" className="rm" data-open={open || undefined} inert={!open} aria-label={NAME}>
      {places ?? <header><h2>{NAME}</h2><small>Everybody in this Void reads what is written here.</small></header>}
      <WhoIsHere who={who} calls={calls} onCall={(w) => call(w.name, text.length, text.length)} />
      <div ref={stick.ref} onScroll={stick.onScroll} className="rm-log" role="log" tabIndex={0} aria-label={`What was said in the ${NAME}`}>
        <RoomTalk words={words} quiet="Nothing said here yet." known={known} />
      </div>
      <form ref={form} onSubmit={send} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); showRoom(false); } }}>
        {failed && <p className="un-failed" role="alert">{failed}</p>}
        <Field ref={input} {...(small && { rows: 1, enterKeyHint: "send" as const })} value={text} onChange={(e: { target: { value: string } }) => { setText(e.target.value); setFailed(""); if (e.target.value.trim()) tellWriting(); }} placeholder="Write to everybody…" aria-label="Write to everybody" autoComplete="off" />
        <Picker input={field} label="Who to call" find={({ sign, query }) => (sign === "@" ? calls.filter((w) => w.name.toLowerCase().includes(query)).map((w) => ({ key: w.key, name: w.name, note: [w.word, w.says].filter(Boolean).join(", "), color: w.color, face: w, choose: (_, { from, to }) => call(w.name, from, to) })) : [])} />
        <button type="submit" aria-label="Send" disabled={!text.trim()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </form>
    </aside>
  );
}
