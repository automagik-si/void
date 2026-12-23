import { expect, test } from "bun:test";
import { hits, nook, room, type Rect, type Scene } from "./free";

const LINE: Rect = { x: 390, y: 820, w: 620, h: 60 };
const scene = (cards: Rect[], about: Rect | null = null): Scene => ({ win: { w: 1400, h: 900 }, top: 64, fixed: [LINE, { x: 0, y: 700, w: 170, h: 200 }], cards, about, line: { x: 700, y: 820 } });
const after = (b: Rect, { k, dx, dy }: { k: number; dx: number; dy: number }) => ({ x: (b.x - 700) * k + 700 + dx, y: (b.y - 450) * k + 450 + dy, w: b.w * k, h: b.h * k });

test("on an empty canvas a word stands right over the line, and a long answer in the middle", () => {
  expect(nook(scene([]))).toMatchObject({ x: 530, y: 694, k: 1 });
  expect(room(scene([]))).toMatchObject({ x: 350, w: 700, h: 600, k: 1, dx: 0, dy: 0 });
});
test("beside a card it begins at the height of the card, and the view stays", () => {
  const card = { x: 100, y: 120, w: 530, h: 400 }, at = room(scene([card], card))!;
  expect(at).toMatchObject({ x: 648, y: 120, k: 1, dx: 0 });
});
test("whatever stands there, it covers nothing", () => {
  let n = 7;
  const rand = () => (n = (n * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 150; i++) {
    const cards = Array.from({ length: 1 + Math.floor(rand() * 9) }, () => ({ x: rand() * 1500 - 200, y: rand() * 1000 - 100, w: 200 + rand() * 500, h: 60 + rand() * 500 }));
    const s = scene(cards), at = room(s);
    if (!at) continue;
    for (const b of [...s.fixed, ...cards.map((c) => after(c, at))]) expect(hits(at, b)).toBe(false);
    expect(at.x >= 0 && at.y >= 64 && at.x + at.w <= 1400 && at.y + at.h <= 900).toBe(true);
  }
});
test("a full canvas gives way, and what it is about stays in sight", () => {
  const cards = [0, 1, 2].flatMap((i) => [0, 1].map((j) => ({ x: 20 + i * 460, y: 70 + j * 380, w: 440, h: 360 }))), about = cards[2]!, at = room(scene(cards, about))!;
  expect(at.k < 1 || at.dx !== 0 || at.dy !== 0).toBe(true);
  const b = after(about, at);
  expect(b.x >= 0 && b.x + b.w <= 1400).toBe(true);
});
test("the view stays when there is some room, and what it gives way for costs no other card its place", () => {
  const three = (y: number, h: number) => [140, 530, 920].map((x) => ({ x, y, w: 340, h }));
  const low = three(232, 290), stays = room({ ...scene(low), about: low[1] })!;
  expect([stays.k, stays.dx, stays.dy, stays.h]).toEqual([1, 0, 0, 240]);
  const lower = three(300, 420), gives = room({ ...scene(lower), about: lower[1] })!;
  for (const c of lower) { const x = (c.x - 700) * gives.k + 700 + gives.dx; expect(x >= 0 && x + c.w * gives.k <= 1400).toBe(true); }
});
test("cards that can be read are not made so small that they cannot", () => {
  const cards = [0, 1, 2, 3].flatMap((i) => [0, 1].map((j) => ({ x: 20 + i * 345, y: 70 + j * 380, w: 335, h: 370 })));
  expect(room(scene(cards, cards[1]))!.k).toBeLessThan(0.75);
  for (const zoom of [0.6, 0.7, 0.9]) expect((room({ ...scene(cards, cards[1]), zoom })?.k ?? 1) * zoom).toBeGreaterThanOrEqual(0.55);
});
test("fast enough to be asked before a word", () => { // the best of some, as the computer may be busy with others
  const cards = Array.from({ length: 24 }, (_, i) => ({ x: (i % 6) * 235, y: 70 + Math.floor(i / 6) * 190, w: 225, h: 180 }));
  const times = Array.from({ length: 6 }, () => { const began = performance.now(); room(scene(cards)); return performance.now() - began; });
  expect(Math.min(...times)).toBeLessThan(400);
});
