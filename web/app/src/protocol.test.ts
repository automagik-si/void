import { expect, test } from "bun:test";
import { canvasPrompt } from "./catalog";
import { applyPatches, readReply, START, titleOf, looker } from "./protocol";

const card = (id: string) => `{"op":"add","path":"/root","value":"${id}"}\n{"op":"add","path":"/elements/${id}","value":{"type":"Text","props":{"text":"hi"},"children":[]}}`;

test("words and patches are separated, and patches never show in the chat", () => {
  const { prose, patches } = readReply(`Here it is:\n\n${card("a")}\n\nWhat do you think?`);
  expect(prose).toStartWith("Here it is:");
  expect(prose).toEndWith("What do you think?");
  expect(prose).not.toContain('"op"');
  expect(patches).toHaveLength(2);
});

test("at every moment of streaming, no piece of a patch is visible", () => {
  const reply = `Look:\n\n\`\`\`spec\n${card("a")}\n\`\`\`\n\nDone.`;
  for (let i = 1; i <= reply.length; i++) {
    const { prose } = readReply(reply.slice(0, i), true);
    expect(prose).not.toMatch(/[{}]|spec|"op/);
  }
});

test("code the copilot quotes stays in the chat", () => {
  const reply = 'Example:\n\n```json\n{"op":"add","path":"/root","value":"x"}\n```';
  const { prose, patches } = readReply(reply);
  expect(prose).toContain('"path":"/root"');
  expect(patches).toHaveLength(0);
});

test("every name is a card that stays; the same name draws that card again in its place", () => {
  const first = applyPatches(START, readReply(card("a")).patches);
  expect(first.cards.map((c) => [c.id, c.version])).toEqual([["a", 1]]);
  const edited = applyPatches(first, readReply('{"op":"replace","path":"/elements/a/props/text","value":"new"}').patches);
  expect(edited.cards[0]!.spec.elements.a!.props.text).toBe("new");
  expect(first.cards[0]!.spec.elements.a!.props.text).toBe("hi");
  const second = applyPatches(edited, readReply(card("b")).patches);
  expect(second.cards.map((c) => c.id)).toEqual(["a", "b"]);
  const again = applyPatches(second, readReply(card("a")).patches);
  expect(again.cards.map((c) => [c.id, c.version, c.x, c.y])).toEqual([["a", 2, first.cards[0]!.x, first.cards[0]!.y], ["b", 1, second.cards[1]!.x, second.cards[1]!.y]]);
});

test("only a card's own name removes it: an emptied root does not", () => {
  const two = applyPatches(START, readReply(`${card("a")}\n${card("b")}`).patches);
  expect(applyPatches(two, [{ op: "remove", path: "/root" }]).cards).toHaveLength(2);
  expect(applyPatches(two, [{ op: "remove", path: "/cards/a" }]).cards.map((c) => c.id)).toEqual(["b"]);
});

test("the reply's look and Void's look for one thing are one flight, and saying it again flies again", () => {
  let at = 0, flights = 0;
  const once = looker(() => at), say = (from: "reply" | "void", to = "a") => once(to, from, () => ++flights);
  say("reply");
  say("void");
  expect(flights).toBe(1);
  say("void"); // canvas_show, asked for
  say("void"); // and again
  expect(flights).toBe(3);
  say("void", "b");
  say("reply", "b"); // whichever comes first
  expect(flights).toBe(4);
  say("reply", "c");
  at = 20_000;
  say("void", "c"); // too late to be the same saying
  expect(flights).toBe(6);
});

test("cards never cover each other or what else is there, and a chosen place is kept", () => {
  const avoid = [{ x: -200, y: -200, w: 400, h: 400 }];
  let screen = START;
  for (let i = 0; i < 30; i++) screen = applyPatches(screen, [...readReply(card(`c${i}`)).patches, { op: "add", path: "/place", value: { w: 300 + (i % 5) * 180 } }], avoid);
  const boxes = [...avoid, ...screen.cards];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) =>
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)));
  const chosen = applyPatches(screen, [...readReply(card("mine")).patches, { op: "add", path: "/place", value: { x: 1000, y: -400, w: 9999 } }]);
  expect(chosen.cards.at(-1)).toMatchObject({ x: 1000, y: -400, w: 1800 });
  // A wider card that already has its place stays there.
  const wider = applyPatches(chosen, [{ op: "add", path: "/card", value: "c0" }, { op: "add", path: "/place", value: { w: 900 } }]);
  expect(wider.cards[0]).toMatchObject({ x: screen.cards[0]!.x, y: screen.cards[0]!.y, w: 900 });
});

test("a card is called what its copilot says, else its first heading, else its name", () => {
  const spec = { root: "r", elements: { r: { type: "Stack", props: {}, children: ["h"] }, h: { type: "Heading", props: { text: "Plan" }, children: [] } } };
  expect(titleOf("r", spec as never)).toBe("Plan");
  expect(titleOf("road-map", { root: "x", elements: {} })).toBe("road map");
  expect(applyPatches(START, [...readReply(card("a")).patches, { op: "add", path: "/title", value: " Costs " }]).cards[0]!.title).toBe("Costs");
});

test("a copilot can fly somewhere, and nonsense goes nowhere", () => {
  const look = (value: unknown) => applyPatches(START, [{ op: "add", path: "/look", value }]).look;
  expect(look("plan")).toEqual({ card: "plan" });
  expect(look({ x: 10, y: -20.4 })).toEqual({ x: 10, y: -20 });
  expect(look({ x: "1" })).toBeNull();
  expect(applyPatches(START, [{ op: "add", path: "/root", value: "__proto__" }]).cards).toHaveLength(0);
});

test("layout follows the copilot within limits, and bad patches do nothing", () => {
  const set = (path: string, value: unknown) => applyPatches(START, [{ op: "replace", path, value }]);
  expect(set("/layout/chatWidth", 1100).layout.chatWidth).toBe(1100);
  expect(set("/layout/chatWidth", 99999).layout.chatWidth).toBe(2400);
  expect(set("/layout/chatWidth", "wide").layout).toEqual(START.layout);
  expect(set("/layout/toString", 5).layout).toEqual(START.layout);
  applyPatches(applyPatches(START, readReply(card("a")).patches), [{ op: "add", path: "/state/__proto__/hacked", value: 1 }]);
  expect(({} as Record<string, unknown>).hacked).toBeUndefined();
});

test("what a copilot has to know is short", () => {
  const prompt = canvasPrompt();
  for (const part of ["::beside", "(say:)", "`chart`", "`draw`", "::card", "::end", "::remove", "useView()"]) expect(prompt).toContain(part);
  expect(prompt.length).toBeLessThan(2600);
});

test("a new card opens where the person looks, and where their page already drew it", () => {
  const draw = (id: string) => [{ op: "add", path: "/root", value: id }] as Parameters<typeof applyPatches>[1];
  const view = { x: 4000, y: -3000, w: 1400, h: 1500 };
  const inside = (c: { x: number; y: number; w: number; h: number }) => c.x >= view.x && c.y >= view.y && c.x + c.w <= view.x + view.w && c.y + c.h <= view.y + view.h;
  const one = applyPatches(START, draw("a"), [], { view });
  expect(inside(one.cards[0]!)).toBe(true);
  // Beside or below the first one, still in sight, and not on it.
  const two = applyPatches(one, draw("b"), [], { view }).cards;
  expect(inside(two[1]!)).toBe(true);
  const [a, b] = two as [typeof two[0], typeof two[0]];
  expect(a!.x + a!.w <= b!.x || b!.x + b!.w <= a!.x || a!.y + a!.h <= b!.y || b!.y + b!.h <= a!.y).toBe(true);
  // The place the page chose wins, unless something stands there by now.
  expect(applyPatches(START, draw("a"), [], { view, places: { a: { x: 7, y: 9 } } }).cards[0]).toMatchObject({ x: 7, y: 9 });
  expect(applyPatches(one, draw("b"), [], { view, places: { b: one.cards[0]! } }).cards[1]).toMatchObject({ x: b!.x, y: b!.y });
  // Nobody is looking: the middle of the canvas, as before.
  expect(applyPatches(START, draw("a")).cards[0]).toMatchObject({ x: -280, y: -200 });
});
