import { expect, test } from "bun:test";
import { isPlace, pathTo, placeOf } from "./address";

test("each kind of place has a short address, the same for the same id each time, that tells no name", () => {
  expect(placeOf("question")).toBe("question");
  expect(placeOf("talk")).toBe("talk");
  const card = placeOf("card", "invite-bob-smith");
  expect(card).toBe(placeOf("card", "invite-bob-smith"));
  expect(card).toMatch(/^card-[0-9a-z]{8}$/);
  expect(pathTo(card)).toBe(`/matrix?at=${card}`);
  for (const [kind, id] of [["question", "ryzen/t52w"], ["talk", "harbour-lead"], ["terminal", "t9"]] as const) expect(isPlace(placeOf(kind, id))).toBe(true);
});
test("two ids do not share one", () => {
  const all = new Set(Array.from({ length: 20_000 }, (_, i) => placeOf("card", `card-${i}`)));
  expect(all.size).toBe(20_000);
});
test("nothing else is a place", () => {
  for (const no of [null, undefined, 7, "", "card", "card-", "card-abc", "card-ABCDEFGH", "card-abcdefgh9", "card-abcdefgh\n", " question", "question?x", "settings", "person-abcdefgh", "//evil.example", "https://evil.example", "card-../../a", "question&return_to=window", "talk-abcdefgh/x"]) expect(isPlace(no)).toBe(false);
});
