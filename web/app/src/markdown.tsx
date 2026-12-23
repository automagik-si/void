import { code } from "@streamdown/code";
import { mermaid } from "@streamdown/mermaid";
import { memo, useSyncExternalStore } from "react";
import { Streamdown } from "streamdown";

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
/** Only words and their shape: HTML stays text, and pictures, links and diagrams, which can load things from outside, are left out. */
export const PlainMarkdown = memo(function PlainMarkdown({ text }: { text: string }) {
  return (
    <Streamdown className="vc-prose" plugins={{ code }} controls={false} linkSafety={{ enabled: false }} mode="static" rehypePlugins={[]} allowedElements={WORDS} unwrapDisallowed>
      {text}
    </Streamdown>
  );
});
