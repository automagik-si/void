import { expect, test } from "bun:test";
import { areaOf, column, countOf, formOf, inOrder, isDone, isFinished, isRead, PLACE, placesFor, projectOf, QUEUE, stack, whyOf } from "./queue";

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
const places = (names: string[], others: { x: number; y: number; w: number; h: number }[] = [], projects = placesFor({ x: 0, y: 0 }, [])) => placesFor({ x: 0, y: 0, projects }, names, others);
const area = (p: { x: number; y: number }) => areaOf(p);
test("no two stand on each other, nor on what was there before, however tall they are", () => {
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    const cards = Array.from({ length: 1 + roll(14) }, (_, i) => ({ id: `${i}`, h: 30 + roll(700) }));
    const others = Array.from({ length: roll(5) }, () => ({ x: roll(1400) - 100, y: roll(1600), w: 100 + roll(500), h: 50 + roll(500) }));
    const { spots, names } = stack(cards, { x: 0, y: 0, projects: places(["Other"]) }, others);
    const all = [{ ...names[0]!, h: QUEUE.name }, ...cards.map((c) => ({ ...spots.get(c.id)!, h: c.h }))];
    all.forEach((a, i) => { expect(others.some((o) => on(a, o))).toBe(false); expect(all.slice(i + 1).some((b) => on(a, b))).toBe(false); });
    expect(all.slice(1).every((a, i) => a.y > all[i]!.y || a.x > all[i]!.x)).toBe(true); // one under the other, or on in the free room
  }
});
test("a queue that is too long for its place goes on beside itself, inside the place", () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, h: 120 })), [place] = places(["Other"]);
  const spots = [...stack(cards, { x: 0, y: 0, projects: [place!] }).spots.values()], a = area(place!);
  expect(new Set(spots.map((s) => s.x)).size).toBe(2);
  expect(spots.every((s) => s.x >= a.x && s.x + QUEUE.w <= a.x + a.w && s.y >= a.y && s.y + 120 <= a.y + a.h)).toBe(true);
});
test("each stands in the place of its project, however that is written", () => {
  const { spots } = stack([{ id: "a", h: 90, project: "Choir" }, { id: "b", h: 90, project: "choir" }, { id: "c", h: 90 }], { x: 0, y: 0, projects: places(["Choir", "Other"]) });
  expect([spots.get("a")!.n, spots.get("b")!.n, spots.get("c")!.n]).toEqual([0, 1, 0]);
  expect(spots.get("b")!.x).toBe(spots.get("a")!.x);
  expect(spots.get("c")!.x).toBeGreaterThan(spots.get("a")!.x + PLACE.w - QUEUE.aside);
});
test("a place stays where it is when others come and go, and a new one takes the first free one", () => {
  const was = places(["A", "B", "C", "D"]);
  expect(was.every((p, i) => !was.slice(i + 1).some((q) => p.hue === q.hue || (Math.abs(p.x - q.x) < PLACE.w && Math.abs(p.y - q.y) < PLACE.h)))).toBe(true);
  const less = places(["D", "C", "A"], [], was);
  expect(less).toEqual(was.filter((p) => p.name !== "B"));
  expect(places(["A", "C", "D", "New"], [], less).find((p) => p.name === "New")).toMatchObject({ x: was[1]!.x, y: was[1]!.y });
});
test("a new place is not put on one that was dragged there, nor on another card", () => {
  const [a, b] = places(["A", "B"]), away = { ...a!, x: b!.x + 200, y: b!.y + 100 }, note = { x: a!.x + 40, y: a!.y + 900, w: 300, h: 80 };
  const next = places(["A", "New"], [note], [away]).find((p) => p.name === "New")!;
  for (const other of [area(away), note]) expect(on({ ...area(next) }, other)).toBe(false);
});
test("whole is only the first, and only where that helps; they get shorter the further back they are", () => {
  expect([0, 1, 2, 3, 4].map((n) => formOf(n, true))).toEqual(["whole", "short", "short", "line", "line"]);
  expect([0, 1].map((n) => formOf(n, false))).toEqual(["short", "short"]);
});
test.each([
  ["2 need you, 1 at work, 1 waiting", [task("", "o", { state: "you" }), task("", "c", { proof }), task("", "o"), task("", "o", { state: "later" })]],
  ["1 needs you", [task("", "o", { ask: { text: "Blue?" } })]],
  ["1 at work", [task("", "c")]], // done without a proof: the copilot looks at it
  ["", []],
])("%s", (words, all) => { expect(countOf(all.map((t) => t.data))).toBe(words); });
test("a task without a project is of Other", () => { expect([{ project: " Choir " }, { project: " " }, {}].map(projectOf)).toEqual(["Choir", "Other", "Other"]); });
test("on a small screen all stand in one column: the project that is in front of all first, each under its name, then what is in no queue", () => {
  const cards = [{ id: "a", h: 600, project: "Choir" }, { id: "b", h: 90 }, { id: "c", h: 70, project: "choir" }], from = { x: 40, y: 10, projects: places(["Garden", "Other", "Choir"]) };
  const loose = [{ id: "low", x: 900, y: 500, w: 336, h: 80 }, { id: "high", x: -300, y: 20, w: 336, h: 120 }];
  const { spots, names, loose: alone, end } = column(cards, from, loose), tall: Record<string, number> = { a: 600, b: 90, c: 70, low: 80, high: 120 };
  expect(names.map((p) => p.name)).toEqual(["Choir", "Other"]);
  const all = [["Choir", names[0]!, QUEUE.title], ["a", spots.get("a")!, tall.a], ["c", spots.get("c")!, tall.c], ["Other", names[1]!, QUEUE.title], ["b", spots.get("b")!, tall.b], ["end", end, 40], ["high", alone.get("high")!, tall.high], ["low", alone.get("low")!, tall.low]] as [string, { x: number; y: number }, number][];
  expect(all.every(([, s]) => s.x === 40)).toBe(true);
  expect(all.slice(1).every(([, s], i) => s.y >= all[i]![1].y + all[i]![2])).toBe(true);
  expect(["a", "c", "b"].map((id) => spots.get(id)!.n)).toEqual([0, 1, 0]);
  const one = column(cards.slice(0, 1), from); // alone it begins at the top, without its name
  expect([one.spots.get("a")!.y, one.names[0]!.y]).toEqual([10, 10]);
});
