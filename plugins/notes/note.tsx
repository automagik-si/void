/** The face of a note: words, and who wrote them last. Whoever may change it presses it, writes, and keeps it. */
import { useThing, act } from "void";
import { useState } from "react";

type Note = { text: string; by?: { name?: string; visitor?: boolean } };

export default function Face() {
  const { me, view } = useThing();
  const { text, by } = me.data as Note;
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);
  // What was kept stands there now, or somebody else's words do: either way the draft has been answered.
  const [sent, setSent] = useState(0);
  const writing = draft && !(sent && me.version > sent);
  const start = () => { setSent(0); setDraft({ text, version: me.version }); };
  if (writing) return (
    <div className="n">
      <style>{css}</style>
      <textarea aria-label="The note" rows={Math.max(4, draft.text.split("\n").length + 1)} value={draft.text} onInput={(e: any) => setDraft({ ...draft, text: e.target.value })} />
      <p className="row">
        <button className="keep" onClick={() => { if (draft.text.trim() === text) return setDraft(null); setSent(draft.version); act("write", { text: draft.text, version: draft.version }); }}>Keep</button>
        <button onClick={() => setDraft(null)}>Leave it as it was</button>
      </p>
    </div>
  );
  return (
    <div className="n">
      <style>{css}</style>
      <p className={text ? "words" : "words none"}>{text || "Nothing written yet."}</p>
      <p className="row"><small>{by?.name}{by?.visitor ? ", visiting" : ""}</small>{view.edits ? <button onClick={start}>Write</button> : null}</p>
    </div>
  );
}

const css = `
.n { padding: 18px 20px; border: 1px solid var(--edge); border-radius: 18px; background: var(--paper); font: 17px/1.5 var(--sans); color: var(--ink); }
.words { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; } .none { color: var(--muted); }
textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--edge); border-radius: 12px; background: none; color: inherit; font: inherit; resize: none; }
.row { display: flex; align-items: center; gap: 10px; margin: 14px 0 0; } small { flex: 1; color: var(--muted); font-size: 14px; }
button { padding: 6px 16px; border: 1px solid var(--edge); border-radius: 99px; background: none; color: inherit; font: 600 14px var(--sans); cursor: pointer; }
.keep { background: var(--ink); color: var(--paper); }
`;
