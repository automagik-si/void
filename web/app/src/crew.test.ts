import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { catalog } from "./catalog";
import { crewOf, CrewView, PeekView, type Agent, type Purpose } from "./crew";

const now = Date.parse("2030-01-01T10:00:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const agent = (id: string, state: string, more: Partial<Agent> = {}): Agent => ({
  id, title: `Agent ${id}`, type: "builder", model: null, state, started_at: ago(12), ended_at: state === "done" || state === "failed" ? ago(2) : null, last_at: ago(1),
  doing: "", tool_calls: 0, steps: [], preview_url: null, estimate: null, report: null, ...more,
});
const purpose = (id: string, status: string, more: Partial<Purpose> = {}): Purpose => ({ id, goal: `Goal of ${id}`, status, stage: "crafting", ...more });
const steps = (...states: string[]) => states.map((state, i) => ({ title: `Step ${i + 1}`, state }));

describe("the crew card", () => {
  test("is in the catalog a copilot draws from, and takes no list", () => {
    expect(catalog.prompt()).toContain("- Crew: { title?: string }");
  });

  test("shows agents and purposes as one list: who asks, who works, ideas, the ended; live ones are gone", () => {
    const crew = crewOf(
      [agent("done", "done"), agent("quiet", "quiet"), agent("work", "working")],
      [purpose("idea", "idea"), purpose("live", "done", { stage: "live" }), purpose("check", "done", { stage: "checking" }), purpose("ask", "waiting")],
      now,
    );
    expect(crew.map((c) => c.id)).toEqual(["ask", "work", "check", "quiet", "idea", "done"]);
  });

  test("says what each is at, how far, how long and how long still", () => {
    const [a] = crewOf([agent("a", "working", { doing: "Run the tests", steps: steps("done", "active", "todo"), model: "claude-sonnet-5-6", estimate: { low_ms: 1, high_ms: 2, words: "about 5 min", why: "like the last ones" } })], [], now);
    expect(a).toMatchObject({ word: "Working", on: "Run the tests", count: "1 of 3 steps", time: "for 12 min", guess: "about 5 min" });
    expect(a!.label).toBe("Working: Agent a, Run the tests, 1 of 3 steps, about 5 min, Sonnet 5.6");
    expect(crewOf([agent("m", "working", { model: "claude-haiku-5-20260101" }), agent("n", "working", { model: "other/model-4" })], [], now).map((c) => c.model)).toEqual(["Haiku 5", "other/model-4"]);
    expect(crewOf([agent("b", "done")], [], now)[0]).toMatchObject({ time: "took 10 min", part: null, guess: "" });
    expect(crewOf([], [purpose("c", "working", { work: { steps: steps("done", "active") } })], now)[0]).toMatchObject({ on: "Step 2", count: "1 of 2 steps" });
    expect(crewOf([], [purpose("d", "done", { stage: "checking", checks: { done: 2, total: 4, failed: 1 } })], now)[0]).toMatchObject({ word: "Being checked", on: "1 failed", count: "2 of 4 checks", part: 0.5 });
  });

  test("agents wear the copilot's colours; a purpose has its own ship and colour", () => {
    const [a, claude, codex] = crewOf([agent("a", "working")], [purpose("b", "working", { agent: { id: "claude", color: "#5AA9FF" } }), purpose("c", "working", { agent: { id: "codex", color: "url(x)" } })], now);
    expect(a).toMatchObject({ picture: "/matrix/ships/claude.png", color: null });
    expect(claude).toMatchObject({ picture: "/matrix/ships/claude.png", color: "#5AA9FF" });
    expect(codex).toMatchObject({ picture: "/matrix/ships/codex.png", color: "#8a8f9e" });
  });

  test("gives each ship a button named by its state, and takes agents' words as text", () => {
    const crew = crewOf([], [purpose("a", "waiting", { title: "<img src=x>", question: "<b>now?</b>" }), purpose("b", "idea")], now);
    const html = renderToStaticMarkup(createElement(CrewView, { crew, open: "purpose:b", onOpen: () => {} }));
    expect(html).toContain("<h2>Crew</h2>");
    expect(html).toContain("1 needs your answer · 1 idea");
    expect(html).toContain('aria-label="Needs your answer: &lt;img src=x&gt;, &lt;b&gt;now?&lt;/b&gt;"');
    expect(html).not.toContain("<b>now?</b>");
    expect(html.match(/<button type="button"/g)).toHaveLength(2);
    expect(html).toContain('aria-expanded="true" aria-label="Idea: Goal of b, Not started"');
  });

  test("the panel shows the page it builds and its words in full", () => {
    const [working] = crewOf([agent("a", "working", { preview_url: "http://127.0.0.1:5173/", steps: steps("active"), estimate: { low_ms: 1, high_ms: 2, words: "about 5 min", why: "like the last ones" } })], [], now);
    const html = renderToStaticMarkup(createElement(PeekView, { ship: working!, onClose: () => {} }));
    for (const part of ['title="http://127.0.0.1:5173/"', "<canvas", "about 5 min", "like the last ones", 'aria-label="In progress"', 'aria-label="Close"']) expect(html).toContain(part);
    expect(html).not.toContain("cr-controls");
    const [done] = crewOf([agent("b", "done", { report: "All **built**. <script>x()</script>" })], [], now);
    const said = renderToStaticMarkup(createElement(PeekView, { ship: done!, onClose: () => {} }));
    expect(said).toContain("Its report");
    expect(said).toContain("built");
    expect(said).not.toContain("<script>x()");
    expect(renderToStaticMarkup(createElement(PeekView, { ship: crewOf([agent("d", "done", { report: "![x](http://example.com/p.png)" })], [], now)[0]!, onClose: () => {} }))).not.toContain("example.com/p.png");
    const [asks] = crewOf([], [purpose("c", "waiting", { question: "Which one?" })], now);
    expect(renderToStaticMarkup(createElement(PeekView, { ship: asks!, onClose: () => {} }))).toContain("cr-controls");
  });

  test("the panel has a conversation with an agent: a named field, what is on its way, what came back", () => {
    const talk = [
      { at: ago(3), words: "which <colour>?", said: "**Blue**. <script>x()</script>", from: "you" as const, delivered: true },
      { at: ago(2), words: "Check it", said: "", from: "copilot" as const, delivered: true },
      { at: ago(1), words: "and now?", said: "", from: "you" as const, delivered: false },
    ];
    const html = renderToStaticMarkup(createElement(PeekView, { ship: crewOf([agent("a", "working", { talk })], [], now)[0]!, onClose: () => {} }));
    for (const part of ["Talk to Agent a<input", ">Send</button>", "You · delivered", "Your copilot · delivered", "You · on its way", "which &lt;colour&gt;?", "Blue"]) expect(html).toContain(part);
    expect(html).not.toContain("<script>x()");
    // An answer that is also the report is shown once, in the conversation.
    const answered = crewOf([agent("b", "done", { report: "Blue it is.", talk: [{ ...talk[0]!, said: "Blue it is." }] })], [], now)[0]!;
    expect(renderToStaticMarkup(createElement(PeekView, { ship: answered, onClose: () => {} }))).not.toContain("Its report");
    const [p] = crewOf([], [purpose("c", "working")], now);
    expect(renderToStaticMarkup(createElement(PeekView, { ship: p!, onClose: () => {} }))).not.toContain("Talk to");
  });
});
