import { expect, test } from "bun:test";
import { stands } from "./stands";

test("a card says of a terminal what the terminal says of itself", () => {
  const is = (state: string, more: object = {}, results = ["checked", "open"]) => stands({ id: "t7", title: "Akasha", terminal: true, state, ...more } as never, results.map((r) => ({ state: r })))[0];
  expect(is("working")).toBe("Working");
  expect(is("idle", { stands: "blocked" })).toBe("Waiting for you");
  expect(is("idle", { stands: "error" })).toBe("Stopped");
  expect(is("closed")).toBe("Stopped");
  expect(is("done", { stands: "listens" })).toBe("Stopped"); // its turn is over, whatever it listens to
  expect(is("done", { stands: "listens" }, ["checked", "shown"])).toBe("Resting");
  expect(is("idle", { stands: "unsaid" })).toBe("Not known");
  expect(is("done")).toBe("Stopped");
  expect(is("done", {}, ["checked", "shown"])).toBe("Resting");
  expect(is("idle", {}, [])).toBe("Resting");
});
test("what the owner is asked, and what is done, come first", () => {
  expect(stands({ terminal: true, state: "working" } as never, [], { state: "you" })[0]).toBe("Waiting for you");
  expect(stands({ terminal: true, state: "closed" } as never, [{ state: "checked" }])[0]).toBe("Done");
});
