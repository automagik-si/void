/**
 * What the page of somebody who is not the owner hears about people and conversations: who is there, what is said in the
 * rooms, and the direct conversations they are in themselves. The copilot, its agents and what they say stay with the owner.
 */
const OWNERS = /^(copilot_|crew$|approvals?$|activity$|server_join$|voice_audio$|actor_left$)/;
const PERSON = ["id", "kind", "name", "role", "pet", "color", "picture", "room", "x", "y", "target_x", "target_y", "pose"];

const isPerson = (actor) => actor?.kind === "human";
const person = (actor) => Object.fromEntries(PERSON.filter((k) => k in actor).map((k) => [k, actor[k]]));
const isIn = (thread, id) => String(thread).startsWith("room:") || (/^dm:/.test(thread) && thread.slice(3).split(":").includes(id));
/** A copilot's words for its own person also reach the room. They are not said to the room, unless it chose the room itself. */
export const isAside = (m) => m.aside ?? /^copilot-/.test(m.sender_id || "");

/** `evt` as `id` may have it; null: nothing. */
export function forGuest(evt, id) {
  if (!evt || OWNERS.test(evt.type)) return null;
  const hears = (m) => isIn(m.thread, id) && !isAside(m);
  if (evt.type === "actor") return isPerson(evt.actor) ? { ...evt, actor: person(evt.actor) } : null;
  if (evt.type === "message" && !hears(evt.message)) return null;
  if (evt.type === "delivery" && !isIn(evt.thread, id)) return null;
  const { active_conversation, paired_agents, ...rest } = evt;
  if (rest.actors) rest.actors = rest.actors.filter(isPerson).map(person);
  if (rest.messages) rest.messages = rest.messages.filter(hears);
  if (rest.threads) rest.threads = rest.threads.filter((t) => isIn(t.id, id)).map(({ last, ...t }) => t);
  return rest;
}
