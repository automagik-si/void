/**
 * The owner's answer on a card goes to whoever works on it, by the way words in an agent's panel take: a turn of the copilot,
 * which passes them on. An admin's goes to the copilot itself, which decides what comes of it. The card sees how far it got as `live.answer`: { text, at, state, by }; `by` is an admin's name.
 */
import { isDone } from "../web/app/src/queue.ts";
import { isOwner, manages } from "./roles.mjs";

const MAX_ANSWER = 4000;
const fail = (status, error, message) => ({ ok: false, status, error, message });

/** The names in a thing's `agent`: one or a list, each a text or { id, as }. */
const namesOf = (agent) => [agent].flat().map((n) => n?.id ?? n).filter((n) => typeof n === "string" && n);

export function createCardAnswers({
  agents, // () => the crew as it is now
  waiting, // (agent id) => [{ words }] that have not reached it yet, or null when nothing is known of it
  send, // (words, { human, agent, sent }) => what sendHumanMessage answers; sent(ok): whether the copilot's terminal took them
  show, // (thing id, answer) => the card gets it
  overseer = async () => null, // (human, thing, words, via) => { to, at } when it answers an overseer's question (overseers.mjs)
  thing: thingOf = () => null, // (id) => the thing as it is now
}) {
  const last = new Map(); // thing id -> its last answer: { to, words, answer }
  function move(id, one, state) {
    if (last.get(id) !== one || one.answer.state === state) return; // answered again meanwhile
    one.answer = { ...one.answer, state };
    show(id, one.answer);
  }

  return {
    /**
     * The owner's own words from outside Void, `via` "WhatsApp", as the answer to the question they were sent: `asked` is { card, id?, text }. Who calls
     * this has made sure that the words are the owner's. An overseer gets them as from the card; any other question is the copilot's, who reads the
     * message itself, so nothing is sent twice. Null when that question does not stand there any more: then these words close nothing.
     */
    async from(human, { card, id, text }, words, via) {
      const thing = thingOf(card), ask = thing?.data?.ask, said = typeof words === "string" ? words.trim() : "";
      if (!isOwner(human) || !said || said.length > MAX_ANSWER || !ask?.text || ask.text !== text || ask.id !== id || isDone(thing.data)) return null;
      const title = String(thing.data.title ?? card), taken = await overseer(human, thing, said, via);
      if (taken?.changed) return null;
      if (taken) { show(card, { text: said, ...taken, state: "waiting" }); return { title, sent() {} }; }
      const one = { to: null, words: said, answer: { text: said, at: new Date().toISOString(), state: "on its way" } };
      last.set(card, one);
      show(card, one.answer);
      return { title, sent: () => move(card, one, "delivered") };
    },
    /** `pressed`: with a button of the page itself, not from a face, whose words an agent may have written. */
    async act(_name, { text, question, asked }, thing, human, pressed = false) {
      if (!manages(human)) return fail(403, "owner_only", "Only who manages this Void can answer.");
      const said = typeof text === "string" ? text.trim() : "";
      if (!said) return fail(400, "text_required", "There was nothing to send.");
      if (said.length > MAX_ANSWER) return fail(400, "too_long", `An answer has at most ${MAX_ANSWER} letters.`);
      // It answers what the person saw, and nothing that came there since.
      const changed = () => fail(409, "question_changed", "The question is another one now. Read it again.");
      // Two questions may have the same words, so the page also says which one it showed.
      if ((question !== undefined && question !== thing.data?.ask?.text) || (asked !== undefined && asked !== thing.data?.ask?.id)) return changed();
      const taken = pressed && question !== undefined ? await overseer(human, thing, said) : null;
      if (taken?.changed) return changed();
      if (taken) { show(thing.id, { text: said, ...taken, state: "waiting" }); return { ok: true }; }
      const crew = await agents();
      const its = namesOf(thing.data?.agent).map((n) => crew.find((a) => a.id === n || a.title === n)).filter(Boolean);
      const agent = isOwner(human) ? its.find((a) => !a.ended_at) ?? its[0] ?? null : null;
      const title = String(thing.data?.title ?? thing.id).replace(/\s+/g, " ").trim().slice(0, 120);
      const words = `Answer on the card “${title}”: ${said}`;
      const one = { to: agent?.id ?? null, words, answer: { text: said, at: new Date().toISOString(), state: "on its way", ...(!isOwner(human) && { by: human.name }) } };
      const out = send(words, { human, agent, sent: (ok) => { if (!ok) move(thing.id, one, "not sent"); else if (!agent) move(thing.id, one, "delivered"); } });
      if (!out.ok || !out.delivered) return fail(503, "not_sent", "Your copilot is not there, so nobody got it.");
      last.set(thing.id, one);
      show(thing.id, one.answer);
      if (agent) await agents(); // its panel hears that the words are on their way
      return { ok: true };
    },
    /** The crew changed: an answer is delivered once it no longer waits for its agent. */
    arrived() {
      for (const [id, one] of last) {
        if (!one.to || one.answer.state !== "on its way") continue;
        const left = waiting(one.to);
        if (left && !left.some((w) => one.words.startsWith(w.words))) move(id, one, "delivered");
      }
    },
  };
}
