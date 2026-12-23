import { expect, test } from "bun:test";
import { blocksOf, chartOf, read, saysOf, spoken } from "./said";

const T = "```";
test("plain words, and where they stand", () => {
  expect(read("Done.")).toEqual({ beside: "", parts: [{ t: "words", text: "Done." }], cards: [], removed: [] });
  expect(read("::beside train\nIt is **booked**.")).toMatchObject({ beside: "train", parts: [{ text: "It is **booked**." }] });
});
test("a chart, a drawing, a picture and a button stand between the words, in their order", () => {
  const { parts } = read(`One.\n${T}chart\nday, tests\nMon, 12\n${T}\nTwo.\n${T}draw\n<svg/>\n${T}\n![The page](/tmp/a b.png)\n[Book (now)](say:)  [Yes](say:Book the 09:12 (two))`);
  expect(parts.map((p) => p.t)).toEqual(["words", "chart", "words", "draw", "shot", "words"]);
  expect(parts[4]).toMatchObject({ label: "The page", file: "/tmp/a b.png" });
  const hrefs = [...(parts[5] as { text: string }).text.matchAll(/\((#[^)]*)\)/g)].map((m) => saysOf(m[1]));
  expect(hrefs).toEqual(["Book (now)", "Book the 09:12 (two)"]);
});
test("a card is what follows its line, and keeps its text", () => {
  const said = read(`Here.\n::card Launch plan\n::beside train\n# Plan\n${T}chart\na, 1\n${T}\n::end\nAfter.\n::remove Old one`);
  expect(said.parts.map((p) => (p as { text: string }).text)).toEqual(["Here.", "After."]);
  expect(said.cards).toMatchObject([{ name: "Launch plan", beside: "train", open: false, text: `# Plan\n${T}chart\na, 1\n${T}` }]);
  expect(said.removed).toEqual(["Old one"]);
});
test("quoted code is only code", () => {
  const text = `${T}${"`"}md\n::card No\n${T}chart\na, 1\n${T}\n![x](/etc/x.png)\n${T}${"`"}\n`;
  expect(read(text)).toMatchObject({ parts: [{ t: "words" }], cards: [] });
  expect(read("`![x](/etc/x.png)`").parts).toHaveLength(1);
});
test("while it is written, nothing half stands there, and what stands stays", () => {
  const whole = `::beside train\nHello there.\n${T}draw\n<svg/>\n${T}\n[Book it](say:)`;
  for (let i = 1; i <= whole.length; i++) {
    const { parts } = read(whole.slice(0, i), true);
    expect(parts.map((p) => (p.t === "words" ? p.text : "")).join("").replace(/#say-/g, "")).not.toMatch(/::|`|say:/);
  }
  expect(read(`${T}draw\n<svg`, true).parts).toMatchObject([{ t: "draw", open: true }]);
});
test("old patch lines are not words", () => expect(read('{"op":"add","path":"/root","value":"a"}\nHi').parts).toMatchObject([{ text: "Hi" }]));
test("rows become a chart, or stay text", () => {
  expect(chartOf("day, tests\nMon, 12\nTue, 18")).toEqual({ names: ["tests"], rows: [{ name: "Mon", at: [{ n: 12, said: "12" }] }, { name: "Tue", at: [{ n: 18, said: "18" }] }] });
  expect(chartOf("what, cost\nRent, €1,200\nFood, €310")?.rows[0]?.at[0]).toEqual({ n: 1200, said: "€1200" });
  expect(chartOf("Mon, 12 min\nTue, 8.5 min")?.rows[1]?.at[0]).toEqual({ n: 8.5, said: "8.5 min" });
  expect(chartOf("day, a, b\nMon, 1, 2")?.rows[0]?.at).toHaveLength(2);
  expect(chartOf("Day Passed\nMonday 12\nTuesday 18")).toEqual(chartOf("Day, Passed\nMonday, 12\nTuesday, 18"));
  expect(chartOf("week tests bugs\nWeek 1 12 3\nWeek 2 18 1")).toMatchObject({ names: ["tests", "bugs"], rows: [{ name: "Week 1" }, { name: "Week 2" }] });
  expect(chartOf("| day | tests |\n|---|---|\n| Mon | 12 |")?.rows).toHaveLength(1);
  for (const bad of ["", "hello", "day, tests", "Mon, 3\nTue, many"]) expect(chartOf(bad)).toBeNull();
});
test("spoken without blocks", () => expect(spoken(`::beside train\nIt was **Wednesday**.\n${T}chart\na, 1\n${T}\n| a |\n|---|\n- One\n[Book it](say:)`)).toBe("It was Wednesday. One"));
test("each time Claude speaks is a block; short notes on the way are apart", () => {
  const notes = "I look at the trains first.\n\n", answer = "The 09:12 is best.";
  expect(blocksOf(notes + answer, [notes.length])).toEqual({ main: [answer], notes: [notes] });
  expect(blocksOf(`::beside train\nLook.\n\n${answer}`, [23]).main).toHaveLength(2);
  expect(blocksOf(answer)).toEqual({ main: [answer], notes: [] });
});
