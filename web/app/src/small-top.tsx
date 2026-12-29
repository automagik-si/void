/** A phone's top bar has room for what one needs on the way: oneself, what waits, and the chat. Day and night, the workbench and the version stand behind one's own picture there. */
import { useEffect } from "react";
import { isWorld } from "./small";

export function useSmallTop(small: boolean) {
  useEffect(() => {
    const bar = document.querySelector(".top-actions"), brand = document.querySelector(".brand"), panel = document.getElementById("profile-panel"), version = document.getElementById("void-version");
    if (!small || !bar || !brand || !panel) return;
    const moved = ["btn-workbench", "btn-theme"].map((id) => document.getElementById(id)).filter((e) => e !== null), more = document.createElement("div");
    more.className = "pp-more";
    more.append(...moved, ...(version ? [version] : []));
    const world = isWorld(), other = Object.assign(document.createElement("button"), { type: "button", className: "quiet-pill", textContent: world ? "Go back to the list of cards" : "Show one card at a time" });
    other.onclick = () => location.assign(`/matrix?phone=${world ? "list" : "world"}`);
    more.append(other);
    panel.querySelector("header")?.after(more);
    const away = (e: Event) => { if ((e.target as Element).id === "btn-workbench") panel.hidePopover?.(); };
    more.addEventListener("click", away);
    return () => { bar.prepend(...moved); if (version) brand.append(version); more.remove(); };
  }, [small]);
}
