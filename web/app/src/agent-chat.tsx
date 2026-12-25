/**
 * The conversation with one agent, for somebody who does not code: what they wrote, what it answered, in its own
 * words. What the copilot tells it, its commands and its files are not part of it: the panel's other view has those.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { empty, otherName, type By, type Entry, type Log } from "./agent-log";
import { Along } from "./along";
import type { Sent } from "./attached";
import { PlainMarkdown } from "./markdown";
import { useRooms } from "./rooms";
import { Avatar, Busy } from "./avatar";

export type Line = { key: string; from: "you" | "agent" | "work"; text: string; delivered?: boolean; by?: By; files?: Sent[] };

/**
 * Their words, and for each the first thing it said after and, once it has gone on, the last. Of what the copilot
 * gave it only that it did, once. `ended`: its last words are what came out of the work.
 */
export function talkOf({ entries, waiting }: Log, ended: boolean): Line[] {
  let lines: Line[] = [];
  let yours = false, answered = false;
  let later: Entry | null = null;
  const agent = (e: Entry) => lines.push({ key: `${e.n}`, from: "agent", text: e.text });
  const close = () => { if (later && yours) agent(later); };
  for (const e of entries) {
    if (e.kind === "heard") {
      close();
      later = null;
      yours = e.from === "you";
      answered = false;
      if (yours) lines.push({ key: `${e.n}`, from: "you", text: e.text, delivered: true, by: e.by, ...(e.files && { files: e.files }) });
      else lines = [...lines.filter((l) => l.from !== "work"), { key: `${e.n}`, from: "work", text: "Claude gave it new work" }];
    } else if (e.kind === "say") {
      if (yours && !answered) { agent(e); answered = true; }
      else later = e;
    }
  }
  if (ended) { if (later) agent(later); }
  for (const w of waiting) lines.push({ key: w.at, from: "you", text: w.words, delivered: false, by: w.by, ...(w.files && { files: w.files }) });
  return lines;
}

const LONG = 400;
/** The short of a long answer: no blocks of code, and a file by its name. */
const gentle = (text: string) => {
  const clean = text.replace(/```[\s\S]*?(```|$)/g, "").replace(/(?:[\w.@~-]*\/){2,}(?=[\w.-])/g, "").trim();
  return clean.length > LONG ? `${clean.slice(0, LONG).replace(/\s+\S*$/, "")}…` : clean;
};

function Said({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const short = gentle(text);
  return (
    <>
      <div className="vc"><PlainMarkdown text={all || !short ? text : short} /></div>
      {short !== text.trim() && <button type="button" className="ac-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button>}
    </>
  );
}

/** Keeps a box at its end, unless the person scrolled up. */
export function useStick(sent: number) {
  const box = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const put = useRef(0); // where it was last: news can come before the scroll event of a person who just left the end
  const last = useRef(sent);
  const tall = useRef(0); // a scroll event that a new height made is no person who leaves the end
  useLayoutEffect(() => {
    const el = box.current!;
    if (el.clientHeight === tall.current && el.scrollTop < put.current - 1 && el.scrollHeight - el.scrollTop - el.clientHeight > 1) bottom.current = false;
    if (sent > last.current) bottom.current = true; // their own words come into view
    last.current = sent;
    if (bottom.current) el.scrollTop = el.scrollHeight;
    put.current = el.scrollTop; tall.current = el.clientHeight;
  });
  // A picture of the page or a narrower window moves the end too.
  useEffect(() => {
    const el = box.current!;
    const size = new ResizeObserver(() => { tall.current = el.clientHeight; if (bottom.current) el.scrollTop = el.scrollHeight; });
    size.observe(el);
    return () => size.disconnect();
  }, []);
  return {
    ref: box,
    onScroll: () => { const el = box.current!; put.current = el.scrollTop; if (el.clientHeight === tall.current) bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; },
    stay: () => { bottom.current = false; },
  };
}

/** What was said, and that it is at work on it. */
export function Talk({ log, name, color, state = "", now = "", waits = "on its way" }: { log: Log; name: string; color?: string | null; state?: string; now?: string; waits?: string }) {
  const { actors } = useRooms(), face = { name, color, ship: true };
  const lines = talkOf(log, state === "done" || state === "failed");
  const typing = state === "working" && lines.length > 0 && [...log.entries].reverse().find((e) => e.kind === "heard")?.from === "you";
  return (
    <>
      <ol>
        {lines.map((l, i) => {
          const other = l.from === "you" ? otherName(l.by) : undefined, was = lines[i - 1], first = was?.from !== l.from || otherName(was.by) !== other;
          const who = l.from === "agent" ? face : other ? { ...actors.find((a) => a.id === l.by!.id), name: other, ship: false } : null;
          return (
            <li key={l.key} data-from={l.from} data-other={other && true} data-first={first || undefined} className={who ? "av-line" : undefined} style={{ "--who": who?.color } as React.CSSProperties}>
              {first && who && <><Avatar {...who} /><b className="vc-author">{who.name}</b></>}
              {l.from === "agent" ? <Said text={l.text} /> : l.text && <p>{l.text}</p>}
              <Along files={l.files} />
              {l.from === "you" && <small>{l.delivered ? "delivered" : waits}</small>}
            </li>
          );
        })}
      </ol>
      {typing && <Busy face={face} says={now || `${name} is working on it`} />}
      {!lines.length && now && <div className="av-line"><Avatar {...face} /><Said text={now} /></div>}
      {log.note ? <p className="ac-quiet">{log.note}</p> : !lines.length && <p className="ac-quiet">Write to it as you would to a colleague.</p>}
    </>
  );
}

/** The conversation so far, to read. They write to the agent in the one chat of the page. */
export function ChatView({ name, color, log = empty, state = "", now = "" }: { name: string; color?: string | null; log?: Log; state?: string; now?: string }) {
  const stick = useStick(log.waiting.length);
  return (
    <div className="ac">
      <div ref={stick.ref} className="ac-log" role="log" tabIndex={0} aria-label={`Your conversation with ${name}`} onScroll={stick.onScroll}
        onClick={(e) => { if ((e.target as Element).closest('[aria-expanded="false"]')) stick.stay(); /* what they open stays where they read it */ }}>
        <Talk log={log} name={name} color={color} state={state} now={now} />
      </div>
    </div>
  );
}
