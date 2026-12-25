/** What a finished task is there by: a picture or a short video, large when pressed, or a page to try. The first thing its report shows. */
import { useEffect, useState } from "react";
import { Large, Shown } from "./large";
import { proofOf, type Proof as One } from "./queue";
import { pagesThatAnswer, type ThingData } from "./things";

export function Proof({ thing }: { thing: ThingData }) {
  const all = proofOf(thing.data), asks = all.some((p) => p.url), key = JSON.stringify(all);
  const [there, setThere] = useState<string[] | null>(asks ? null : []), [lost, setLost] = useState<string[]>([]), [large, setLarge] = useState<One | null>(null);
  useEffect(() => {
    let on = true;
    if (asks) void pagesThatAnswer(thing.id).then((urls) => { if (on) setThere(urls); });
    return () => { on = false; };
  }, [thing.id, key]);
  const seen = all.filter((p) => !p.url && !lost.includes(p.label)), pages = all.flatMap((p) => {
    const url = p.url && there?.includes(p.url) ? URL.parse(p.url, location.origin) : null;
    return url && (url.protocol === "https:" || url.origin === location.origin) ? [{ label: p.label, href: url.href }] : [];
  });
  if (!all.length) return null;
  return (
    <div className="vt-proof" onClick={(e) => e.stopPropagation()}>
      {seen.length > 0 && <div className="vt-shots">{seen.map((p) => (
        <figure key={p.label}>
          <button type="button" aria-label={`Make it large: ${p.label}`} onClick={() => setLarge(p)}><Shown one={p} onLost={() => setLost((l) => [...l, p.label])} /></button>
          <figcaption>{p.label}</figcaption>
        </figure>))}</div>}
      {pages.map((p) => <p key={p.label} className="vt-try"><span>{p.label}</span><a href={p.href} target="_blank" rel="noopener noreferrer">Try it</a></p>)}
      {there && !seen.length && !pages.length && <p>What shows it can not be seen right now.</p>}
      {large && <Large one={large} onClose={() => setLarge(null)} />}
    </div>
  );
}
