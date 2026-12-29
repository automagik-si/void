/**
 * What the page of somebody who is not the owner hears about people and conversations: who is there, what is said in the
 * rooms, and the direct conversations they are in themselves. The copilot, its agents and what they say stay with the owner.
 * An admin has the agents, too. What the owner and the copilot say to each other nobody else ever gets.
 */
import { isOwner, isVisitor, manages } from "./roles.mjs";

const OWNERS = /^(copilot_|crew$|approvals?$|question$|visits$|activity$|server_join$|voice_(audio|missing)$|actor_left$)/;
const PERSON = ["id", "kind", "name", "role", "pet", "color", "picture", "room", "x", "y", "target_x", "target_y", "pose", "here", "view"];

const isPerson = (actor) => actor?.kind === "human";
const person = (actor) => Object.fromEntries(PERSON.filter((k) => k in actor).map((k) => [k, actor[k]]));
const isIn = (thread, id) => String(thread).startsWith("room:") || (/^dm:/.test(thread) && thread.slice(3).split(":").includes(id));
/** A copilot's words for its own person also reach the room. They are not said to the room, unless it chose the room itself. */
export const isAside = (m) => m.aside ?? /^copilot-/.test(m.sender_id || "");

// Arca's cards, what the copilot's program asks, devices, who is invited, and all that is said between the owner and the copilot, aloud, too
const THEIRS = /^(approvals?|question|phone|people|visits|voice_(audio|missing)|copilot_.*)$/;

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
  if (rest.actors) rest.actors = rest.actors.map(quiet);
  if (rest.type === "actor") rest.actor = quiet(rest.actor);
  if (rest.messages) rest.messages = rest.messages.filter(hears);
  if (rest.threads) rest.threads = rest.threads.filter((t) => isIn(t.id, id)).map(({ last, ...t }) => (last && hears(last) ? { ...t, last } : t));
  return moneyless(livesFor({ role: "admin" }, rest));
}

/**
 * What anything says without its sums of money, which are the owner's alone. A sum is what stands under a key that ends in `_usd`, and everything
 * that stands beside `unit: "money"`. Of a thing, as a chart, stays what it is called and how it is drawn (`DRAWN`); of a value of the river nothing.
 * docs/RIVER.md and the skill say this to who writes one: a sum in plain words nobody can find.
 */
const DRAWN = new Set("unit title note as field kind by name from to add where days shows order wide hide of why number lever state at ready_at offered_at asked_at on_at ends_at ended_at".split(" "));
export function moneyless(v, stays = DRAWN) {
  if (Array.isArray(v)) return v.map((x) => moneyless(x, stays));
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !k.endsWith("_usd") && !(v.unit === "money" && !stays.has(k))).map(([k, x]) => [k, moneyless(x, stays)]));
}
const ONLY = new Set(["unit"]);
/** The same of a value of the river (river.mjs `seenBy`). */
export const withoutSums = (value) => moneyless(value, ONLY);

/**
 * What is live of a thing, as this reader may have it: the one place where that is decided, for pages, faces and agents alike. `others` is what the
 * plugin says instead to who is not the owner, where a value was already made into words (plugins/facts). What a card names is only for who manages this Void.
 */
export function liveFor(human, now) {
  if (!now) return now ?? null;
  const { others, ...mine } = now;
  if (isOwner(human)) return others ? mine : now;
  if (manages(human)) return moneyless({ ...mine, ...others });
  const { facts, waits, typed, ...rest } = mine;
  return moneyless(rest);
}
const livesFor = (human, evt) => (evt?.live ? { ...evt, live: Object.fromEntries(Object.entries(evt.live).map(([id, now]) => [id, liveFor(human, now)])) } : evt);

/** `evt` as `human` may have it. `others` is what it is for people who do not manage. */
export function viewFor(human, id, evt, others = evt) {
  if (isOwner(human)) return evt?.live && Object.values(evt.live).some((now) => now?.others) ? livesFor(human, evt) : evt;
  return manages(human) ? forAdmin(evt, id) : isVisitor(human) ? forVisitor(forGuest(others, id)) : forGuest(others, id);
}

/** What the page of somebody from another space hears of: what stands here, who is here, and what is said to everybody. Nothing else, also of what comes to be later. */
const VISITORS = new Set(["init", "presence", "actor", "message", "things", "canvas", "space_active"]), ROOM = "room:void";
function forVisitor(evt) {
  if (!evt || (evt.type && !VISITORS.has(evt.type)) || (evt.message && evt.message.thread !== ROOM)) return null;
  if (evt.type === "space_active") return { type: evt.type, space: lookOf(evt.space), spaces: [] };
  const { rooms, threads, ...rest } = evt;
  if (rest.messages) rest.messages = rest.messages.filter((m) => m.thread === ROOM);
  return { ...rest, ...(rooms && { rooms: Array.isArray(rooms) ? rooms.filter((r) => r.id === "void") : [] }), ...(threads && { threads: threads.filter((t) => t.id === ROOM) }) };
}
/** Of the look of this space only the look: not where it is on the computer. */
export const lookOf = (space) => (space ? { name: space.name, tokens: space.tokens } : null);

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
  return moneyless(livesFor(null, rest));
}
