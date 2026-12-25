import { expect, test } from "bun:test";
import { matterOf, roomsOf, type Piece } from "./matter";

const proof = [{ label: "It", image: "a.png" }], results = [{ text: "r", state: "checked" }];
const piece = (id: string, data: Piece["data"], more: Partial<Piece> = {}): Piece => ({ id, title: id.toUpperCase(), data, queue: 0, x: 0, y: 0, ...more });
const done = piece("done", { results, proof }), asks = piece("asks", { state: "you", ask: { text: "Blue?" } }), works = piece("works", { state: "now" }), later = piece("later", { state: "later" });

test.each([
  ["the card in front is the one that matters", { line: [done, works], at: "done" }, { says: "Ready for your yes", why: "Then nothing else waits", needs: true }],
  ["and how many come after it", { line: [done, asks, works], at: "done" }, { says: "Ready for your yes", why: "Then 1 more", to: "asks", needs: true }],
  ["from the last one it goes round", { line: [done, asks], at: "asks" }, { says: "This waits for your answer", why: "Then 1 more", to: "done", needs: true }],
  ["elsewhere the first one is named, in its own words", { line: [asks, works], at: "works" }, { says: "ASKS", why: "Blue?", to: "asks", needs: true }],
  ["an answer that is on its way asks no more", { line: [asks, done], at: "asks", answered: (id: string) => id === "asks" }, { says: "DONE", why: "Ready for your yes", to: "done", needs: true }],
  ["nothing waits: what is at work, and the way to the nearest", { line: [works, later], at: "later" }, { says: "Nothing waits for you", why: "1 at work", to: "works", needs: false }],
  ["and no way when one is there", { line: [works], at: "works" }, { says: "Nothing waits for you", why: "1 at work", needs: false }],
  ["what Claude points at comes first", { line: [asks, works], at: "asks", shown: works }, { says: "WORKS", why: "Claude shows you this", to: "works", needs: false }],
  ["an empty Void", { line: [], at: null }, { says: "Tell me what you need", why: "Nothing is here yet", needs: false }],
])("%s", (_, asked, want) => { expect(matterOf(asked)).toEqual({ to: undefined, ...want }); });

test("places stand as on the canvas, row by row, whatever is urgent, and what belongs to none comes last", () => {
  const at = (name: string, x: number, y: number) => ({ name, x, y, hue: 1 });
  const cards = [piece("a", null, { queue: 0, project: "far" }), piece("b", null, { queue: 2, project: "Near" }), piece("c", null, { queue: 1, project: "near" }), piece("free", null, { queue: undefined, project: "Near" }), piece("loose", null, { queue: undefined })];
  const rooms = roomsOf(cards, [at("Far", 0, 1300), at("Beside", 1800, 20), at("Near", 10, 40), at("Empty", 3600, 0)]);
  expect(rooms.map((r) => [r.name, r.cards.map((c) => c.id).join(" ")])).toEqual([["Near", "c b free"], ["Far", "a"], ["Other", "loose"]]);
});
