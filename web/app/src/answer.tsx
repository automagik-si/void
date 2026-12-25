/** The question of an overseer on its card, with a line to answer it in, and how far the answer got (bridge/overseers.mjs). */
import { useId, useState } from "react";
import { liveOf, press, type ThingData } from "./things";

/** What is half written on a card, with the question it is for: the tab it stands in may close before it is sent. */
const begun = new Map<string, { of: string; words: string }>();
export function useBegun(card: string, of: string) {
  const [words, setWords] = useState(() => { const b = begun.get(card); return b?.of === of ? b.words : ""; });
  return [words, (words: string) => { setWords(words); begun.set(card, { of, words }); }] as const;
}
export function takeAnswer(card: string) { const words = begun.get(card)?.words.trim() ?? ""; begun.delete(card); return words; }

type Given = { text: string; to?: string; state: string };

export function Answer({ thing }: { thing: ThingData }) {
  const { text: question, from, id: asked } = (thing.data.ask ?? {}) as { text?: unknown; from?: unknown; id?: string };
  const given = (liveOf(thing.id) as { answer?: Given } | undefined)?.answer;
  if (typeof question === "string" && typeof from === "string") return <Line key={asked ?? question} id={thing.id} question={question} asked={asked} from={from} />;
  if (!given?.to) return null;
  return <p className="vt-given" role="status">You answered {given.to}: “{given.text}” <small>{given.state === "delivered" ? "They have read it." : "It waits until they read it."}</small></p>;
}

/** The question goes along with the answer, as it stood here: Void refuses it when another one has come since. */
function Line({ id, question, asked, from }: { id: string; question: string; asked?: string; from: string }) {
  const own = useId(), [words, setWords] = useBegun(id, asked ?? question), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!words.trim()) return;
    setBusy(true); setWrong("");
    const d = await press(id, "answer", { text: words.trim(), question, asked });
    setBusy(false);
    if (d.ok) takeAnswer(id); else setWrong(d.message ?? "That did not work.");
  };
  return (
    <form className="vt-happy vt-answer" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => void send(e)}>
      <label htmlFor={own}>Your answer to {from}</label>
      <input id={own} maxLength={4000} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
      <button type="submit" className="vt-yes" disabled={busy || !words.trim()}>Send</button>
      {wrong && <p role="alert">{wrong}</p>}
    </form>
  );
}
