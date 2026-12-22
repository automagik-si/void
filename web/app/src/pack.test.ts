import { expect, test } from "bun:test";
import { pack } from "./pack";

test("virtual machines stay inside their planet and never cover each other", () => {
  for (const sizes of [[1], [4.2, 1, 1], [4.2, 2.8, 1.9, ...Array(40).fill(1)], Array(150).fill(1.35)]) {
    const out = pack(sizes, 100, 15);
    expect(out.length).toBe(sizes.length);
    out.forEach((a, i) => {
      expect(Math.hypot(a.x, a.y) + a.r).toBeLessThanOrEqual(100.001);
      for (const b of out.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
    });
  }
  expect(pack([], 100, 15)).toEqual([]);
});
