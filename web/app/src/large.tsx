/** A picture or a short video, and the same one large when it is pressed. */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Proof as One } from "./queue";

const srcOf = (name: string) => `/api/things/proof/${encodeURIComponent(name)}`;

export function Shown({ one, large = false, onLost, src = srcOf }: { one: One; large?: boolean; onLost?: () => void; src?: (name: string) => string }) {
  return one.video
    ? <video src={src(one.video)} aria-label={one.label} muted loop playsInline autoPlay={!matchMedia("(prefers-reduced-motion: reduce)").matches} controls={large} onError={onLost} />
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
