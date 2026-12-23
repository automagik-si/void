import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { catalog, previewCatalog } from "./catalog";
import { LivePage, SAYS, tabHref } from "./live-page";

const draw = (props: Parameters<typeof LivePage>[0]) => renderToStaticMarkup(createElement(LivePage, props));

test("a page is a picture drawn here, never a frame", () => {
  const html = draw({ url: "http://127.0.0.1:5173/sign-in", title: "<b>Sign in</b>" });
  expect(html).toContain("<canvas");
  expect(html).toContain("127.0.0.1:5173/sign-in");
  expect(html).toContain("Loading…");
  for (const word of ["Back", "Reload", "Desktop", "Phone", "Escape leaves it"]) expect(html).toContain(word);
  expect(html).not.toMatch(/<iframe|<b>/);
  expect(draw({ url: null })).toBe('<p class="vc lp-none">Nothing to look at yet.</p>');
});

test("a page that only shows takes nothing from the person", () => {
  const html = draw({ url: "https://example.com/", interactive: false });
  expect(html).toContain("<canvas");
  expect(html).not.toMatch(/<textarea|<button|<a /);
});

test("opened in a tab, a page of this computer gets no cookie of Void's", () => {
  for (const host of ["127.0.0.1", "localhost", "void.localhost"]) {
    expect(tabHref("http://127.0.0.1:5173/a?b#c", host)).toBe("http://preview-5173.localhost:5173/a?b#c");
    expect(tabHref("http://localhost:3000/", host)).toBe("http://preview-3000.localhost:3000/");
  }
  expect(tabHref("https://example.com/x", "127.0.0.1")).toBe("https://example.com/x");
  // Seen from another computer, this computer's address means something else there; and Void's own host gets cookies.
  expect([tabHref("http://127.0.0.1:5173/", "void.example"), tabHref("https://void.example:8443/", "void.example"), tabHref("file:///x", "127.0.0.1"), tabHref("words", "127.0.0.1")])
    .toEqual([null, null, null, null]);
  const html = draw({ url: "https://example.com/" });
  expect(html).toContain('rel="noopener noreferrer"');
});

test("a copilot can put a page on the canvas, and a purpose's picture cannot", () => {
  expect(catalog.componentNames).toContain("Browser");
  expect(previewCatalog.componentNames).not.toContain("Browser");
});

test("every problem the bridge can name is said in plain words", async () => {
  const bridge = await Bun.file(new URL("../../../bridge/tabs.mjs", import.meta.url)).text();
  const named = [...bridge.matchAll(/problem: (?:[\w ]+\? )?"(\w+)"(?: : "(\w+)")?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean) as string[];
  expect(named.length).toBeGreaterThan(4);
  for (const problem of named) expect(Object.keys(SAYS)).toContain(problem);
});
