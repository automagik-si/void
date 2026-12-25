/**
 * Files that go along with the words: chosen with the paperclip, dropped on the page or pasted. They stand above the words, and
 * go up to Void at once; with the words Void hands them to `hc`, which puts them beside the agent (bridge/attached.mjs).
 * unit.tsx sends them. Each belongs to the tab it was attached in, as half-written words do.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Name, seen, urlOf } from "./along";
import { MOST, TOO_LARGE, type Sent } from "./attached";
import { small } from "./small";

/** `going`: words went off with it. `never`: another try changes nothing. `less`: a photo that was made smaller. */
type Thing = { key: number; to: string; file: File; picture?: string; up: number; state: "up" | "ready" | "failed"; id?: string; why: string; never?: boolean; less?: boolean; going?: string; ask?: XMLHttpRequest; settled: Promise<void> };
let things: Thing[] = [], last = 0;
const watchers = new Set<() => void>();
const changed = () => { things = [...things]; watchers.forEach((f) => f()); };
const useThings = () => useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => things);
const went = new Set<string>(); // their message stands in the chat

const nameOf = (file: File) => file.name || "file";

/** A photo over the limit, as sharp as fits. The browser turns it the right way round, and nothing but the picture stays in it. */
async function smaller(t: Thing) {
  const img = new Image(), canvas = document.createElement("canvas"), c = canvas.getContext("2d")!;
  img.src = t.picture!;
  await img.decode();
  const long = Math.max(img.naturalWidth, img.naturalHeight);
  for (let side = Math.min(long, 4096); things.includes(t);) {
    canvas.width = (img.naturalWidth * side) / long; canvas.height = (img.naturalHeight * side) / long;
    c.imageSmoothingQuality = "high";
    c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height); // a jpg has nothing to see through
    c.drawImage(img, 0, 0, canvas.width, canvas.height);
    const made = await new Promise<Blob | null>((go) => canvas.toBlob(go, "image/jpeg", 0.9));
    if (!made) return;
    if (made.size <= MOST) return void Object.assign(t, { file: new File([made], `${nameOf(t.file).replace(/\.[^.]*$/, "")}.jpg`, { type: made.type }), less: true });
    side *= Math.min(0.95, 0.97 * Math.sqrt(MOST / made.size));
  }
}
let making: Promise<unknown> = Promise.resolve(); // one after the other: a phone has no room for many large photos at once
/** A gif is left as it is: made smaller it would stand still. */
const fit = (t: Thing) => (t.file.size > MOST && t.picture && t.file.type !== "image/gif" ? (making = making.then(() => smaller(t)).catch(() => {})) : Promise.resolve());

function send(t: Thing) {
  Object.assign(t, { state: "up", up: 0, id: undefined, why: "" });
  t.settled = fit(t).then(() => goUp(t));
}
function goUp(t: Thing) {
  return new Promise<void>((done) => {
    if (!things.includes(t)) return done(); // taken away meanwhile
    const ask = (t.ask = new XMLHttpRequest()), end = (more: Partial<Thing>) => { Object.assign(t, more, { ask: undefined }); done(); changed(); };
    if (t.file.size > MOST) return end({ state: "failed", never: true, why: `${nameOf(t.file)} is too large. ${TOO_LARGE}` });
    ask.open("POST", `/api/copilot/file?name=${encodeURIComponent(nameOf(t.file))}`);
    ask.setRequestHeader("Content-Type", "application/octet-stream");
    ask.responseType = "json";
    ask.upload.onprogress = (e) => { t.up = e.lengthComputable ? e.loaded / e.total : 0; changed(); };
    ask.onload = () => (ask.response?.ok ? end({ state: "ready", up: 1, id: ask.response.id }) : end({ state: "failed", why: ask.response?.message ?? `${nameOf(t.file)} was not taken. Try again.` }));
    ask.onerror = ask.ontimeout = () => end({ state: "failed", why: `${nameOf(t.file)} did not go through. Try again.` });
    ask.onabort = () => done();
    ask.send(t.file);
  });
}
export function attach(files: Iterable<File>, to: string) {
  for (const file of files) {
    const t: Thing = { key: ++last, to, file, up: 0, state: "up", why: "", settled: Promise.resolve() };
    if (/^image\/(?!svg)/.test(file.type)) t.picture = URL.createObjectURL(file);
    things.push(t);
    send(t);
  }
  changed();
}
function drop(t: Thing, tell = true) {
  t.ask?.abort();
  if (tell && t.id) void fetch(urlOf(t.id), { method: "DELETE", keepalive: true }).catch(() => {});
  if (t.picture && !(t.id && seen.has(t.id))) URL.revokeObjectURL(t.picture);
  things = things.filter((o) => o !== t);
  changed();
}
// Whoever leaves takes them along, except what is just being sent. A page that the browser only put aside brings them again.
addEventListener("pagehide", () => { for (const t of things) if (t.id && !t.going) void fetch(urlOf(t.id), { method: "DELETE", keepalive: true }).catch(() => {}); });
addEventListener("pageshow", (e) => { if (!e.persisted) return; for (const t of things) if (t.state === "ready" && !t.going) send(t); changed(); });

const waitingFor = (to: string) => things.filter((t) => t.to === to && !t.going);
export const hasFiles = (to: string) => waitingFor(to).length > 0;
/** What waits in one tab waits in another from now on. */
export function pass(from: string, to: string) { for (const t of waitingFor(from)) t.to = to; changed(); }

/** Nothing was sent, and it is seen why: a file says so itself, or the person took it away. The words go back. */
export class Stays extends Error {}
type Answer = { ok: boolean; gone?: string[] };
/** Sends words with all that stands above them: `post` gets the files' ids once every one is up. What fails throws, and they stay. */
export async function withFiles<A extends Answer>(to: string, words: string, post: (ids: string[]) => Promise<A>): Promise<A> {
  const mine = waitingFor(to);
  for (const t of mine) { t.going = words || " "; if (t.state === "failed" && !t.never) send(t); }
  changed();
  try {
    for (let again = false; ; again = true) {
      await Promise.all(mine.map((t) => t.settled));
      const bad = mine.find((t) => t.state === "failed");
      if (bad) throw new Stays(bad.why);
      if (mine.some((t) => !things.includes(t))) throw new Stays();
      const out = await post(mine.map((t) => t.id!)).catch((err) => { if (mine.every((t) => went.has(t.id!))) return { ok: true } as A; throw err; }); // only the answer was lost
      if (!out.ok && out.gone && !again) { for (const t of mine) if (out.gone.includes(t.id!)) send(t); changed(); continue; } // Void was restarted, or they lay there for long
      if (out.ok) for (const t of mine) { if (t.picture) seen.set(t.id!, t.picture); drop(t, false); }
      return out;
    }
  } finally { for (const t of mine) t.going = undefined; changed(); }
}
/** Their message is in the chat, though its answer never came: they are not to go again. */
export function arrived(files: Sent[]) { for (const t of things) if (t.id && files.some((f) => f.id === t.id)) { went.add(t.id); if (t.picture) seen.set(t.id, t.picture); drop(t, false); } }

// ---- How they come ----
const isWords = (at: EventTarget | null) => at instanceof Element && at.id !== "cs-input" && Boolean(at.closest("input, textarea, [contenteditable], .xterm, dialog"));
/** `to`: the tab they are for, or null where nobody takes any. */
function useWays(to: string | null, onNone: () => void) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const canTake = () => Boolean(document.getElementById("cs-file-btn")?.checkVisibility()), files = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
    let left = 0;
    const take = (all: File[]) => { if (!all.length) return; if (!to) return onNone(); if (canTake()) attach(all, to); if (!small.matches) document.getElementById("cs-input")?.focus(); }; // on a phone that brings up the keyboard
    const onOver = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault(); // else the browser leaves the page for the file
      const ok = Boolean(to) && canTake() && !(e.target as Element).closest?.(".rm"); // not over the chat that everybody reads
      e.dataTransfer!.dropEffect = ok ? "copy" : "none"; // with none there is no drop either
      clearTimeout(left);
      setOver(ok);
      left = window.setTimeout(() => setOver(false), 400); // it is told again and again while it lasts
    };
    const onDrop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setOver(false);
      take([...e.dataTransfer!.items].flatMap((i) => (i.kind === "file" && !i.webkitGetAsEntry()?.isDirectory ? i.getAsFile() ?? [] : [])));
    };
    const onPaste = (e: ClipboardEvent) => {
      const d = e.clipboardData, all = [...(d?.files ?? [])];
      if (!all.length || isWords(e.target) || (d!.getData("text/plain").trim() && d!.types.includes("text/html"))) return; // a table brings a picture of itself along
      e.preventDefault();
      take(all);
    };
    const onChosen = (e: Event) => { const from = e.target as HTMLInputElement; if (from.id !== "cs-file") return; take([...from.files!]); from.value = ""; };
    addEventListener("dragover", onOver); addEventListener("drop", onDrop); addEventListener("paste", onPaste); addEventListener("change", onChosen);
    return () => { clearTimeout(left); removeEventListener("dragover", onOver); removeEventListener("drop", onDrop); removeEventListener("paste", onPaste); removeEventListener("change", onChosen); };
  }, [to]);
  return over;
}

// ---- What is seen ----
const Ring = ({ done }: { done?: number }) => <svg className="at-ring" viewBox="0 0 44 44" aria-hidden="true" data-turns={done === undefined || undefined}><circle cx="22" cy="22" r="18" /><circle cx="22" cy="22" r="18" pathLength="100" style={{ strokeDashoffset: `${100 - 100 * (done ?? 0.25)}px` }} /></svg>;
const Again = () => <svg className="at-again" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 4v7h-7" /></svg>;
function One({ t }: { t: Thing }) {
  const [blind, setBlind] = useState(false), name = nameOf(t.file), picture = Boolean(t.picture) && !blind, busy = t.state === "up" || Boolean(t.going);
  const says = t.state === "failed" ? "not sent" : t.state === "up" ? `${Math.round(t.up * 100)} %` : "";
  const mark = t.state === "failed" ? !t.never && <Again /> : busy && <Ring done={t.state === "up" ? t.up : undefined} />;
  return (
    <li data-state={t.state} data-busy={busy || undefined} data-picture={picture || undefined}>
      {picture ? <img src={t.picture} alt={name} draggable={false} onError={() => setBlind(true)} /> : <Name name={name} />}
      {t.state === "failed" && !t.never ? <button type="button" className="at-mark" aria-label={`Try again to attach ${name}`} onClick={() => { send(t); changed(); }}>{mark}</button> : mark && <span className="at-mark" role="progressbar" aria-label={name} aria-valuetext={says || "on its way"}>{mark}</span>}
      {!(t.going && t.state === "ready") && <button type="button" className="at-off" aria-label={`Take ${name} away`} onClick={() => drop(t)}><i aria-hidden="true">×</i></button>}
    </li>
  );
}

/** Above the words, in the line itself. */
export function Attached({ place, to, name, onNone }: { place: HTMLElement; to: string | null; name: string; onNone: () => void }) {
  const all = useThings().filter((t) => t.to === to), over = useWays(to, onNone), bad = all.find((t) => t.state === "failed" && !t.going), less = all.filter((t) => t.less), words = all.find((t) => t.going?.trim())?.going;
  return createPortal(<>
    {over && <p className="at-over">Let go, and it goes along to {name}</p>}
    {all.length > 0 && <ul className="at-list" aria-label="Goes along with your words">{all.map((t) => <One key={t.key} t={t} />)}</ul>}
    {less.length > 0 && <p className="at-words" role="status">{less.length > 1 ? `${less.length} photos were` : "The photo was"} made smaller, so that {less.length > 1 ? "they fit" : "it fits"}.</p>}
    {words && <p className="at-words">{words}</p>}
    {bad && <p className="un-failed" role="alert">{bad.why}</p>}
  </>, place);
}
