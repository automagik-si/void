import { code } from "@streamdown/code";
import { mermaid } from "@streamdown/mermaid";
import { memo, useSyncExternalStore } from "react";
import { Streamdown, type Components } from "streamdown";

const root = () => document.documentElement; // asked when it is drawn, so that tests can load this without a page
const watchTheme = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(root(), { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
};
const plugins = { code, mermaid };
const controls = { table: false, code: { copy: true, download: false }, mermaid: { fullscreen: true, copy: false, download: false, panZoom: false } };

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const day = useSyncExternalStore(watchTheme, () => root().dataset.theme === "day");
  return (
    <Streamdown
      className="vc-prose"
      plugins={plugins}
      controls={controls}
      linkSafety={{ enabled: false }}
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      caret={streaming ? "block" : undefined}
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
