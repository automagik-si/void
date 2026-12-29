import { expect, test } from "bun:test";
import { ageOf, tokensOf } from "./lead";

test("the age of a session reads in minutes, then in whole hours", () => {
  const now = Date.parse("2030-01-02T08:00:00Z"), ago = (min: number) => ageOf(new Date(now - min * 60_000).toISOString(), now);
  expect([ago(-1), ago(0), ago(59), ago(60), ago(23 * 60 + 59), ago(26 * 60)]).toEqual(["0 min", "0 min", "59 min", "1 h", "23 h", "26 h"]);
});

test("how full it is reads as one says it", () => expect([4_400, 229_600, 999_600, 1_240_000].map(tokensOf)).toEqual(["4k", "230k", "1.0M", "1.2M"]));
