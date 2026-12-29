/**
 * A question on its card, and how far the answer got. An overseer's has a line to answer it in (bridge/overseers.mjs). The copilot's own may offer
 * choices, `ask.options`: a press on one sends exactly those words. Anything else is written in the chat, as ever.
 */
import { useId, useState } from "react";
import { liveOf, press, type ThingData } from "./things";
import { onEnter } from "./enter";

/** What is half written on a card, with the question it is for: the tab it stands in may close before it is sent. */
const begun = new Map<string, { of: string; words: string }>();
export function useBegun(card: string, of: string) {
  const [words, setWords] = useState(() => { const b = begun.get(card); return b?.of === of ? b.words : ""; });
  return [words, (words: string) => { setWords(words); begun.set(card, { of, words }); }] as const;
}
export function takeAnswer(card: string) { const words = begun.get(card)?.words.trim() ?? ""; begun.delete(card); return words; }

type Given = { text: string; to?: string; state: string };

export function Answer({ thing }: { thing: ThingData }) {
  const { text: question, from, id: asked, options, recommend } = (thing.data.ask ?? {}) as { text?: unknown; from?: unknown; id?: string; options?: unknown; recommend?: unknown };
  const given = (liveOf(thing.id) as { answer?: Given } | undefined)?.answer;
  if (typeof question === "string" && typeof from === "string") return <Line key={asked ?? question} id={thing.id} question={question} asked={asked} from={from} />;
  const all = Array.isArray(options) ? [...new Set(options.filter((o): o is string => typeof o === "string" && Boolean(o.trim())))] : [];
  if (typeof question === "string" && all.length) return <Choices key={question} id={thing.id} question={question} all={all} best={typeof recommend === "string" ? recommend : ""} given={given} />;
  if (!given?.to) return null;
  return <p className="vt-given" role="status">You answered {given.to}: “{given.text}” <small>{given.state === "delivered" ? "They have read it." : "It waits until they read it."}</small></p>;
}

/** `best`: what the copilot would choose. It is one of them, or a sentence of its own. */
function Choices({ id, question, all, best, given }: { id: string; question: string; all: string[]; best: string; given?: Given }) {
  const [busy, setBusy] = useState(""), [wrong, setWrong] = useState("");
  const send = async (text: string) => {
    if (busy) return;
    setBusy(text); setWrong("");
    const d = await press(id, "answer", { text, question });
    setBusy("");
    if (!d.ok) setWrong(d.message ?? "That did not work.");
  };
  if (given && given.state !== "not sent") return <p className="vt-given" role="status">You answered: “{given.text}”</p>;
  return (
    <div className="vt-happy vt-choices" role="group" aria-label={question} onClick={(e) => e.stopPropagation()}>
      {best && !all.includes(best) && <span>I would say: {best}</span>}
      {[...all].sort((a, b) => Number(b === best) - Number(a === best)).map((o) => <button key={o} type="button" className={o === best ? "vt-yes" : undefined} disabled={Boolean(busy)} aria-busy={busy === o} onClick={() => void send(o)}>{o}{o === best && <small>I would say this</small>}</button>)}
      {(wrong || given) && <p role="alert">{wrong || "It was not sent. Press again."}</p>}
    </div>
  );
}

/** The question goes along with the answer, as it stood here: Void refuses it when another one has come since. */
function Line({ id, question, asked, from }: { id: string; question: string; asked?: string; from: string }) {
  const own = useId(), [words, setWords] = useBegun(id, asked ?? question), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !words.trim()) return;
    setBusy(true); setWrong("");
    const d = await press(id, "answer", { text: words.trim(), question, asked });
    setBusy(false);
    if (d.ok) takeAnswer(id); else setWrong(d.message ?? "That did not work.");
  };
  return (
    <form className="vt-happy vt-answer" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); onEnter(e); }} onSubmit={(e) => void send(e)}>
      <label htmlFor={own}>Your answer to {from}</label>
      <textarea id={own} rows={1} enterKeyHint="enter" maxLength={4000} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
      <button type="submit" className="vt-yes" disabled={busy || !words.trim()}>Send</button>
      {wrong && <p role="alert">{wrong}</p>}
    </form>
  );
}
