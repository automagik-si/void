import { expect, test } from "bun:test";
import type { Agent } from "./crew";
import { callable, CALLED, whoIsHere } from "./here";

const NOW = Date.parse("2026-01-05T12:00:00Z"), ago = (ms: number) => new Date(NOW - ms).toISOString();
const person = (id: string, name: string, here = true) => ({ id, name, kind: "human", color: "#C58BF2", here });
const agent = (id: string, more: Partial<Agent>): Agent => ({ id, title: id, type: null, model: null, state: "quiet", started_at: ago(9e6), ended_at: null, last_at: ago(9e6), doing: "", tool_calls: 0, steps: [], preview_url: null, estimate: null, report: null, ...more });
const lead = (id: string, more: Partial<Agent>) => agent(id, { leads: "Harbour", joined: true, mood: "rests", ...more });
const claude = { name: "Claude", color: "#E08462", connected: true, busy: false, stuck: false };
const said = (more: Partial<Parameters<typeof whoIsHere>[0]>) => whoIsHere({ me: "ada", actors: [], copilot: null, agents: [], now: NOW, ...more }).map((w) => `${w.name}: ${w.word}${w.here ? "" : " (not here)"}`);

test("people are here only while they have Void open, and who looks is the first", () => {
  expect(said({ actors: [person("ben", "Ben"), person("ada", "Ada"), person("cleo", "Cleo", false), { id: "x", name: "Some agent", kind: "agent" }] })).toEqual(["Ada: you", "Ben: here"]);
});

test("nobody talks to themselves, and a press on anybody else talks to them", () => {
  const all = whoIsHere({ me: "ada", actors: [person("ada", "Ada"), person("ben", "Ben")], copilot: claude, agents: [agent("a1", { state: "working" })], now: NOW });
  expect(all.map((w) => w.aim)).toEqual([undefined, { to: "person", id: "ben", title: "Ben" }, { to: "claude" }, { to: "agent", id: "a1", title: "a1" }]);
});

test("the copilot says how it is", () => {
  expect(said({ copilot: claude })).toEqual(["Claude: ready"]);
  expect(said({ copilot: { ...claude, busy: true } })).toEqual(["Claude: working"]);
  expect(said({ copilot: { ...claude, connected: false, busy: true } })).toEqual(["Claude: away (not here)"]);
});

test("an overseer is here by its last call or its terminal at work, and else stands last, as away", () => {
  expect(said({ copilot: claude, agents: [
    lead("silent", { last_at: ago(CALLED + 1) }), lead("called", { last_at: ago(CALLED - 1) }), lead("busy", { mood: "works", last_at: ago(9e7) }), lead("invited", { joined: false, last_at: ago(0) }),
  ] })).toEqual(["Claude: ready", "called: here", "busy: working", "silent: away (not here)", "invited: away (not here)"]);
});

test("of the agents only those at work are here", () => {
  expect(said({ agents: [agent("w", { state: "working" }), agent("q", { state: "waiting" }), agent("d", { state: "done" }), agent("f", { state: "failed" })] })).toEqual(["w: working", "q: asks"]);
});

test("those who hear an @ in the Void chat can be called, away ones last, and only the owner calls Claude and its agents", () => {
  const actors = [person("ada", "Ada"), person("ben", "Ben"), person("cleo", "Cleo", false), { id: "x", name: "Some agent", kind: "agent" }];
  const here = whoIsHere({ me: "ada", actors, copilot: claude, agents: [agent("a1", { state: "working" }), agent("d", { state: "done" }), lead("l1", {})], now: NOW });
  const can = (owner: boolean) => callable({ here, actors, me: "ada", owner }).map((w) => `${w.name}${w.here ? "" : " (away)"}`);
  expect(can(true)).toEqual(["Ben", "Claude", "a1", "l1 (away)", "Cleo (away)"]);
  expect(can(false)).toEqual(["Ben", "l1 (away)", "Cleo (away)"]);
});
