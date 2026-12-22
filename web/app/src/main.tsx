/**
 * The conversation and the canvas. `copilot.js` owns the session, the input and the voice call; it publishes
 * `window.VoidChatState` and fires `void-chat` whenever that changes.
 */
import { JSONUIProvider, Renderer } from "@json-render/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Markdown } from "./markdown";
import { applyPatches, readReply, START, type Layout } from "./protocol";
import { registry, reply } from "./registry";

type Message = { id: string; from: "human" | "copilot"; author?: string; text: string };
type ChatState = { host: HTMLElement; name: string; messages: Message[]; streaming: string } | null;
declare global { interface Window { VoidChatState?: ChatState; VoidMarkdown?: (el: HTMLElement, text: string | null) => void } }

const subscribe = (changed: () => void) => {
  addEventListener("void-chat", changed);
  return () => removeEventListener("void-chat", changed);
};
const actions = { reply: (params: Record<string, unknown>) => reply(String(params.text ?? "")) };

const LAYOUT_KEY = "void.chat.layout";
function savedLayout(): Layout {
  try { return { ...START.layout, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") }; } catch { return START.layout; }
}

const Line = memo(function Line({ from, author, text, streaming = false, onShow }: {
  from: string; author: string; text: string; streaming?: boolean; onShow?: () => void;
}) {
  if (from === "human") return <div className="vc-line human">{text}</div>;
  const { prose, patches } = readReply(text, streaming);
  const drew = patches.some((p) => !p.path.startsWith("/layout"));
  if (!prose && !drew) return null;
  return (
    <div className="vc-line copilot">
      <span className="vc-author">{author}</span>
      {prose && <Markdown text={prose} streaming={streaming} />}
      {drew && !streaming && <button type="button" className="vc-drew" onClick={onShow}>On the canvas</button>}
    </div>
  );
});

/** Follow new words, unless the reader has scrolled up. */
function useFollow(host: HTMLElement | undefined, body: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!host || !body.current) return;
    let follow = true;
    const onScroll = () => { follow = host.scrollHeight - host.scrollTop - host.clientHeight < 60; };
    const toEnd = () => { if (follow) host.scrollTop = host.scrollHeight; };
    const grown = new ResizeObserver(toEnd);
    grown.observe(body.current);
    grown.observe(host);
    host.addEventListener("scroll", onScroll, { passive: true });
    toEnd();
    return () => { grown.disconnect(); host.removeEventListener("scroll", onScroll); };
  }, [host, body]);
}

function App() {
  const chat = useSyncExternalStore(subscribe, () => window.VoidChatState ?? null);
  const body = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState(-1);
  const [start] = useState(() => ({ ...START, layout: savedLayout() }));
  useFollow(chat?.host, body);

  const settled = useMemo(
    () => (chat?.messages ?? []).filter((m) => m.from === "copilot").reduce((s, m) => applyPatches(s, readReply(m.text).patches), start),
    [chat?.messages, start],
  );
  const { spec, artifact, layout } = useMemo(
    () => applyPatches(settled, chat?.streaming ? readReply(chat.streaming, true).patches : []),
    [settled, chat?.streaming],
  );
  const open = Boolean(chat && spec?.elements[spec.root] && closed !== artifact);

  useLayoutEffect(() => {
    const css = document.documentElement.style;
    css.setProperty("--chat-width", `${layout.chatWidth}px`);
    css.setProperty("--chat-text", `${layout.textSize}px`);
    css.setProperty("--canvas-share", String(layout.canvasShare));
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* private window */ }
  }, [layout.chatWidth, layout.textSize, layout.canvasShare]);
  // The canvas is as tall as what is on it, up to its share; the chat takes the rest.
  const canvas = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    document.body.classList.toggle("canvas-open", open);
    if (!canvas.current) return;
    const fit = new ResizeObserver(([entry]) => {
      document.documentElement.style.setProperty("--canvas-height", `${entry!.borderBoxSize[0]!.blockSize}px`);
    });
    fit.observe(canvas.current);
    return () => fit.disconnect();
  }, [open]);

  if (!chat) return null;
  const show = () => setClosed(-1);
  return (
    <>
      {open && (
        <section id="void-canvas" ref={canvas} className="vc" aria-label="Canvas">
          <button type="button" className="vc-close" aria-label="Close the canvas" onClick={() => setClosed(artifact)}>×</button>
          <div className="vc-artifact">
            <JSONUIProvider key={artifact} registry={registry} initialState={spec!.state} handlers={actions}>
              <Renderer spec={spec} registry={registry} loading={Boolean(chat.streaming)} />
            </JSONUIProvider>
          </div>
        </section>
      )}
      {createPortal(
        <div ref={body} className="vc vc-chat">
          {chat.messages.map((m) => <Line key={m.id} from={m.from} author={m.author || chat.name} text={m.text} onShow={show} />)}
          {chat.streaming && <Line from="copilot" author={chat.name} text={chat.streaming} streaming />}
        </div>,
        chat.host,
      )}
    </>
  );
}

const mount = document.createElement("div");
document.body.append(mount);
createRoot(mount).render(<App />);

// The plain scripts beside this one draw agents' markdown with the chat's own renderer.
const drawn = new WeakMap<HTMLElement, Root>();
window.VoidMarkdown = (el, text) => {
  if (text === null) return drawn.get(el)?.unmount(); // The element is going away.
  const root = drawn.get(el) ?? createRoot(el);
  drawn.set(el, root);
  root.render(<Markdown text={text} />);
};
dispatchEvent(new Event("void-markdown"));
