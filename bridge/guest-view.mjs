/**
 * What the page of somebody who is not the owner hears about people and conversations: who is there, what is said in the
 * rooms, and the direct conversations they are in themselves. The copilot, its agents and what they say stay with the owner.
 * An admin has the agents, too. What the owner and the copilot say to each other nobody else ever gets.
 */
import { isOwner, manages } from "./roles.mjs";

const OWNERS = /^(copilot_|crew$|approvals?$|question$|activity$|server_join$|voice_(audio|missing)$|actor_left$)/;
const PERSON = ["id", "kind", "name", "role", "pet", "color", "picture", "room", "x", "y", "target_x", "target_y", "pose", "here", "view"];

const isPerson = (actor) => actor?.kind === "human";
const person = (actor) => Object.fromEntries(PERSON.filter((k) => k in actor).map((k) => [k, actor[k]]));
const isIn = (thread, id) => String(thread).startsWith("room:") || (/^dm:/.test(thread) && thread.slice(3).split(":").includes(id));
/** A copilot's words for its own person also reach the room. They are not said to the room, unless it chose the room itself. */
export const isAside = (m) => m.aside ?? /^copilot-/.test(m.sender_id || "");

// Arca's cards, what the copilot's program asks, devices, who is invited, and all that is said between the owner and the copilot, aloud, too
const THEIRS = /^(approvals?|question|phone|people|voice_(audio|missing)|copilot_.*)$/;

/**
 * The copilot as an admin's page has it: whose it is and how it looks. Not a word of its conversation, nor what it does now
 * or where it runs. `asks` is whom the admin writes to when they ask it something: a talk of those two (void-bridge.mjs).
 */
export const shipFor = (s) => (s?.id ? { id: s.id, profile: s.profile, name: `${s.name} (${s.owner_name ? `${s.owner_name.split(" ")[0]}’s` : "the owner’s"})`, color: s.color, status: "connected", owner_id: s.owner_id || "owner", messages: [], asks: `copilot-${s.id}` } : null);

/** `evt` for an admin (roles.mjs): all but what is the owner's alone, and what others say to each other. */
export function forAdmin(evt, id) {
  if (evt?.type === "copilot_state") return { type: evt.type, session: shipFor(evt.session), guest: !evt.session };
  if (evt?.type === "phone" && evt.of === id) return { type: "phone" }; // a device of their own
  if (!evt || THEIRS.test(evt.type)) return null;
  const hears = (m) => isIn(m.thread, id) && !isAside(m);
  if ((evt.type === "message" && !hears(evt.message)) || (evt.type === "delivery" && !isIn(evt.thread, id))) return null;
  const { active_conversation, ...rest } = evt; // who talks with whom
  const quiet = ({ speech, speech_at, ...actor }) => actor; // a person's last words, also those to one other person
  if (rest.type === "things") rest.changed = rest.changed?.map((t) => ({ ...t, data: moneyless(t.data) }));
  if (rest.actors) rest.actors = rest.actors.map(quiet);
  if (rest.type === "actor") rest.actor = quiet(rest.actor);
  if (rest.messages) rest.messages = rest.messages.filter(hears);
  if (rest.threads) rest.threads = rest.threads.filter((t) => isIn(t.id, id)).map(({ last, ...t }) => (last && hears(last) ? { ...t, last } : t));
  return rest;
}

/** What a thing says without its sums of money, which are the owner's alone: no key that ends in `_usd`, and no figure of what is counted in money. */
const FIGURES = new Set(["now", "before", "after"]);
export function moneyless(v) {
  if (Array.isArray(v)) return v.map(moneyless);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !k.endsWith("_usd") && !(v.unit === "money" && FIGURES.has(k))).map(([k, x]) => [k, moneyless(x)]));
}

/** `evt` as `human` may have it. `others` is what it is for people who do not manage. */
export function viewFor(human, id, evt, others = evt) {
  return isOwner(human) ? evt : manages(human) ? forAdmin(evt, id) : forGuest(others, id);
}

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
