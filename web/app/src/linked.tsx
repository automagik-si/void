/**
 * A link from a chat opens its place here, once (address.ts has its form). It is looked for among what this person sees anyway, so a link shows
 * nobody more than they had. It goes there and presses nothing. What is gone is said in words, over the Void as it is.
 */
import { useEffect, useRef, useState } from "react";
import { isPlace, placeOf, type Kind } from "./address";
import { agentsRead } from "./agent-log";
import type { Card } from "./protocol";
import { isDone } from "./queue";
import { isWorld, small as phone } from "./small";
import { allThings, thingsKnown } from "./things";
import { keyOf as tabOf } from "./tabs";
import { go, home, show } from "./unit";
import { reportOf } from "./worker";

const given = new URLSearchParams(location.search).get("at");
/** Where a link led, for the question's sheet (questions.tsx): that one is shown first, and one that only the terminal takes stands behind it. */
export const led = { to: isPlace(given) ? given : null };

type Said = { says: string; more?: string } | null;
const NOT_YOURS = "This is not here any more, or not open to you.";

/** The page is still opening: waits for a part of it. False when it does not come. */
async function until(is: () => unknown, ms = 15_000) {
  for (const end = Date.now() + ms; !is(); await new Promise((r) => setTimeout(r, 60))) if (Date.now() > end) return false;
  return true;
}
/** The tab that opened may still show a terminal in the place of its words. */
const words = () => show(tabOf(window.VoidUnit!.aim()));
const ask = async (from: string) => (await fetch(from, { cache: "no-store" })).json();
const keyOf = (c: Card) => { const root = c.spec.elements[c.spec.root]; return root?.type === "Thing" ? String(root.props?.id) : c.id; };

const OPENS: Record<Kind, (at: string, cards: () => Card[] | null) => Promise<Said>> = {
  async card(at, cards) {
    if (!await until(() => cards() && thingsKnown())) throw new Error("late");
    const card = cards()!.find((c) => placeOf("card", keyOf(c)) === at), done = card ? undefined : allThings().find((t) => isDone(t.data) && placeOf("card", t.id) === at);
    if (done) return { says: `“${String(done.data.title ?? done.id)}” is finished.`, more: reportOf(done.data) };
    if (!card) return { says: NOT_YOURS };
    const field = window.VoidField!, start = document.getElementById("app-start");
    const stands = () => (isWorld() ? document.querySelector(`.pw-page[data-card="${CSS.escape(card.id)}"]`) : field.card(card.id)); // the world view has its own places for them (world.tsx)
    if (!await until(() => stands() && (!start?.isConnected || start.classList.contains("over")))) throw new Error("late"); // a phone first goes back to where it was
    if (phone.matches) {
      await until(agentsRead, 3000); // whose tab it is
      field.read(card.id, true); // behind its page: there one finds it on the way back
      dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { card: card.id } })); // there the card is the top of its tab
      return words(), null;
    }
    const behind = field.card(card.id)!.el.querySelector<HTMLElement>(".vt-behind h2 button"); // one that stands short in the queue unfolds, as when the arrows lead there
    behind?.click();
    setTimeout(() => field.visit(card.id), behind ? 120 : 0);
    return null;
  },
  async question(at) {
    const d = await ask(`/api/questions?at=${at}`);
    if (!d.ok) return { says: NOT_YOURS };
    return d.question?.at === at ? null : { says: "This is settled already.", more: d.question ? "Something else waits for you now." : "Nothing waits for you now." };
  },
  async talk(at) {
    if (at === "talk") return home(), window.VoidCopilot?.terminal?.(false), null;
    const d = await ask("/api/crew"), one = d.ok && d.agents.find((a: { id: string }) => placeOf("talk", a.id) === at);
    if (!one) return home(), { says: NOT_YOURS };
    return go({ to: "agent", id: one.id, title: one.title }, false), words(), null;
  },
  async terminal(at) {
    const d = await ask("/api/hc/terminals");
    if (d.error === "owner_only") return { says: NOT_YOURS };
    if (at === "terminal") {
      if (!await until(() => window.VoidCopilot?.get()?.hc_id && window.VoidCopilot.get()!.status === "connected" && window.VoidWorkbench)) return { says: "This terminal is not open now." };
      return window.VoidCopilot!.terminal!(), null;
    }
    if (!d.ok) throw new Error("late");
    const one = d.terminals.find((t: { id: string }) => placeOf("terminal", t.id) === at);
    if (!one) return { says: "This terminal has ended." };
    return window.VoidWorkbench!.openTab(one.id), null;
  },
};

export function Linked({ cards, ready }: { cards: Card[]; ready: boolean }) {
  const now = useRef<Card[] | null>(null), [said, setSaid] = useState<Said>(null);
  now.current = ready ? cards : null;
  useEffect(() => {
    if (given === null) return;
    void (async () => {
      try {
        await until(() => window.VoidViewer?.());
        setSaid(isPlace(given) ? await OPENS[given.split("-")[0] as Kind](given, () => now.current) : { says: "This link leads to no place in Void." });
      } catch { return setSaid({ says: "Void could not open this link yet.", more: "Load the page again to try once more." }); } // the address stays for that
      // It counts once: loaded again, the page stays where the person went since.
      const url = new URL(location.href);
      url.searchParams.delete("at");
      history.replaceState(history.state, "", url);
    })();
  }, []);
  return said && (
    <aside className="lk" role="status">
      <p><b>{said.says}</b>{said.more && <span>{said.more}</span>}</p>
      <button type="button" onClick={() => setSaid(null)}>Close</button>
    </aside>
  );
}
