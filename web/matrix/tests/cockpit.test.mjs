import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
for (const file of ["purposes", "cockpit", "dock"]) runInNewContext(readFileSync(new URL(`../${file}.js`, import.meta.url), "utf8"), {window});
const {flight} = window.VoidPurposesCore, {spacing, lines} = window.VoidCockpitCore, {short, until, level, arc} = window.VoidDockCore;
const view = {w: 1200, h: 700};
const looking = (c) => ({x: (view.w / 2 - c.x) / c.z, y: (view.h / 2 - c.y) / c.z, z: c.z});
const at = (x, y, z) => ({z, x: view.w / 2 - x * z, y: view.h / 2 - y * z});

test("a flight starts where you are and ends exactly where it was going", () => {
  for (const to of [at(5000, -900, 1), at(0, 0, 0.4), at(30, 0, 1.6), at(0.2, 0, 1)]) {
    const from = at(0, 0, 1), path = flight(from, to, view);
    const start = looking(path.at(0));
    assert.ok(Math.hypot(start.x, start.y) < 0.5 && Math.abs(start.z - 1) < 1e-6, JSON.stringify(start));
    assert.deepEqual({...path.at(1)}, to);
    const nearly = looking(path.at(0.9999)), end = looking(to);
    assert.ok(Math.hypot(nearly.x - end.x, nearly.y - end.y) < 2 && Math.abs(nearly.z - end.z) < 0.01, "no jump at the end");
    assert.ok(path.seconds >= 0.45 && path.seconds <= 3.2);
    for (let t = 0; t <= 1; t += 0.05) assert.ok(Object.values(path.at(t)).every(Number.isFinite));
  }
});

test("a long flight rises to show the way, a short one stays low", () => {
  const lowest = (to) => Math.min(...Array.from({length: 21}, (_, i) => flight(at(0, 0, 1), to, view).at(i / 20).z));
  assert.ok(lowest(at(9000, 0, 1)) < 0.4);
  assert.ok(lowest(at(200, 0, 1)) > 0.9);
});

test("numbered grid lines are round numbers, far enough apart to read, at any height", () => {
  for (const z of [0.05, 0.2, 0.61, 1, 1.7, 4]) {
    const every = spacing(z);
    assert.ok(every * z >= 130 && every * z <= 330, `${z}: ${every}`);
    assert.ok([1, 2, 5].includes(Number(every.toExponential().split("e")[0])));
  }
  assert.deepEqual([...lines(-250, 420, 200)], [-200, 0, 200, 400]);
});

test("numbers around the ship are short and plain", () => {
  assert.deepEqual([0, 999, 1000, 293171, 999_600, 2_483_489, 41_000_000].map(short), ["0", "999", "1k", "293k", "1.0M", "2.5M", "41M"]);
  assert.deepEqual([-5, 20_000, 59 * 60_000, 3_600_000, 7_440_000, 5 * 86_400_000 + 3 * 3_600_000].map(until), ["1 min", "1 min", "59 min", "1 h", "2 h 4 min", "5 days 3 h"]);
  assert.deepEqual([0, 69.9, 70, 89, 90, 100].map(level), ["calm", "calm", "warm", "warm", "high", "high"]);
  assert.match(arc(80, 80, 60), /^M[\d.]+ [\d.]+A60 60 0 1 1 [\d.]+ [\d.]+$/);
});
