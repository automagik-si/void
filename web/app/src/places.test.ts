import { expect, test } from "bun:test";
import type { Agent } from "./crew";
import { assign } from "./places";

const agent = (id: string, title: string, more: Partial<Agent> = {}) => ({ id, title, state: "working", started_at: "2030-01-01T10:00:00Z", ended_at: null, ...more }) as Agent;
const cards = (agents: Agent[], places: Parameters<typeof assign>[1]) => Object.fromEntries(assign(agents, places).map((a) => [a.id, a.card]));

test("an agent works at the card that names it, by id, by exact title, alone or in a list", () => {
  const crew = [agent("a1", "Fix the sign-in"), agent("a2", "Write the guide"), agent("a3", "Draw"), agent("a4", "Nobody named me")];
  expect(cards(crew, [
    { id: "one", data: { agent: "Fix the sign-in" } },
    { id: "two", data: { agent: ["t9w7", "a2", { id: "Draw", as: "Artist" }] } },
    { id: "none", data: { title: "Nobody named me", agent: null } },
  ])).toEqual({ a1: "one", a2: "two", a3: "two", a4: null });
});

test("of several cards it stands where the work is now, or where the person is needed", () => {
  const crew = [agent("a1", "Fix")];
  expect(cards(crew, [{ id: "old", data: { agent: "Fix", state: "done" } }, { id: "now", data: { agent: "Fix", state: "now" } }])).toEqual({ a1: "now" });
  const [asking] = assign(crew, [{ id: "now", data: { agent: "Fix", state: "now" } }, { id: "ask", data: { agent: "Fix", state: "you" } }]);
  expect([asking!.card, asking!.asks]).toEqual(["ask", true]);
  expect(assign([agent("a1", "Fix", { ended_at: "2030-01-01T11:00:00Z" })], [{ id: "ask", data: { agent: "Fix", state: "you" } }])[0]!.asks).toBe(false);
});

test("work given out again belongs to the later agent of that title", () => {
  expect(cards([agent("a1", "Fix", { state: "failed" }), agent("a2", "Fix", { started_at: "2030-01-01T10:05:00Z" })], [{ id: "fix", data: { agent: "Fix" } }])).toEqual({ a1: null, a2: "fix" });
});
