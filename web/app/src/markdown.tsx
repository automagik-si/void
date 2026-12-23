import type { CodeHighlighterPlugin } from "@streamdown/code";
import type { DiagramPlugin } from "@streamdown/mermaid";
import { memo, useSyncExternalStore } from "react";
import { Streamdown, type Components } from "streamdown";

const root = () => document.documentElement; // asked when it is drawn, so that tests can load this without a page
const watchTheme = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(root(), { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
};
// What colours code and draws diagrams is a third of all the page has. It comes with the first text that has some, so the page starts without it.
let shiki: CodeHighlighterPlugin | undefined;
const code: CodeHighlighterPlugin = {
  name: "shiki", type: "code-highlighter", supportsLanguage: () => true, getSupportedLanguages: () => [], getThemes: () => ["github-light", "github-dark"],
  highlight(what, tell) {
    if (shiki) return shiki.highlight(what, tell);
    void import("@streamdown/code").then((m) => { const now = (shiki = m.code).highlight(what, tell); if (now) tell?.(now); }).catch(() => {}); // without it the code stands there in one colour
    return null;
  },
};
const mermaid: DiagramPlugin = {
  name: "mermaid", type: "diagram", language: "mermaid",
  getMermaid(config) {
    let now = config;
    return { initialize(next) { now = next; }, render: async (id, text) => (await import("@streamdown/mermaid")).mermaid.getMermaid(now).render(id, text) };
  },
};
const plugins = { code, mermaid };
const controls = { table: false, code: { copy: true, download: false }, mermaid: { fullscreen: true, copy: false, download: false, panZoom: false } };

/** `components`: how links and pictures are drawn. `soft`: new words come up softly, without a block at the end. */
export const Markdown = memo(function Markdown({ text, streaming = false, soft = false, components }: { text: string; streaming?: boolean; soft?: boolean; components?: Components }) {
  const day = useSyncExternalStore(watchTheme, () => root().dataset.theme === "day");
  return (
    <Streamdown
      className="vc-prose"
      plugins={plugins}
      controls={controls}
      linkSafety={{ enabled: false }}
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      caret={streaming && !soft ? "block" : undefined}
      animated={soft ? { animation: "fadeIn", duration: 260, stagger: 12 } : undefined}
      components={components}
      mermaid={{ config: { theme: day ? "neutral" : "dark", fontFamily: "DM Sans, sans-serif" } }}
    >
      {text}
    </Streamdown>
  );
});

const WORDS = ["p", "strong", "em", "del", "code", "pre", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr", "br", "table", "thead", "tbody", "tr", "th", "td"];
type Node = { type: string; value?: string; tagName?: string; properties?: Record<string, string>; children?: Node[] };
/** Puts what `find` finds in the words, but not in code, into a `mark` that `Draw` draws. */
export type Marks = { find(words: string): { at: number; end: number; key: string }[]; Draw(props: { "data-who"?: string; children?: React.ReactNode }): React.ReactNode };
const marked = (find: Marks["find"]) => () => function mark(node: Node) {
  node.children = node.children?.flatMap((child) => {
    if (child.type !== "text") { if (child.tagName !== "code") mark(child); return [child]; }
    const words = child.value!, parts: Node[] = [];
    let done = 0;
    for (const { at, end, key } of find(words)) {
      parts.push({ type: "text", value: words.slice(done, at) }, { type: "element", tagName: "mark", properties: { dataWho: key }, children: [{ type: "text", value: words.slice(at, end) }] });
      done = end;
    }
    return [...parts, { type: "text", value: words.slice(done) }];
  });
};
/** Only words and their shape: HTML stays text, and pictures, links and diagrams, which can load things from outside, are left out. */
export const PlainMarkdown = memo(function PlainMarkdown({ text, marks }: { text: string; marks?: Marks }) {
  return (
    <Streamdown className="vc-prose" plugins={{ code }} controls={false} linkSafety={{ enabled: false }} mode="static" rehypePlugins={marks ? [marked(marks.find)] : []} components={marks && ({ mark: marks.Draw } as Components)}
      allowedElements={marks ? [...WORDS, "mark"] : WORDS} unwrapDisallowed>
      {text}
    </Streamdown>
  );
});
