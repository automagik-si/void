/**
 * What the copilot, or Void itself, writes to the owner outside Void can carry the address of the place it is about. Only what is there gets
 * one. The address tells no name and gives no right (web/app/src/address.ts).
 */
import { pathTo, placeOf } from "../web/app/src/address.ts";

/**
 * `origin`: where the owner reaches this Void from their phone, or "". `card(id)`: what the page knows a card by, or null. `waits(address?)`: the
 * place of the question that waits in that terminal, or of the one that is shown, or null. `asks(card)`: the question that stands on a card, { id?, text }, or null.
 */
export function createLinks({ origin, card, agents, terminal, waits, asks = () => null }) {
  const at = (place) => (origin ? origin + pathTo(place) : "");
  async function placeNamed(about) {
    if (about === "question") return waits();
    if (about === "talk" || about === "terminal") return about;
    const its = card(about);
    if (its) return placeOf("card", its);
    if ((await agents()).some((a) => a.id === about)) return placeOf("talk", about);
    return terminal(about) ? waits(about) ?? placeOf("terminal", about) : null;
  }
  /** What a card asks now, so that the answer can find the very same question: { card, id?, text }, or null. */
  function askedOn(about) {
    const its = card(about), q = its && asks(its);
    return q ? { card: its, ...(q.id && { id: q.id }), text: q.text } : null;
  }
  return {
    at,
    /** `about` as the copilot says it: a card's id, an agent's id, a terminal's address, "question", "talk" or "terminal". `asks` comes along when that card asks something. */
    async to(about) {
      const place = typeof about === "string" && about.trim() ? await placeNamed(about.trim()) : null;
      if (place) { const asks = askedOn(about.trim()); return { ok: true, link: at(place), ...(asks && { asks }) }; }
      return about === "question" ? { ok: false, error: "nothing_waits", message: "Not sent: no question waits for your human now." }
        : { ok: false, error: "no_such_place", message: "Not sent: there is no such place. about is the id of a card or of an agent, the address of a terminal, or \"question\", \"talk\" or \"terminal\"." };
    },
  };
}
