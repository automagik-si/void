import { expect, test } from "bun:test";
import { agentsOn, howItIs } from "./computers";

const c = { name: "attic", state: "connected", works: 0, waits: 0 };
test("a computer says in words how it is", () => {
  expect([agentsOn(c), agentsOn({ works: 1, waits: 0 }), agentsOn({ works: 0, waits: 3 }), agentsOn({ works: 2, waits: 1 })]).toEqual(["no agents", "1 at work", "3 waiting", "2 at work, 1 waiting"]);
  expect(howItIs({ ...c, works: 1 })).toBe("1 at work");
  expect(howItIs({ ...c, state: "unreachable", works: 1 })).toBe("cannot be reached");
  expect(howItIs({ ...c, state: "unreachable", since: Date.now() - 1000 })).toMatch(/^cannot be reached since \d/);
  expect(howItIs({ ...c, state: "needs_login" })).toContain("hc machine login attic");
});
