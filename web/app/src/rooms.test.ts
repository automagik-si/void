import { expect, test } from "bun:test";
import { merge, newSince, type Words } from "./rooms";

const words = (id: string, ts: number, more: Partial<Words> = {}): Words => ({ id, room: "void", thread: "room:void", sender_id: "ben", sender_name: "Ben", text: id, ts, ...more });

test("words that come twice stay once, as they are now, in the order they were said", () => {
  const all = merge([words("a", 1), words("c", 3, { delivery: "pending" })], [words("b", 2), words("c", 3, { delivery: "delivered" })]);
  expect(all.map((m) => [m.id, m.delivery])).toEqual([["a", undefined], ["b", undefined], ["c", "delivered"]]);
});

test("a receipt never goes back, whichever way the news comes", () => {
  const had = [words("a", 1, { delivery: "delivered" })];
  expect(merge(had, [words("a", 1, { delivery: "pending" })])[0]!.delivery).toBe("delivered");
  const held = [words("a", 1, { delivery: "held" })];
  expect([merge(held, [words("a", 1, { delivery: "pending" })])[0]!.delivery, merge(held, had)[0]!.delivery]).toEqual(["held", "delivered"]);
  expect(merge(had, [words("a", 1, { delivery: "replied" })])[0]!.delivery).toBe("replied");
  expect(merge(had, [words("a", 1)])[0]!.delivery).toBe("delivered");
});

test("what a copilot tells its own person is not in the room, what it says to the room is", () => {
  const from = { sender_id: "copilot-claude" };
  expect(merge([], [words("old", 1, from), words("own", 2, { ...from, aside: true }), words("said", 3, { ...from, aside: false }), words("agent", 4, { sender_id: "scout" })]).map((m) => m.id)).toEqual(["said", "agent"]);
});

test("new is what others said since the person last looked", () => {
  const all = [words("a", 1), words("b", 5), words("mine", 6, { sender_id: "ada" }), words("c", 7)];
  expect([newSince(all, 1, "ada"), newSince(all, 7, "ada"), newSince([], 0, "ada")]).toEqual([2, 0, 0]);
});
