import { expect, test } from "bun:test";
import { canvasPrompt, catalog } from "./catalog";
import { applyPatches, readReply, START } from "./protocol";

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

test("a new root starts a new artifact; without one the current artifact changes", () => {
  const first = applyPatches(START, readReply(card("a")).patches);
  expect([first.artifact, Object.keys(first.spec!.elements)]).toEqual([1, ["a"]]);
  const edited = applyPatches(first, readReply('{"op":"replace","path":"/elements/a/props/text","value":"new"}').patches);
  expect([edited.artifact, edited.spec!.elements.a.props.text, first.spec!.elements.a.props.text]).toEqual([1, "new", "hi"]);
  const second = applyPatches(edited, readReply(card("b")).patches);
  expect([second.artifact, Object.keys(second.spec!.elements)]).toEqual([2, ["b"]]);
  expect(applyPatches(second, readReply('{"op":"remove","path":"/root"}').patches).spec).toBeNull();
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

test("copilots are told about every component they can use", () => {
  const prompt = canvasPrompt();
  for (const name of catalog.componentNames) expect(prompt).toContain(name);
  expect(prompt).toContain("/layout/chatWidth");
});
