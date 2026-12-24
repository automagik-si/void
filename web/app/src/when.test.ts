import { expect, test } from "bun:test";
import { dayOf, timeOf } from "./when";
const now = new Date(2026, 11, 23, 14, 30).getTime(), at = (...a: [number, number, number, number, number]) => new Date(...a).getTime();
test("days as one says them", () => {
  expect([at(2026, 11, 23, 0, 1), at(2026, 11, 22, 23, 59), at(2026, 11, 19, 9, 5), at(2026, 11, 17, 9, 5), at(2026, 11, 16, 9, 5)].map((ms) => dayOf(ms, now))).toEqual(["today", "yesterday", "Saturday", "Thursday", "16 December"]);
  expect([at(2026, 11, 23, 9, 5), at(2026, 11, 22, 23, 59), at(2026, 11, 19, 9, 5)].map((ms) => timeOf(ms, now))).toEqual(["at 09:05", "yesterday at 23:59", "on Saturday at 09:05"]);
});
