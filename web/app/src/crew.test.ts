import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { catalog } from "./catalog";
import { ChatView, talkOf } from "./agent-chat";
import type { Log } from "./agent-log";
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
    const html = renderToStaticMarkup(createElement(PeekView, { ship: working!, work: true, onClose: () => {} }));
    for (const part of ['title="http://127.0.0.1:5173/"', "<canvas", "about 5 min", "like the last ones", 'aria-label="In progress"', 'aria-label="Close"']) expect(html).toContain(part);
    expect(html).not.toContain("cr-controls");
    const [done] = crewOf([], [purpose("b", "done", { result: "All **built**. <script>x()</script>" })], now);
    const said = renderToStaticMarkup(createElement(PeekView, { ship: done!, onClose: () => {} }));
    expect(said).toContain("Its report");
    expect(said).toContain("built");
    expect(said).not.toContain("<script>x()");
    expect(renderToStaticMarkup(createElement(PeekView, { ship: crewOf([], [purpose("d", "done", { result: "![x](http://example.com/p.png)" })], now)[0]!, onClose: () => {} }))).not.toContain("example.com/p.png");
    const [asks] = crewOf([], [purpose("c", "waiting", { question: "Which one?" })], now);
    expect(renderToStaticMarkup(createElement(PeekView, { ship: asks!, onClose: () => {} }))).toContain("cr-controls");
  });

  test("the panel of an agent reads like its terminal, with the field to talk to it under it", () => {
    const log: Log = {
      entries: [
        { n: 1, at: ago(9), kind: "heard", from: "copilot", text: "Do the <thing>." },
        { n: 2, at: ago(8), kind: "say", text: "**Looking** first. <script>x()</script>" },
        { n: 3, at: ago(7), kind: "tool", tool: "Bash", text: "Run the <tests>", failed: true },
        { n: 4, at: ago(6), kind: "tool", tool: "Read", text: "page.tsx", failed: false },
        { n: 5, at: ago(3), kind: "heard", from: "you", text: "which <colour>?" },
      ],
      waiting: [{ at: ago(1), words: "and now?" }],
    };
    const view = (ship: ReturnType<typeof crewOf>[number]) => renderToStaticMarkup(createElement(PeekView, { ship, log, work: true, onClose: () => {} }));
    const html = view(crewOf([agent("a", "working", { steps: steps("active") })], [], now)[0]!);
    for (const part of [
      'role="log" tabindex="0" aria-label="What Agent a says and does"', "Your copilot", "Do the &lt;thing&gt;.", "Looking", "<b>Bash</b> Run the &lt;tests&gt;<em> failed</em>",
      '<b>Read</b> page.tsx</button>', "which &lt;colour&gt;?", 'aria-label="Talk to Agent a"', ">Send</button>", "<summary>0 of 1 steps</summary>", "Show what it does",
    ]) expect(html).toContain(part);
    expect(html).not.toContain("<script>x()");
    expect(html).not.toContain("<pre");
    // The chat is what opens; the terminal is one press away.
    const chat = renderToStaticMarkup(createElement(PeekView, { ship: crewOf([agent("a", "working")], [], now)[0]!, log, onClose: () => {} }));
    expect(chat).toContain("ac-log");
    expect(chat).not.toContain("cr-log");
    expect(html.indexOf("and now?")).toBeLessThan(html.indexOf('aria-label="Talk to Agent a"'));
    // Its report is a line of the terminal, not a second part.
    expect(view(crewOf([agent("b", "done", { report: "All built." })], [], now)[0]!)).not.toContain("Its report");
    const [p] = crewOf([], [purpose("c", "working")], now);
    expect(renderToStaticMarkup(createElement(PeekView, { ship: p!, onClose: () => {} }))).not.toContain("Talk to");
  });

  test("the chat is for somebody who does not code: their words, the answers, and hardly anything else", () => {
    const say = (n: number, text: string) => ({ n, at: ago(1), kind: "say" as const, text });
    const heard = (n: number, from: "you" | "copilot", text: string) => ({ n, at: ago(1), kind: "heard" as const, from, text });
    const log: Log = {
      entries: [
        heard(1, "copilot", "Long technical brief."), say(2, "Reading the files."), heard(3, "copilot", "Also the tests."),
        say(4, "Running them."), heard(5, "you", "Is it <ready>?"), say(6, "Almost."), { n: 7, at: ago(1), kind: "tool", tool: "Bash", text: "Run the tests" },
        say(8, "Some narration."), say(9, "Yes, it is ready."),
      ],
      waiting: [{ at: ago(0), words: "Thanks" }],
    };
    const brief = (ended: boolean) => talkOf(log, ended).map((l) => [l.from, l.text, l.delivered]);
    expect(brief(false)).toEqual([["work", "Claude gave it new work", undefined], ["you", "Is it <ready>?", true], ["agent", "Almost.", undefined], ["you", "Thanks", false]]);
    expect(brief(true)[3]).toEqual(["agent", "Yes, it is ready.", undefined]);
    const view = (more: object) => renderToStaticMarkup(createElement(ChatView, { id: "a", name: "Ada", log, ...more }));
    const html = view({ state: "working", now: "I am checking the button." });
    for (const part of ["Claude gave it new work", "Is it &lt;ready&gt;?", "Almost.", "delivered", "on its way", "I am checking the button<", 'aria-label="Talk to Ada"']) expect(html).toContain(part);
    for (const part of ["technical brief", "Run the tests", "narration"]) expect(html).not.toContain(part);
    expect(view({ state: "done" })).not.toContain("ac-typing");
    // In a card: the last exchange and the field.
    const card = view({ compact: true, state: "done" });
    expect(card).toContain("Thanks");
    expect(card).not.toContain("Almost.");
    // A long answer is folded, without its code and with files by name.
    const long = { entries: [heard(1, "you", "how?"), say(2, "In a/b/c/page.tsx.\n\n```\nsecretcode()\n```\n" + "word ".repeat(200))], waiting: [] };
    const folded = renderToStaticMarkup(createElement(ChatView, { id: "a", name: "Ada", log: long }));
    expect(folded).toContain("In page.tsx.");
    expect(folded).toContain("Show all");
    expect(folded).not.toContain("secretcode");
  });
});
