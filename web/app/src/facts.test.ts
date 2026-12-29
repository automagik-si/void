import { expect, test } from "bun:test";
import { asItIs, idleLine, inLine, readAt, realOf, saidOf, waitsLine, type Fact, type Real } from "./facts";
import { matterOf, type Piece } from "./matter";
import { countOf, whyOf } from "./queue";

const NOW = new Date(2026, 0, 7, 15, 0).getTime(), at = (day: number, h: number, m = 0) => new Date(2026, 0, day, h, m).toISOString(); // a Wednesday
const fact = (more: Partial<Fact> = {}): Fact => ({ label: "The new door", state: "ready", words: "Ready, all checks passed", tone: "good", at: at(7, 14, 42), ...more });
const idle = { word: "Nobody is on it", why: "Its agent finished", when: at(6, 14) };
const waits = (more: Partial<NonNullable<Real["waits"]>> = {}) => ({ ...fact({ label: "Server move", state: "next", words: "Comes next" }), until: "is done", met: false, ...more });

test("a card says now only while somebody works, and that it waits only while it does", () => {
  const two = { state: "now", title: "Fence", results: [{ text: "a", state: "open" }, { text: "b", state: "open" }] }, held = { state: "waiting", note: "Waits until the move is over" };
  expect(asItIs(two, undefined)).toBe(two); // an old card is what it was
  expect(asItIs(held, { agents: [] })).toBe(held);
  expect(asItIs(two, { idle })).toEqual({ ...two, state: "idle", is: "Nobody is on it" });
  expect(asItIs(held, { waits: waits() })).toEqual({ ...held, is: "Waiting" });
  expect(asItIs(held, { waits: waits({ met: true }) })).toEqual({ ...held, state: "free", is: "Can go on" });
  expect([two, asItIs(two, { idle }), asItIs(held, { waits: waits({ met: true }) })].map(whyOf)).toEqual(["2 results left", "Nobody is on it", "Can go on"]);
  expect(countOf([two, asItIs(two, { idle }), held, asItIs(held, { waits: waits({ met: true }) })])).toBe("1 at work, 3 waiting");
  const piece = (id: string, data: Piece["data"]): Piece => ({ id, title: id, data, queue: 0, x: 0, y: 0 });
  expect(matterOf({ line: [piece("a", two), piece("b", asItIs(two, { idle }))], at: "a" }).why).toBe("1 at work");
});

test("what waits for the person, or is done, says that before anything", () => {
  const live = { idle, waits: waits({ met: true }), facts: [fact()] };
  for (const data of [{ state: "now", ask: { text: "Red?" } }, { state: "waiting", ask: { text: "Red?" } }, { state: "you" }, { state: "done" }, { state: "now", results: [{ text: "a", state: "checked" }] }, { state: "next" }]) {
    expect(asItIs(data, live)).toBe(data);
    expect(realOf(data, live)).toEqual({ facts: live.facts, waits: undefined, idle: undefined });
  }
  expect(realOf({ state: "now" }, live).waits).toBeUndefined(); // it is worked on again
});

test("in plain words, with the time", () => {
  expect(saidOf(fact(), NOW)).toBe("Ready, all checks passed");
  expect(saidOf(fact({ words: "Offline", since: at(6, 17) }), NOW)).toBe("Offline since yesterday at 17:00");
  expect(saidOf(fact({ words: "Offline", since: at(7, 9) }), NOW)).toBe("Offline since 09:00");
  expect(saidOf(fact({ words: "Offline", since: at(5, 9) }), NOW)).toBe("Offline since Monday at 09:00");
  expect(saidOf(fact({ words: "Released", when: at(5, 9) }), NOW)).toBe("Released on Monday at 09:00");
  expect([readAt(fact(), NOW), readAt(fact({ state: "unknown" }), NOW), readAt(fact({ at: undefined }), NOW)]).toEqual(["read at 14:42", "last known at 14:42", ""]);
  expect(idleLine(idle, NOW)).toBe("Its agent finished yesterday at 14:00");
  expect(idleLine({ word: "Not known", why: "Its computer has not answered", since: at(6, 17) }, NOW)).toBe("Its computer has not answered since yesterday at 17:00");
  expect(waitsLine(waits(), NOW)).toBe("Waits until Server move is done. Now: comes next");
  expect(waitsLine(waits({ met: true }), NOW)).toBe("Server move is done, so this can go on");
  expect(waitsLine(waits({ label: "The new door", until: "is merged", state: "unknown", words: "Not known: GitHub did not answer" }), NOW)).toBe("Waits until the new door is merged. Not known: GitHub did not answer");
  expect([inLine([fact(), fact({ label: "Your laptop", words: "Online" })], NOW), inLine()]).toEqual(["The new door: Ready, all checks passed · Your laptop: Online", ""]);
});
