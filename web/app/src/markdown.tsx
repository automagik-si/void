import { code } from "@streamdown/code";
import { mermaid } from "@streamdown/mermaid";
import { memo, useSyncExternalStore } from "react";
import { Streamdown } from "streamdown";

const root = document.documentElement;
const watchTheme = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
};
const plugins = { code, mermaid };
const controls = { table: false, code: { copy: true, download: false }, mermaid: { fullscreen: true, copy: false, download: false, panZoom: false } };

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const day = useSyncExternalStore(watchTheme, () => root.dataset.theme === "day");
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
