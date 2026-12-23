import { expect, test } from "bun:test";
import type { Agent } from "./crew";
import { aimAt, allOf, asked, CLAUDE, closeTab, keyOf, openOf, openTab, turnsOf, withoutCard, type Aim, type Tabs } from "./tabs";

const agent = (id: string, title: string, more: Partial<Agent> = {}) => ({ id, title, state: "working", started_at: "2030-01-01T10:00:00Z", ended_at: null, ...more }) as Agent;
const card = { id: "sign-in", title: "The sign-in" };

test("a card with one agent leads to that agent, by its id or its title, also when it has finished", () => {
  const crew = [agent("a1", "Fix", { state: "done", ended_at: "2030-01-01T11:00:00Z" }), agent("a2", "Fix", { started_at: "2030-01-01T12:00:00Z" }), agent("a3", "Draw")];
  expect(aimAt(card, { agent: "a1" }, crew)).toEqual({ to: "agent", id: "a1", title: "Fix", card });
  expect(aimAt(card, { agent: "Fix" }, crew)).toMatchObject({ to: "agent", id: "a2" });
  expect(aimAt(card, { agent: [{ id: "a3" }] }, crew)).toMatchObject({ to: "agent", id: "a3" });
});

test("a card without an agent, with several, or with one nobody knows leads to Claude, about that card", () => {
  const crew = [agent("a1", "Fix"), agent("a2", "Draw")];
  for (const data of [null, {}, { agent: null }, { agent: ["a1", "a2"] }, { agent: "t9w7" }]) expect(aimAt(card, data, crew)).toEqual({ to: "claude", card });
});

const fix: Aim = { to: "agent", id: "a1", title: "Fix", card }, draw: Aim = { to: "agent", id: "a2", title: "Draw" }, idea: Aim = { to: "claude", card: { id: "idea", title: "An idea" } };
const none: Tabs = { list: [], at: keyOf(CLAUDE) };
const three = [fix, draw, idea].reduce(openTab, none);
const keys = (t: Tabs) => allOf(t).map(keyOf);

test("each one has one tab, behind Claude's, and pressing its card again goes to that tab", () => {
  expect(keys(three)).toEqual(["claude", "agent a1", "agent a2", "claude idea"]);
  expect(openOf(three)).toEqual(idea);
  const again = openTab(three, { ...fix, title: "Fix it" } as Aim);
  expect([keys(again), openOf(again)]).toEqual([keys(three), { ...fix, title: "Fix it" }]);
  expect(openTab(three, CLAUDE)).toEqual({ list: three.list, at: "claude" });
});

test("a closed tab gives its place to its neighbour, Claude's stays", () => {
  const open = (key: string) => closeTab({ ...three, at: key }, key).at;
  expect([open("agent a1"), open("agent a2"), open("claude idea")]).toEqual(["agent a2", "claude idea", "agent a2"]);
  expect(closeTab({ ...three, at: "agent a1" }, "agent a2").at).toBe("agent a1");
  expect(closeTab({ list: [fix], at: "agent a1" }, "agent a1")).toEqual(none);
  expect(closeTab(three, "claude")).toEqual(three);
});

test("a card they are done with takes its tab with it, except when words wait in it", () => {
  expect(keys(withoutCard(three, "sign-in", () => false))).toEqual(["claude", "agent a2", "claude idea"]);
  expect(withoutCard(three, "sign-in", (key) => key === "agent a1")).toEqual(three);
  expect(withoutCard(three, "another", () => false)).toEqual(three);
});

test("a card's tab has what was said about that card, and no more", () => {
  const said = [["human", "hi"], ["copilot", "hello"], ["human", "make it blue", "idea"], ["copilot", "done"], ["copilot", "and tested"], ["human", "thanks"], ["copilot", "sure"]].map(([from, text, id]) => ({ from: from!, text: text!, ...(id && { about: { id } }) }));
  expect(turnsOf(said, (m) => m.about?.id === "idea").map((m) => m.text)).toEqual(["make it blue", "done", "and tested"]);
  expect(turnsOf([{ from: "copilot", text: "welcome" }, ...said], (m) => !m.about, true).map((m) => m.text)).toEqual(["welcome", "hi", "hello", "thanks", "sure"]);
});

test("@ and # open the list only at the start of a word, and leave the other words alone", () => {
  expect(asked("@", 1)).toEqual({ sign: "@", query: "", rest: "", from: 0, to: 1 });
  expect(asked("make it blue @The Sign", 22)).toEqual({ sign: "@", query: "the sign", rest: "make it blue", from: 13, to: 22 });
  expect(asked("tell #vo everybody", 8)).toEqual({ sign: "#", query: "vo", rest: "tell everybody", from: 5, to: 8 });
  for (const words of ["ada@example", "issue#12", "hello", "@ada "]) expect(words === "@ada " ? asked(words, 5)!.query : asked(words, words.length)).toBe(words === "@ada " ? "ada" : null);
});
