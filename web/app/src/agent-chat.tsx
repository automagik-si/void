/**
 * The conversation with one agent, for somebody who does not code: what they wrote, what it answered, in its own
 * words. What the copilot tells it, its commands and its files are not part of it: the panel's other view has those.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { empty, readAgents, useAgents, useLog, type Entry, type Log } from "./agent-log";
import { PlainMarkdown } from "./markdown";

export type Line = { key: string; from: "you" | "agent" | "work"; text: string; delivered?: boolean };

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
      if (yours) lines.push({ key: `${e.n}`, from: "you", text: e.text, delivered: true });
      else lines = [...lines.filter((l) => l.from !== "work"), { key: `${e.n}`, from: "work", text: "Claude gave it new work" }];
    } else if (e.kind === "say") {
      if (yours && !answered) { agent(e); answered = true; }
      else later = e;
    }
  }
  if (ended) { if (later) agent(later); }
  for (const w of waiting) lines.push({ key: w.at, from: "you", text: w.words, delivered: false });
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
  useLayoutEffect(() => {
    const el = box.current!;
    if (el.scrollTop < put.current - 1) bottom.current = false;
    if (sent > last.current) bottom.current = true; // their own words come into view
    last.current = sent;
    if (bottom.current) el.scrollTop = el.scrollHeight;
    put.current = el.scrollTop;
  });
  // A picture of the page or a narrower window moves the end too.
  useEffect(() => {
    const el = box.current!;
    const size = new ResizeObserver(() => { if (bottom.current) el.scrollTop = el.scrollHeight; });
    size.observe(el);
    return () => size.disconnect();
  }, []);
  return {
    ref: box,
    onScroll: () => { const el = box.current!; bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; put.current = el.scrollTop; },
    stay: () => { bottom.current = false; },
  };
}

export type ChatProps = { id: string; name: string; compact?: boolean; log?: Log; state?: string; now?: string };

/** What was said, and that it is at work on it. `short`: only from the person's last words on. */
export function Talk({ log, name, state = "", now = "", short = false, invite = true }: { log: Log; name: string; state?: string; now?: string; short?: boolean; invite?: boolean }) {
  const all = talkOf(log, state === "done" || state === "failed");
  const from = all.map((l) => l.from).lastIndexOf("you");
  const lines = short ? all.slice(from < 0 ? -1 : from) : all;
  const typing = state === "working" && all.length > 0 && [...log.entries].reverse().find((e) => e.kind === "heard")?.from === "you";
  return (
    <>
      <ol>
        {lines.map((l) => (
          <li key={l.key} data-from={l.from}>
            {l.from === "agent" ? <Said text={l.text} /> : <p>{l.text}</p>}
            {l.from === "you" && <small>{l.delivered ? "delivered" : "on its way"}</small>}
          </li>
        ))}
      </ol>
      {typing && <p className="ac-typing">{now.replace(/\.$/, "") || `${name} is working on it`}<span aria-hidden="true">…</span></p>}
      {invite && !all.length && now && <Said text={now} />}
      {log.note ? <p className="ac-quiet">{log.note}</p> : !all.length && invite && <p className="ac-quiet">Write to it as you would to a colleague.</p>}
    </>
  );
}

export function ChatView({ id, name, compact, log = empty, state = "", now = "" }: ChatProps) {
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState("");
  const [used, setUsed] = useState(false);
  const stick = useStick(log.waiting.length);
  const root = useRef<HTMLDivElement>(null);
  // In a card the canvas is behind: its keys, its drag and its zoom must not see what happens here.
  useEffect(() => {
    const el = root.current!;
    const keep = (e: Event) => { if ((e as KeyboardEvent).key !== "Escape") e.stopPropagation(); };
    const wheel = (e: WheelEvent) => { e.stopPropagation(); if (e.ctrlKey) e.preventDefault(); };
    for (const type of ["keydown", "keyup", "pointerdown"]) el.addEventListener(type, keep);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      for (const type of ["keydown", "keyup", "pointerdown"]) el.removeEventListener(type, keep);
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = words.trim();
    if (!text || sending) return;
    setSending(true);
    setFailed("");
    try {
      const r = await fetch("/api/copilot/message", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, agent: id }) });
      const d = await r.json();
      if (!d.ok) throw new Error(d.message || (r.status === 403 ? "Only the owner can talk to agents." : "It was not sent."));
      setWords("");
      await readAgents();
    } catch (err) { setFailed(err instanceof Error && err.message ? err.message : "It was not sent."); }
    setSending(false);
  }
  return (
    <div ref={root} className={compact ? "ac compact" : "ac"} data-used={used || undefined} onFocus={() => setUsed(true)}>
      <div ref={stick.ref} className="ac-log" role="log" tabIndex={0} aria-label={`Your conversation with ${name}`} onScroll={stick.onScroll}
        onClick={(e) => { if ((e.target as Element).closest('[aria-expanded="false"]')) stick.stay(); /* what they open stays where they read it */ }}>
        <Talk log={log} name={name} state={state} now={now} short={compact && !used} invite={!compact} />
      </div>
      <form onSubmit={send}>
        <input aria-label={`Talk to ${name}`} placeholder={`Talk to ${name}`} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
        <button type="submit" disabled={sending || !words.trim()}>Send</button>
      </form>
      {failed && <p className="ac-failed" role="alert">{failed}</p>}
    </div>
  );
}

export function AgentChat({ id, name, compact }: { id: string; name: string; compact?: boolean }) {
  const { agents } = useAgents();
  const agent = agents.find((a) => a.id === id);
  const log = useLog(id, agent?.news ?? "");
  return <ChatView id={id} name={name} compact={compact} log={log} state={agent?.state} now={agent?.now} />;
}
