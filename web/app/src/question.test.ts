import { expect, test } from "bun:test";
import { asks, inSight, keptFor, meaning, plainly, says, stoodStill } from "./question";

test("a command is shown letter by letter, with what a page would hide", () => {
  expect(plainly("rm -rf $S/*\n\techo <b>x</b>")).toBe("rm -rf $S/*\n\techo <b>x</b>");
  expect(plainly("ls \u202Egnp.x\u200B\r")).toBe("ls ⟨202E⟩gnp.x⟨200B⟩⟨000D⟩");
});
test("one sentence says what it is for", () => {
  expect(asks({ what: "Clear the old pictures. ", tool: "Bash" })).toBe("Clear the old pictures");
  expect(asks({ what: "", tool: "Bash" })).toBe("Run a command it did not describe");
  expect(asks({ what: "", tool: "WebFetch" })).toBe("Use “WebFetch”");
  expect(asks({ what: "Which colour?", tool: "", kind: "question" })).toBe("Which colour?");
  expect(asks({ what: "", tool: "", kind: "auth" })).toBe("Look in its terminal");
  expect(asks({ what: "", tool: "", kind: "permission" })).toBe("Do something that only its terminal shows");
  expect(["permission", "question", "auth", "other"].map(says)).toEqual(["wants to:", "asks you:", "needs you to sign in:", "waits for you:"]);
});
test("Enter allows only what cannot delete, Escape never allows", () => {
  for (const on of ["sheet", "allow"] as const) { expect(meaning("Enter", on, false, false)).toBe("allow"); expect(meaning("Enter", on, true, false)).toBe("nothing"); }
  for (const good of [true, false]) for (const hidden of [true, false]) { expect(meaning("Enter", "deny", good, hidden)).toBe("deny"); expect(meaning("Escape", "allow", good, hidden)).toBe("deny"); expect(meaning("Enter", "other", good, hidden)).toBe("its own"); }
  expect(meaning("a", "sheet", false, false)).toBe("its own");
});
test("Enter opens what is not all in sight, and does not allow it", () => {
  for (const on of ["sheet", "allow"] as const) for (const good of [true, false]) expect(meaning("Enter", on, good, true)).toBe("open");
});
test("a short command is in sight whole, a longer one says how much more there is", () => {
  for (const c of ["ls", "a\nb\nc", "x".repeat(200)]) expect(inSight(c)).toEqual({ begin: c, rest: "" });
  expect(inSight("a\nb\nc\nrm -rf /")).toEqual({ begin: "a\nb\nc", rest: "4 lines" });
  expect(inSight(`${"x".repeat(200)}; rm -rf /`)).toEqual({ begin: "x".repeat(200), rest: "210 letters" });
  expect(inSight(`${"🌊".repeat(200)}\nb`).begin).toBe("🌊".repeat(200));
});
test("who wrote meanwhile is told that the words are kept, and the owner since when nothing goes on", () => {
  expect(keptFor("Claude")).toBe("Claude is waiting for an answer, your words are kept");
  expect(keptFor("Claude", true)).toBe("Claude hands over to a fresh session, your words are kept for it");
  const since = new Date(2026, 11, 23, 14, 2).getTime();
  expect(stoodStill({ since, words: false })).toMatch(/^Nothing goes on since \d\d:02.*\.$/);
  expect(stoodStill({ since, words: true })).toEndWith(". Your words are kept and go in afterwards.");
});
