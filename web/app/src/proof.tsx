/** What a finished task is there by: a picture or a short video, large when pressed, or a page to try. The first thing its report shows. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { proofOf, type Proof as One } from "./queue";
import { pagesThatAnswer, type ThingData } from "./things";

const srcOf = (name: string) => `/api/things/proof/${encodeURIComponent(name)}`;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export function Shown({ one, large = false, onLost, src = srcOf }: { one: One; large?: boolean; onLost?: () => void; src?: (name: string) => string }) {
  return one.video
    ? <video src={src(one.video)} aria-label={one.label} muted loop playsInline autoPlay={!calm.matches} controls={large} onError={onLost} />
    : <img src={src(one.image!)} alt={one.label} draggable={false} onError={onLost} />;
}

export function Large({ one, onClose, src }: { one: One; onClose: () => void; src?: (name: string) => string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  const close = () => dialog.current?.close();
  return createPortal(
    <dialog ref={dialog} className="vt-big" aria-label={one.label} onClose={onClose} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (e.target === dialog.current) close(); }}>
      <Shown one={one} large src={src} />
      <p>{one.label}<button type="button" className="cr-close" aria-label="Close" onClick={close}>×</button></p>
    </dialog>, document.body);
}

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
