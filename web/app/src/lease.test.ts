import { expect, test } from "bun:test";
import { filled, isNow, namesIn, piecesOf, seen, unknownWords, wordsOf, type Reading } from "./lease";

const T = Date.parse("2026-01-05T10:00:00Z"), at = (wall = 0, mono = wall) => ({ wall: T + wall, mono: 1000 + mono });
const read: Reading = { value: 54, at: T, from: at(), lease: 60_000 };

test("a value counts for its lease and not a moment longer, by itself", () => {
  expect(seen(read, at(59_999))).toEqual({ known: true, value: 54, at: T });
  expect(seen(read, at(60_000))).toEqual({ known: false, why: "It was not read again", at: T });
  expect(seen({ ...read, lease: null }, at(9e9)).known).toBe(true); // what is merged stays merged
});
test("a computer that slept, and a clock that was moved, end it at once, also what would be true for good", () => {
  for (const lease of [60_000, null]) {
    expect(seen({ ...read, lease }, at(8 * 3600_000, 1000)).known).toBe(false); // it slept: only the clock of the day ran
    expect(seen({ ...read, lease }, at(-3600_000, 1000)).known).toBe(false); // set back an hour
    expect(seen({ ...read, lease }, at(3600_000, 1000)).known).toBe(false); // and ahead
    expect(seen({ ...read, lease }, at(3000, 1000)).known).toBe(true); // set right by two seconds
  }
});
test("what was lost says why, and since when, and never its old value", () => {
  const s = seen({ why: "GitHub did not answer", at: T, from: at(), lease: null, value: 54 }, at(1));
  expect(s).toEqual({ known: false, why: "GitHub did not answer", at: T });
  expect(seen(null, at())).toEqual({ known: false, why: "Being read" });
  expect(unknownWords(s, T + 1)).toMatch(/^not known since \d/);
});
test("names in a sentence", () => {
  expect(piecesOf("It is {temperature} and {github/ada/harbour/pull/12 | title}.")).toEqual(["It is ", { name: "temperature" }, " and ", { name: "github/ada/harbour/pull/12", part: "title" }, "."]);
  expect(namesIn('{page/https://harbour.example/a?b=1#c has "Book a boat" | state}')).toEqual(['page/https://harbour.example/a?b=1#c has "Book a boat"']);
  for (const plain of ["{ label, url }", "{}", "{A}", "f(){return 1}x", "{a, b}", "{x }"]) expect(namesIn(plain)).toEqual([]);
  const now = (name: string) => (name === "a" ? { known: true, value: { words: "3 boats", n: 3 } } : { known: false, why: "Being read" });
  expect(filled("{a}, so {a | n} and {b}", now)).toBe("3 boats, so 3 and being read");
  expect([wordsOf(false), wordsOf([1, "x"]), wordsOf({ a: 1 }), wordsOf({ a: 1 }, "b"), wordsOf({ a: 1 }, "constructor")]).toEqual(["no", "1, x", "a 1", "nothing", "nothing"]);
});
test("a text has at most twenty live names, and says the same one as often as it likes", () => {
  const text = Array.from({ length: 30 }, (_, i) => `{a/${i}}`).join(" ");
  expect(new Set(namesIn(`${text} {a/1}`))).toEqual(new Set(Array.from({ length: 20 }, (_, i) => `a/${i}`)));
  expect(filled(`${text} {a/1}`, () => ({ known: true, value: "x" }))).toBe(`${"x ".repeat(20)}{a/20} {a/21} {a/22} {a/23} {a/24} {a/25} {a/26} {a/27} {a/28} {a/29} x`);
});
test("what a card waits for", () => {
  expect([isNow({ state: "merged", also: ["ready"] }, "ready"), isNow({ state: "open" }, "ready"), isNow("done", "done"), isNow(null, "done")]).toEqual([true, false, true, false]);
});
