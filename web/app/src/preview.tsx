/**
 * The picture on a purpose's card: what its agent says it is making, drawn piece by piece.
 *
 * The agent works in a closed machine and its lines come from there, so nothing in them is trusted. They are data for
 * the catalog's plain components: no actions, no watchers, no styles, nothing that loads from an address, and no loops.
 * What is drawn cannot be pressed or focused either.
 */
import type { Spec, SpecStreamLine } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { shadcnComponents as ui } from "@json-render/shadcn";
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { previewCatalog } from "./catalog";
import { PlainMarkdown } from "./markdown";
import { applyPatches, readReply, START } from "./protocol";
import { plain } from "./plain";

const MAX_PATCHES = 800;
const MAX_ITEMS = 40;
const OWN = /^\/(root$|title$|place$|elements(\/|$)|state(\/|$))/;
const PICTURE = /^data:image\/(png|jpeg|gif|webp|avif|svg\+xml)[;,]/i; // inside an <img>, an SVG runs nothing and loads nothing

const { registry } = defineRegistry(previewCatalog, {
  components: {
    ...plain,
    Image: (ctx) => ui.Image({ ...ctx, props: { ...ctx.props, src: PICTURE.test(String(ctx.props.src ?? "")) ? ctx.props.src : null } }),
    Markdown: ({ props }) => <PlainMarkdown text={String(props.content ?? "")} />,
  },
  actions: {},
});

/** The patches of a preview file. Those about the canvas, the chat or another card mean nothing here. */
export const readPreview = (text: string): SpecStreamLine[] =>
  readReply(text).patches.filter((p) => typeof p.path === "string" && OWN.test(p.path) && (p.from === undefined || OWN.test(p.from))).slice(0, MAX_PATCHES);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const short = (v: unknown): unknown => Array.isArray(v) ? v.slice(0, MAX_ITEMS).map(short) : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)])) : v;

/** What the patches make, without anything that is not a picture. Every element is used once, so it always ends. */
export function pictureOf(patches: SpecStreamLine[]): { spec: Spec; title: string; w: number } | null {
  const screen = applyPatches(START, patches);
  const card = screen.cards.find((c) => c.id === screen.current);
  if (!card || !isObject(card.spec.elements)) return null;
  const elements: Spec["elements"] = {};
  const take = (key: unknown, repeats: number): key is string => {
    if (typeof key !== "string" || Object.hasOwn(elements, key) || !Object.hasOwn(card.spec.elements, key)) return false;
    const el = card.spec.elements[key] as unknown;
    if (!isObject(el) || typeof el.type !== "string" || !Object.hasOwn(registry, el.type)) return false;
    const { className, ...props } = isObject(el.props) ? el.props : {};
    const repeat = isObject(el.repeat) && repeats < 2 ? el.repeat : undefined;
    const own = { type: el.type, props, children: [] as string[], ...(repeat && { repeat }), ...(el.visible !== undefined && { visible: el.visible }) };
    elements[key] = own as Spec["elements"][string];
    own.children = (Array.isArray(el.children) ? el.children : []).filter((c) => take(c, repeats + (repeat ? 1 : 0)));
    return true;
  };
  if (!take(card.spec.root, 0)) return null;
  return { spec: { root: card.spec.root, elements, state: short(card.spec.state ?? {}) as Spec["state"] }, title: card.title, w: card.w };
}

/** How many of `next` were on the picture already: all of `drawn`, or nothing when its beginning was written again. */
export const goesOn = (drawn: SpecStreamLine[], next: SpecStreamLine[]) =>
  drawn.length > 0 && drawn.length <= next.length && drawn.every((p, i) => JSON.stringify(p) === JSON.stringify(next[i]));

const still = () => document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The patches up to the piece being drawn now. What was there when the page opened is there at once. */
function useDrawn(patches: SpecStreamLine[], fresh: boolean) {
  const [n, setN] = useState(() => (fresh && typeof document !== "undefined" && !still() ? 0 : patches.length));
  const before = useRef(patches);
  let now = Math.min(n, patches.length);
  if (before.current !== patches) {
    // Rewritten: it is another picture of the same thing, and shows at once.
    if (n > 0 && !goesOn(before.current.slice(0, n), patches)) now = patches.length;
    before.current = patches;
  }
  useEffect(() => {
    if (now !== n) { setN(now); return; }
    if (n >= patches.length) return;
    const later = setTimeout(() => setN(still() ? patches.length : n + 1), Math.min(260, Math.max(50, 4000 / (patches.length - n))));
    return () => clearTimeout(later);
  }, [n, now, patches]);
  return now;
}

/** One wrong prop must not take the page with it. The next piece tries again. */
class Safe extends Component<{ turn: number; children: ReactNode }, { failed: number | null }> {
  state = { failed: null as number | null };
  static getDerivedStateFromError = () => ({ failed: -1 });
  componentDidCatch() { this.setState({ failed: this.props.turn }); }
  componentDidUpdate() { if (this.state.failed !== null && this.state.failed !== -1 && this.state.failed !== this.props.turn) this.setState({ failed: null }); }
  render() { return this.state.failed === null ? this.props.children : <p className="pp-broken">This part cannot be drawn yet.</p>; }
}

export type PreviewOptions = {
  /** It began under the person's eyes, so it is drawn from its first piece. */
  fresh?: boolean;
  /** At its own size, as tall as it is. Otherwise it is made to fit the box it is in. */
  whole?: boolean;
  /** Told where the newest piece is. */
  onPiece?: (piece: HTMLElement) => void;
};

export function Preview({ text, fresh = false, whole = false, onPiece }: PreviewOptions & { text: string }) {
  const patches = useMemo(() => readPreview(text), [text]);
  const n = useDrawn(patches, fresh);
  const picture = useMemo(() => pictureOf(patches.slice(0, n)), [patches, n]);
  const box = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const seen = useRef<WeakSet<Element> | null>(null);

  const w = picture?.w ?? 0;
  useLayoutEffect(() => {
    const outer = box.current, inner = paper.current;
    if (!outer || !inner) return;
    let first = true;
    const fit = () => {
      const { offsetHeight: h } = inner, { clientWidth: bw, clientHeight: bh } = outer;
      if (!h || !bw) return;
      // Smaller than a third nobody could tell what it is: then its end is cut off.
      const z = Math.min(1, bw / w, whole ? 1 : Math.max(0.33, bh / h));
      if (first) inner.style.transition = "none"; // it starts at its size; later it makes room, and that is seen
      inner.style.transform = `translateX(${Math.max(0, (bw - w * z) / 2).toFixed(1)}px) scale(${z.toFixed(4)})`;
      if (first) { void inner.offsetWidth; inner.style.transition = ""; first = false; }
      outer.classList.toggle("cut", !whole && h * z > bh + 1);
      if (whole) outer.style.height = `${Math.ceil(h * z)}px`;
    };
    fit();
    const size = new ResizeObserver(fit);
    size.observe(inner);
    size.observe(outer);
    return () => size.disconnect();
  }, [w, whole]);

  // Only what is new comes in, once: movement here means that the agent drew something.
  useLayoutEffect(() => {
    const inner = paper.current;
    if (!inner) return;
    const had = seen.current ?? (fresh ? new WeakSet<Element>([inner]) : null);
    const all = [...inner.querySelectorAll<HTMLElement>("*")];
    seen.current = had ?? new WeakSet([inner]);
    const added = had ? all.filter((el) => !had.has(el) && had.has(el.parentElement!)) : [];
    all.forEach((el) => seen.current!.add(el));
    if (!added.length) return;
    if (!still()) for (const el of added) el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: "ease-out" });
    onPiece?.(added.at(-1)!);
  }, [picture]);

  if (!picture) return null;
  return (
    <div ref={box} className={`pp vc${whole ? " whole" : ""}`} role="img" aria-label={picture.title || "Preview of what it makes"}>
      <div ref={paper} className="pp-paper" style={{ width: w }} inert>
        <Safe turn={n}>
          <JSONUIProvider registry={registry} initialState={picture.spec.state}>
            <Renderer spec={picture.spec} registry={registry} loading={n < patches.length} />
          </JSONUIProvider>
        </Safe>
      </div>
    </div>
  );
}
