/** What went along with words, in the chat: small pictures and names (attach.tsx sends them). */
import { useState } from "react";
import type { Sent } from "./attached";
import { Large } from "./large";

export const urlOf = (id: string) => `/api/copilot/file/${encodeURIComponent(id)}`;
export const seen = new Map<string, string>(); // what this page sent itself needs no way back over the line

/** The ending stays readable, however long the name is. */
export function Name({ name }: { name: string }) {
  const at = name.lastIndexOf("."), end = at > 0 && name.length - at < 9 ? name.slice(at) : "", start = name.slice(0, name.length - end.length);
  return <span className="at-name" title={name}><span>{start.length > 20 ? `${start.slice(0, 18).trimEnd()}…\u2009` : start}</span>{end}</span>;
}

/** In the chat, with the words they went with. One that is not there any more, or stands on another computer, is only a name. */
export function Along({ files }: { files?: Sent[] }) {
  const [lost, setLost] = useState<string[]>([]), [large, setLarge] = useState<Sent | null>(null), src = (id: string) => seen.get(id) ?? urlOf(id);
  if (!files?.length) return null;
  return (
    <div className="at-sent">
      {files.map((f) => ((f.picture || seen.has(f.id)) && !lost.includes(f.id)
        ? <button key={f.id} type="button" aria-label={`Make it large: ${f.name}`} onClick={() => setLarge(f)}><img src={src(f.id)} alt={f.name} draggable={false} onError={() => setLost((l) => [...l, f.id])} /></button>
        : <Name key={f.id} name={f.name} />))}
      {large && <Large one={{ image: large.id, label: large.name }} src={src} onClose={() => setLarge(null)} />}
    </div>
  );
}
