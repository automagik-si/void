/** The page's side of the river, with a line and clocks made by hand: what overtakes what, and when a line that is silent stops counting. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { factFrom } from "./fact";
import { spoken } from "./lease";

const before = { now: Date.now, mono: performance.now, fetch: globalThis.fetch }, g = globalThis as Record<string, any>, had = Object.fromEntries(["window", "document", "addEventListener", "dispatchEvent"].map((k) => [k, g[k]]));
const t = { wall: Date.parse("2026-01-05T10:00:00Z"), mono: 1000 }, on = new Map<string, ((e: unknown) => void)[]>();
const goes = (ms: number) => { t.wall += ms; t.mono += ms; }, hear = (type: string, detail?: unknown) => on.get(type)?.forEach((f) => f({ detail }));
let answers: ((d: object) => void)[] = [], asked: string[][] = [];
const settle = () => new Promise((r) => setTimeout(r, 45));

Date.now = () => t.wall; performance.now = () => t.mono;
g.window = { VoidLine: "line-1" };
g.document = { hidden: false, addEventListener() {} };
g.addEventListener = (type: string, f: (e: unknown) => void) => on.set(type, [...(on.get(type) ?? []), f]);
g.dispatchEvent = () => true;
g.fetch = (_: string, { body }: { body: string }) => { asked.push(JSON.parse(body).names); return new Promise((done) => answers.push((d) => done({ json: async () => ({ ok: true, ...d }) }))); };
const { look, seenNow, cutSince } = (await import(`${"./river"}?alone`)) as typeof import("./river"); // another test may have loaded it already, where there was no page
afterAll(() => { Date.now = before.now; performance.now = before.mono; globalThis.fetch = before.fetch; Object.assign(globalThis, had); });

const line = (now: object, sent: number) => hear("void-sse-event", { type: "river", t: sent, now });
let off = () => {};
/** A name that stands on the screen, and what Void answered about it when its clock said 100. */
beforeEach(async () => {
  off(); await settle(); answers.splice(0).forEach((done) => done({ t: 0, now: {} })); await settle();
  hear("void-sse-event", { type: "init" });
  off = look("a/x", () => {}); await settle();
  answers.shift()!({ t: 100, now: { "a/x": { value: "running", v: "a-1", age: 0, left: 60_000 } } }); await settle();
  asked = [];
});

test("an answer that was held up does not bring back what changed meanwhile, nor does anything renew it", async () => {
  expect(seenNow("a/x").value).toBe("running");
  const other = look("a/y", () => {}); await settle();
  expect(asked).toEqual([["a/x", "a/y"]]);
  line({ "a/x": { value: "failed", v: "a-2", age: 0, left: 60_000 } }, 300); // it changed while the answer is on its way
  answers.shift()!({ t: 200, now: { "a/x": { value: "running", v: "a-1", age: 0, left: 60_000 }, "a/y": { value: 1, v: "a-3", age: 0, left: 60_000 } } }); await settle();
  expect([seenNow("a/x").value, seenNow("a/y").value]).toEqual(["failed", 1]);
  line({ "a/x": { v: "a-2", age: 0, left: 60_000 } }, 400);
  expect(seenNow("a/x").value).toBe("failed");
  other();
});
test("same as before names what it renews: a page that holds another value asks again", async () => {
  line({ "a/x": { v: "a-7", age: 0, left: 60_000 } }, 300); await settle();
  expect(asked).toEqual([["a/x"]]);
  expect(seenNow("a/x").value).toBe("running"); // as long as its own time goes, and no longer
  goes(30_000); hear("void-beat"); goes(30_000); hear("void-beat");
  expect(seenNow("a/x").known).toBe(false);
  answers.shift()!({ t: 60_400, now: { "a/x": { value: "failed", v: "a-7", age: 0, left: 60_000 } } }); await settle();
  expect(seenNow("a/x").known).toBe(false); // this answer took a minute to come
});
test("Void began anew: its clock too, so what the old one said last does not count against it", async () => {
  hear("void-sse-event", { type: "init" }); await settle();
  answers.shift()!({ t: 3, now: { "a/x": { value: "new", v: "a-1", age: 0, left: 60_000 } } }); await settle();
  expect(seenNow("a/x").value).toBe("new");
  // And an answer of the old one that comes only now is not heard.
  const other = look("a/z", () => {}); await settle();
  g.window.VoidLine = "line-2"; answers.shift()!({ t: 9e9, now: { "a/x": { value: "old", v: "a-9", age: 0, left: null } } }); await settle();
  expect(seenNow("a/x").value).toBe("new");
  expect(asked.at(-1)).toEqual(["a/x", "a/z"]);
  other();
});
test("a line that is silent for longer than 40 seconds counts as cut, though the browser says nothing", () => {
  line({ "a/x": { value: "merged", v: "a-4", age: 0, left: null } }, 300); // for good
  const heard = t.wall;
  goes(40_000); expect([seenNow("a/x").value, cutSince()]).toEqual(["merged", null]);
  goes(1); expect(seenNow("a/x")).toEqual({ known: false, why: "This page has no line to Void", at: heard });
  expect(cutSince()).toBe(heard);
  hear("void-beat"); expect(seenNow("a/x").value).toBe("merged");
  hear("void-away"); goes(5000); expect(seenNow("a/x").known).toBe(true); goes(1); expect(seenNow("a/x").known).toBe(false);
});
test("a message that was held up on its way is as old as it is", () => {
  goes(20_000); // Void said this 5 seconds after its first word, and it comes 20 seconds after that
  line({ "a/x": { value: "late", v: "a-5", age: 1000, left: 30_000 } }, 5100);
  expect(seenNow("a/x")).toEqual({ known: true, value: "late", at: t.wall - 16_000 });
  goes(14_999); hear("void-beat"); expect(seenNow("a/x").known).toBe(true);
  goes(1); expect(seenNow("a/x").known).toBe(false);
});
test("the empty message with which Void only tries the line says no time, and spoils none", () => {
  hear("void-sse-event", { type: "river", now: {} });
  line({ "a/x": { value: "after", v: "a-6", age: 0, left: 60_000 } }, 300);
  expect(seenNow("a/x")).toEqual({ known: true, value: "after", at: t.wall });
});
test("after a new line no number of before counts: “as before” renews nothing that this page has not heard since", async () => {
  goes(10_000); hear("void-sse-event", { type: "init" }); // the new Void, which may call another value by the same number, speaks before it answers
  line({ "a/x": { v: "a-1", age: 0, left: 60_000 } }, 5);
  goes(49_999); hear("void-beat"); expect(seenNow("a/x").value).toBe("running");
  goes(1); hear("void-beat"); expect(seenNow("a/x").known).toBe(false);
});
test("what was a sum of money says that it is private, and not that it is nothing", () => {
  line({ "a/x": { value: { words: "3 sold" }, less: true, v: "a-8", age: 0, left: 60_000 } }, 300);
  expect([spoken(seenNow("a/x")), spoken(seenNow("a/x"), "cost_usd")]).toEqual(["3 sold", "(private)"]);
  line({ "a/x": { v: "a-8", age: 0, left: 60_000 } }, 400); expect(spoken(seenNow("a/x"), "cost_usd")).toBe("(private)");
  expect(factFrom({ name: "a/x", part: "cost_usd" }, seenNow("a/x")).words).toBe("(private)");
});
