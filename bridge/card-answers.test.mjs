/** The owner's answer on a card: who gets it, what the card is told of it, and who may give one. */
import assert from "node:assert/strict";
import { createWorld } from "../web/app/checks/world.mjs";
import { createCardAnswers } from "./card-answers.mjs";
import { createThings } from "./things.mjs";

const crew = [
  { id: "a1", title: "Paint it", ended_at: "2026-01-01T00:00:00Z" },
  { id: "b2", title: "Paint it again", ended_at: null },
];
const sent = [], events = [];
let waits = null; // what has not reached the agent
let there = true;
const answers = createCardAnswers({
  agents: async () => crew,
  waiting: () => waits,
  send: (words, { human, agent, sent: took }) => { if (!there) return { ok: false, status: 404 }; sent.push({ words, by: human.name, to: agent?.id ?? null, took }); return { ok: true, delivered: true }; },
  show: (id, now) => things.setAnswer(id, now), thing: (id) => things.get(id),
});
const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onAnswer: answers.act, onEvent: (evt, others) => events.push({ evt, others }) });
await things.define({ kind: "job", actions: ["answer"] });
await things.define({ kind: "mute", actions: [] });
await things.put({ id: "two", kind: "job", data: { title: "The\n door", agent: ["Paint it", { id: "Paint it again", as: "Second" }] } });
await things.put({ id: "over", kind: "job", data: { title: "Old", agent: "a1" } });
await things.put({ id: "none", kind: "job", data: { title: "Free", agent: "t9w7" } });
await things.put({ id: "quiet", kind: "mute", data: { title: "Quiet" } });

const owner = { id: "ada", name: "Ada", role: "owner" }, guest = { id: "bob", name: "Bob", role: "collaborator" };
const http = async (route, human, body) => (await things.handleHttp(new Request(`http://void${route}`, body && { method: "POST", body: JSON.stringify(body) }), new URL(`http://void${route}`), { human })).json();
const say = (id, args, human = owner) => http("/api/things/act", human, { from: id, id, name: "answer", args });
const live = async (id, human = owner) => (await http("/api/things", human)).live[id];

// Refused, and nothing goes anywhere.
for (const [id, args, human, error] of [["two", { text: "yes" }, guest, "owner_only"], ["two", { text: "yes" }, null, "owner_only"], ["two", { text: "  " }, owner, "text_required"], ["two", {}, owner, "text_required"], ["two", { text: 7 }, owner, "text_required"], ["two", { text: "x".repeat(4001) }, owner, "too_long"], ["quiet", { text: "yes" }, owner, "no_such_action"]]) assert.equal((await say(id, args, human)).error, error);
there = false;
assert.equal((await say("two", { text: "yes" })).error, "not_sent");
there = true;
assert.deepEqual([sent.length, await live("two")], [0, undefined]);

// It goes to the one still at work, says which card it is about, and only the owner sees it.
events.length = 0;
assert.equal((await say("two", { text: " blue\nplease " })).ok, true);
assert.deepEqual([sent[0].words, sent[0].by, sent[0].to], ["Answer on the card “The door”: blue\nplease", "Ada", "b2"]);
assert.deepEqual([(await live("two")).answer.text, (await live("two")).answer.state], ["blue\nplease", "on its way"]);
assert.equal(await live("two", guest), undefined);
assert.ok(events.length && events.every((e) => e.others === null), "a guest's page hears nothing of it");
things.setLive("two", { doing: "Mixing" });
assert.deepEqual(Object.keys(await live("two")), ["doing", "answer"]);
assert.deepEqual(events.at(-1).others.live, { two: { doing: "Mixing" } });

// Delivered once the agent's transcript has it, and gone when the card is written after that, not before.
sent[0].took(true);
assert.equal((await live("two")).answer.state, "on its way", "the copilot has it, the agent not yet");
await things.put({ id: "two", data: { ...things.get("two").data, note: "still mixing" } });
assert.equal((await live("two")).answer.state, "on its way");
answers.arrived();
assert.equal((await live("two")).answer.state, "on its way", "of an agent nothing is known of, nothing is claimed");
waits = [{ words: sent[0].words }];
answers.arrived();
assert.equal((await live("two")).answer.state, "on its way");
waits = [{ words: "something else" }];
answers.arrived();
assert.equal((await live("two")).answer.state, "delivered");
await things.put({ id: "two", data: { ...things.get("two").data, note: "blue" } });
assert.deepEqual(await live("two"), { doing: "Mixing" });

// An admin's goes to the copilot, not to the agent.
await say("two", { text: "red" }, { id: "human-c", name: "Cy", role: "admin" });
assert.deepEqual([sent[1].by, sent[1].to, (await live("two")).answer.by], ["Cy", null, "Cy"]);
sent.splice(1);

// An ended agent still gets it; where no subagent works it is the copilot's, whose terminal may refuse it.
await say("over", { text: "again" });
await say("none", { text: "go" });
assert.deepEqual(sent.slice(1).map((s) => s.to), ["a1", null]);
const [old, now] = [sent[2], (await say("none", { text: "stop" }), sent[3])];
now.took(false);
old.took(true);
assert.deepEqual([(await live("none")).answer.text, (await live("none")).answer.state], ["stop", "not sent"], "an older answer does not speak for the newer one");

// The owner's words from outside Void, to the very question they were sent. The copilot reads them there, so nothing is sent to it twice.
await things.put({ id: "ask", kind: "job", data: { title: "Paint", ask: { id: "q_1", text: "Red?" }, agent: "b2" } });
await things.put({ id: "closed", kind: "job", data: { title: "Old", state: "done", ask: { text: "Red?" } } });
const before = sent.length, asked = { card: "ask", id: "q_1", text: "Red?" };
for (const [who, about, words] of [[guest, asked, "yes"], [{ ...owner, role: "admin" }, asked, "yes"], [null, asked, "yes"], [owner, asked, "  "], [owner, asked, "x".repeat(4001)], [owner, { ...asked, id: "q_2" }, "yes"], [owner, { ...asked, id: undefined }, "yes"], [owner, { ...asked, text: "Blue?" }, "yes"], [owner, { ...asked, card: "gone" }, "yes"], [owner, { card: "closed", text: "Red?" }, "yes"]])
  assert.equal(await answers.from(who, about, words, "WhatsApp"), null, JSON.stringify([who?.role, about, words.slice(0, 5)]));
assert.equal(await live("ask"), undefined);
const went = await answers.from(owner, asked, " Yes, red ", "WhatsApp");
assert.deepEqual([went.title, (await live("ask")).answer.text, (await live("ask")).answer.state], ["Paint", "Yes, red", "on its way"]);
went.sent();
assert.deepEqual([(await live("ask")).answer.state, sent.length], ["delivered", before]);
console.log("card answers: ok");
