import { expect, test } from "bun:test";
import { inOrder, isDone, isFinished, isRead, QUEUE, stack, whyOf } from "./queue";

const at = (min: number) => new Date(Date.UTC(2026, 0, 5, 10, min)).toISOString();
/** "c" checked, "s" shown, "o" open; the results came one minute after the other, from minute `from`. */
const results = (states: string, from = 1) => [...states].map((s, i) => ({ text: `r${i}`, state: { c: "checked", s: "shown", o: "open" }[s], ...(s !== "o" && { shown_at: at(from + i) }), ...(s === "c" && { checked_at: at(from + i) }) }));
const task = (id: string, states: string, more: object = {}, since = at(0)) => ({ id, since, data: { state: "now", ...(states && { results: results(states) }), ...more } });

const proof = [{ label: "How it looks", image: "a.png" }];

test.each([
  ["the fewest results left first", [task("three", "ooo"), task("one", "cco"), task("two", "coo")], "one two three"],
  ["what waits for the person before them", [task("one", "co"), task("asks", "ooooo", { ask: { text: "Blue?" } }), task("you", "oooooo", { state: "you" })], "asks you one"],
  ["a finished one before everything", [task("you", "o", { state: "you" }), task("done", "cc", { proof }), task("said", "", { state: "done", done_at: at(9), proof })], "done said you"],
  ["done without a proof: it waits for the copilot, not for the person", [task("you", "o", { state: "you" }), task("done", "cc"), task("said", "", { state: "done", done_at: at(9) }), task("two", "oo")], "you done said two"],
  ["reports in the order they came", [task("later", "ccc", { proof }), task("sooner", "c", { proof })], "sooner later"],
  ["important counts like one result left, behind those that have it", [task("two", "oo"), task("big", "oooo", { important: true }), task("one", "o")], "one big two"],
  ["of the important ones the nearer first", [task("far", "ooo", { important: true }), task("near", "oo", { important: true })], "near far"],
  ["a result nobody checked yet is there, but behind a checked one", [task("shown", "so"), task("checked", "co")], "checked shown"],
  ["equal: the faster one first, from the pace of its results", [task("slow", "coo", { results: results("coo", 9) }), task("fast", "coo", { results: results("coo", 2) })], "fast slow"],
  ["equal in all: the one that is here longer", [task("b", "oo", {}, at(5)), task("a", "oo", {}, at(7))], "b a"],
  ["not begun after what is", [task("next", "o", { state: "next" }), task("bare", ""), task("many", "ooooo")], "many bare next"],
  ["unless it is important", [task("next", "ooo", { state: "next", important: true }), task("many", "ooooo")], "next many"],
  ["automatic cards last, by their start", [task("agent-2", "", { auto: true, started_at: at(4) }, at(9)), task("agent-1", "", { auto: true, started_at: at(8) }, at(9)), task("later", "o", { state: "later" })], "later agent-2 agent-1"],
  ["also when they are done: nobody promised anything there", [task("one", "ooo"), task("agent-1", "", { auto: true, state: "done", done_at: at(3) })], "one agent-1"],
] as const)("the order: %s", (_, tasks, want) => {
  expect(inOrder([...tasks]).join(" ")).toBe(want);
  expect(inOrder([...tasks].reverse()).join(" ")).toBe(want);
});

test.each([
  [task("", "cco"), "One result left"], [task("", "ooo"), "3 results left"], [task("", "ooo", { important: true }), "Important, 3 left"], [task("", "co", { important: true }), "Important, one left"],
  [task("", "cs"), "Not checked yet"], [task("", "cs", { important: true }), "Important, not checked yet"], [task("", "oo", { state: "you" }), "Waiting for you"], [task("", "cc", { proof }), "Done"], [task("", "cc"), "No proof yet"], [task("", "", { state: "done", proof: [{ label: "x" }] }), "No proof yet"], [task("", "", { auto: true, state: "done" }), "Done"], [task("", "", { auto: true }), ""], [task("", "o", { state: "next" }), "Next"], [task("", "", { important: true }), "Important"],
] as const)("why it stands there: %#", ({ data }, want) => expect(whyOf(data)).toBe(want));

test("a report that was read is gone until there is a new one", () => {
  const read = { ...task("", "cc").data, state: "done", done_at: at(5), verdicts: [{ happy: true, at: at(6) }] };
  expect([isDone(read), isFinished(read), isFinished({ ...read, proof })]).toEqual([true, false, true]);
  expect([isRead(read), isRead({ ...read, state: "now", results: results("co") }), isRead({ ...read, done_at: at(8) }), isRead({ ...read, verdicts: [...read.verdicts, { happy: false, at: at(7), words: "x" }] })]).toEqual([true, false, false, false]);
});

const on = (a: { x: number; y: number; h: number; w?: number }, b: { x: number; y: number; h: number; w?: number }) => a.x < b.x + (b.w ?? QUEUE.w) && b.x < a.x + (a.w ?? QUEUE.w) && a.y < b.y + b.h && b.y < a.y + a.h;
test("no two stand on each other, nor on what was there before, however tall they are", () => {
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    const cards = Array.from({ length: 1 + roll(14) }, (_, i) => ({ id: `${i}`, h: 30 + roll(700) }));
    const others = Array.from({ length: roll(5) }, () => ({ x: roll(1400) - 100, y: roll(1600), w: 100 + roll(500), h: 50 + roll(500) }));
    const { spots, end } = stack(cards, { x: 0, y: 0 }, others);
    const all = [...cards.map((c) => ({ ...spots.get(c.id)!, h: c.h })), { ...end, h: 40 }];
    all.forEach((a, i) => { expect(others.some((o) => on(a, o))).toBe(false); expect(all.slice(i + 1).some((b) => on(a, b))).toBe(false); });
    expect(all.slice(1).every((a, i) => !i || a.y > all[i]!.y)).toBe(true); // one under the other
  }
});
test("they get shorter the further back they are", () => {
  const cards = Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, h: 50 }));
  expect([...stack(cards, { x: 0, y: 0 }).spots.values()].map((s) => s.form)).toEqual(["whole", "short", "short", "line", "line"]);
});
