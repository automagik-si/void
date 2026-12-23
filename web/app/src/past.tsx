/** What was finished and read: one quiet line at the end of the queue, and behind it a plain list, newest first. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { finishedAt, isDone, projectOf } from "./queue";
import { allThings, isWork, watchThings } from "./things";
import { reportOf, totalOf } from "./worker";

const when = (ms: number) => (ms ? new Date(ms).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "");

export function Past({ at, standing }: { at: { x: number; y: number }; standing: (string | undefined)[] }) {
  const [open, setOpen] = useState(false), [, again] = useState(0), dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  useEffect(() => { if (open) dialog.current!.showModal(); }, [open]);
  const past = allThings().filter((t) => isWork(t) && !t.data.auto && isDone(t.data) && !standing.includes(t.id)).sort((a, b) => finishedAt(b.data) - finishedAt(a.data));
  if (!past.length) return null;
  const close = () => dialog.current?.close();
  return <>
    <button type="button" className="vt-past" style={{ translate: `${at.x}px ${at.y}px` }} onClick={() => setOpen(true)}>{past.length} finished</button>
    {open && createPortal(
      <dialog ref={dialog} className="cr-peek words" aria-label="Finished" onClose={() => setOpen(false)} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === dialog.current) close(); }}>
        <div className="cr-open words"><aside>
          <button type="button" className="cr-close" aria-label="Close" onClick={close}>×</button>
          <h2>{past.length} finished</h2>
          <ol className="vt-reports">{past.map((t) => (
            <li key={t.id}><h3>{String(t.data.title ?? t.id)}</h3>{reportOf(t.data) && <p>{reportOf(t.data)}</p>}<small>{[projectOf(t.data), when(finishedAt(t.data)), totalOf(t.data, [])].filter(Boolean).join(" · ")}</small></li>
          ))}</ol>
        </aside></div>
      </dialog>, document.body)}
  </>;
}
