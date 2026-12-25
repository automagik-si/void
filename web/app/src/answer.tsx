/** The question of an overseer on its card, with a line to answer it in, and how far the answer got (bridge/overseers.mjs). */
import { useState } from "react";
import { liveOf, press, type ThingData } from "./things";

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
  const [words, setWords] = useState(""), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!words.trim()) return;
    setBusy(true); setWrong("");
    const d = await press(id, "answer", { text: words.trim(), question, asked });
    setBusy(false);
    if (!d.ok) setWrong(d.message ?? "That did not work.");
  };
  return (
    <form className="vt-happy vt-answer" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => void send(e)}>
      <label htmlFor={`answer-${id}`}>Your answer to {from}</label>
      <input id={`answer-${id}`} maxLength={4000} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
      <button type="submit" className="vt-yes" disabled={busy || !words.trim()}>Send</button>
      {wrong && <p role="alert">{wrong}</p>}
    </form>
  );
}
