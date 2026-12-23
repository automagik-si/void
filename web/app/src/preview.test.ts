import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { previewPrompt } from "./catalog";
import { goesOn, pictureOf, Preview, readPreview } from "./preview";

const line = (path: string, value: unknown, op = "add") => JSON.stringify({ op, path, value });
const el = (key: string, type: string, props: object, children: string[] = [], more = {}) => line(`/elements/${key}`, { type, props, children, ...more });
const page = (...lines: string[]) => [line("/root", "page"), ...lines].join("\n");
const draw = (text: string) => renderToStaticMarkup(createElement(Preview, { text }));
const loads = /(?:src|srcset|href|poster|data|xlink:href)="(?!data:image)[^"]*|url\(/i;

test("the example in the brief is a picture, and every line of it adds to it", () => {
  const prompt = previewPrompt();
  const text = prompt.split("\n").filter((l) => l.startsWith('{"op"')).join("\n");
  const html = draw(text);
  for (const words of ["Sign in", "Welcome back.", "Continue"]) expect(html).toContain(words);
  const patches = readPreview(text);
  expect(patches).toHaveLength(4);
  const sizes = patches.map((_, i) => Object.keys(pictureOf(patches.slice(0, i + 1))?.spec.elements ?? {}).length);
  expect(sizes).toEqual([0, 1, 2, 3]);
});

test("the brief lists what can be drawn, and nothing that acts", () => {
  const prompt = previewPrompt();
  for (const name of ["Card", "Table", "Steps", "Input", "Markdown"]) expect(prompt).toContain(`- ${name}: {`);
  expect(prompt).not.toMatch(/FleetMap|MachineDetail|\$bindState|on\.press|events:|className|checks|validateOn/);
  expect(prompt.length).toBeLessThan(6000);
});

test("nothing is loaded from an address, however it is written", () => {
  const bad = "https://evil.example/x.png?secret";
  const html = draw(page(
    el("page", "Stack", {}, ["a", "b", "c", "d", "e"]),
    el("a", "Image", { src: bad, alt: "one" }),
    el("b", "Image", { src: { $state: "/where" }, alt: "two" }),
    line("/state/where", bad),
    el("c", "Markdown", { content: `Hello ![x](${bad})\n\n<img src="${bad}"><picture><source srcset="${bad}"></picture><video poster="${bad}"></video>\n\n\`\`\`mermaid\nflowchart LR\n A@{ img: "${bad}" }\n\`\`\`` }),
    el("d", "Image", { src: "/api/spaces", alt: "three" }),
    el("e", "Image", { src: "data:image/png;base64,AAAA", alt: "four" }),
  ));
  expect(html).toContain("Hello");
  expect(html).toContain('src="data:image/png;base64,AAAA"');
  expect(html).not.toMatch(loads);
});

test("an agent's code is only words, and what could act is left out", () => {
  const html = draw(page(
    el("page", "Card", { title: "<script>alert(1)</script>", className: "fixed inset-0" }, ["b", "m", "f"]),
    el("b", "Button", { label: "Press", onClick: "alert(1)" }, [], { on: { press: { action: "reply", params: { text: "hi" } } }, watch: { "/x": { action: "reply", params: { text: "hi" } } } }),
    el("m", "Markdown", { content: "<script>alert(2)</script><b onclick='x()'>bold</b> [go](https://evil.example) **strong**\n\n- item\n\n| a | b |\n|---|---|\n| c | d |" }),
    el("f", "FleetMap", {}),
  ));
  expect(html).toContain("&lt;script&gt;alert(1)");
  expect(html).not.toMatch(/<script|<b |<a |href=|fixed inset-0/i);
  expect(html).toContain("&lt;b onclick");
  expect(html).toMatch(/strong[\s\S]*<li[\s\S]*item[\s\S]*<table/);
  const { elements } = pictureOf(readPreview(page(el("page", "Button", { label: "x" }, [], { on: { press: { action: "reply" } }, watch: {} }))))!.spec;
  expect(Object.keys(elements.page!)).toEqual(["type", "props", "children"]);
  expect(draw(page(el("page", "FleetMap", {})))).toBe("");
  expect(html).toContain("inert");
});

test("loops and huge repeats end", () => {
  const loop = pictureOf(readPreview(page(el("page", "Stack", {}, ["a", "a", "page"]), el("a", "Stack", {}, ["page", "b"]), el("b", "Text", { text: "end" }))))!;
  expect(loop.spec.elements.page!.children).toEqual(["a"]);
  expect(loop.spec.elements.a!.children).toEqual(["b"]);
  const repeat = { repeat: { statePath: "/items", key: "id" } };
  const html = draw(page(
    el("page", "Stack", {}, ["a"], repeat), el("a", "Stack", {}, ["b"], repeat), el("b", "Stack", {}, ["c"], repeat), el("c", "Text", { text: "row" }),
    line("/state/items", Array.from({ length: 500 }, (_, id) => ({ id }))),
  ));
  expect(html.split("row").length - 1).toBe(1600);
});

test("lines about the canvas, broken lines and words do nothing", () => {
  const text = `Here it is\n${page(el("page", "Text", { text: "Hi" }))}\n{"op":"add","path":"/elem\n${line("/layout/chatWidth", 900)}\n${line("/cards/plan", null, "remove")}\n${line("/look", "plan")}\n${line("/card", "other")}\n${line("/elements/__proto__/x", 1)}`;
  expect(readPreview(text).map((p) => p.path)).toEqual(["/root", "/elements/page", "/elements/__proto__/x"]);
  expect(draw(text)).toContain("Hi");
  expect(({} as Record<string, unknown>).x).toBeUndefined();
  for (const empty of ["", "words", line("/root", "page"), page(line("/elements", "no")), page(line("/elements/page", 7))]) expect(draw(empty)).toBe("");
});

test("what was drawn stays while lines are added, and only then", () => {
  const a = readPreview(page(el("page", "Text", { text: "Hi" })));
  const more = readPreview(page(el("page", "Text", { text: "Hi" }), line("/title", "Page")));
  const other = readPreview(page(el("page", "Text", { text: "Bye" }), line("/title", "Page")));
  expect([goesOn(a, more), goesOn(a, other), goesOn(more, a), goesOn([], a)]).toEqual([true, false, false, false]);
});
