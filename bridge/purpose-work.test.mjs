import assert from "node:assert/strict";
import { createWork, pause, PREVIEW_FILE, readWork, STEPS_FILE, unpause, workView } from "./purpose-work.mjs";

const MIN = 60_000;
const roots = ["/data/work", "/srv/copy"];
function agent() {
  const w = createWork();
  let text = "", now = 0;
  const feed = (hook_event_name, tool_name, tool_input, tool_response, more) => {
    const r = readWork(w, { hook_event_name, tool_name, tool_input, tool_response, ...more }, { roots, now, preview: () => text });
    if (r.preview !== undefined) text = r.preview;
    return r.changed;
  };
  return {
    w, feed,
    at: (min) => { now = min * MIN; },
    text: () => text,
    use: (name, input, response = {}) => { feed("PreToolUse", name, input); return feed("PostToolUse", name, input, response); },
    todo: (...marks) => feed("PostToolUse", "Write", { file_path: STEPS_FILE, content: marks.map((mark, i) => `- [${mark}] Step ${i}\n`).join("") }),
  };
}
const [D, A, T] = ["x", ">", " "];

// Steps, and the pace of those that were finished while Void watched
{
  const a = agent();
  a.at(5);
  assert.equal(a.todo(D, A, T, T), true);
  assert.deepEqual(a.w.steps.map((s) => s.state), ["done", "active", "todo", "todo"]);
  assert.deepEqual([a.w.pace.from, a.w.pace.done], [5 * MIN, 0], "a step that was listed as done took no time that is known");
  a.at(9);
  assert.equal(a.todo(D, A, T, T), false, "the same list is no news");
  assert.equal(a.w.pace.last, 5 * MIN);
  a.todo(D, D, A, T);
  assert.deepEqual([a.w.pace.last, a.w.pace.done], [9 * MIN, 1]);
  a.at(10);
  a.todo(D, A, A, T); // taken back, then done again: counted once
  a.todo(D, D, A, T);
  assert.deepEqual([a.w.pace.last, a.w.pace.done], [9 * MIN, 1]);

  // Waiting for a person is not work
  a.at(11); pause(a.w, 11 * MIN); pause(a.w, 12 * MIN);
  a.at(41); unpause(a.w, 41 * MIN); unpause(a.w, 50 * MIN);
  assert.deepEqual([a.w.pace.from, a.w.pace.last], [35 * MIN, 39 * MIN]);

  // Another plan: its pace starts over
  a.at(60);
  a.use("Write", { file_path: STEPS_FILE, content: "- [x] Something else\n- [>] And more" });
  assert.deepEqual([a.w.pace.from, a.w.pace.done], [60 * MIN, 0]);
}

// The file of its steps: written, then edited line by line. It is not one of its files, nor a place to be
{
  const a = agent();
  const file_path = STEPS_FILE;
  a.w.at = "preview";
  a.use("Write", { file_path, content: "# Plan\n\n- [>] One\n- [ ] Two\n" }, { type: "create" });
  assert.equal(a.use("Edit", { file_path, old_string: "- [>] One\n- [ ] Two", new_string: "- [X] One\n- [>] Two" }), true);
  assert.deepEqual([a.w.steps, a.w.at, a.w.files, a.w.preview], [[{ title: "One", state: "done" }, { title: "Two", state: "active" }], "preview", [], 0]);
  assert.equal(a.use("Edit", { file_path, old_string: "# Plan", new_string: "# My plan" }), false, "no step changed");
  a.w = Object.assign(a.w, JSON.parse(JSON.stringify(a.w))); // after a restart it goes on from the same text
  a.use("Edit", { file_path, old_string: "[>]", new_string: "[x]" });
  assert.deepEqual(a.w.steps.map((s) => s.state), ["done", "done"]);
  a.use("Edit", { file_path, old_string: "- [ ] Three", new_string: "- [>] Three" }, { originalFile: "- [x] One\n- [ ] Three\n" });
  assert.deepEqual(a.w.steps.map((s) => s.title), ["One", "Three"], "changed by something else meanwhile: the log says what it held");
  assert.ok(!("plan" in workView(a.w)), "the page gets the steps, not the text");
}

// A list that failed, is not a list, is too long, or belongs to a helper changes nothing
{
  const a = agent();
  const list = { file_path: STEPS_FILE, content: "- [x] x" };
  assert.equal(a.feed("PostToolUseFailure", "Write", list), false);
  for (const content of [undefined, 7, "x", "- x\n- [?] x\n- []\n- [x]\n[x] x", `- [x] x\n${" ".repeat(20_000)}`]) assert.equal(a.feed("PostToolUse", "Write", { ...list, content }), false);
  assert.equal(a.feed("PostToolUse", "Write", list, {}, { agent_id: "h" }), false);
  assert.equal(a.feed("PostToolUse", "Read", list), false);
  a.feed("PostToolUse", "Write", { ...list, content: `  * [ ]  a \t b \r\n- [>] ${"x".repeat(500)}\n${"- [ ] y\n".repeat(90)}` });
  assert.deepEqual([a.w.steps[0], a.w.steps[1].title.length, a.w.steps[1].state, a.w.steps.length], [{ title: "a b", state: "todo" }, 120, "active", 40]);
}

// Files: only those of its copy, with the lines that came and went
{
  const a = agent();
  const patch = (...lines) => ({ structuredPatch: [{ lines }] });
  a.use("Write", { file_path: "/data/work/web/a.js", content: "one\ntwo\n" }, { type: "create", structuredPatch: [] });
  a.use("Edit", { file_path: "/data/work/web/b.js", old_string: "x", new_string: "y" }, patch(" same", "-x", "+y", "+z"));
  a.use("Edit", { file_path: "/srv/copy/web/a.js", old_string: "x", new_string: "y" }, patch("-one"));
  assert.deepEqual(workView(a.w).files, [{ path: "web/b.js", added: 2, removed: 1 }, { path: "web/a.js", added: 2, removed: 1 }]);
  assert.deepEqual([a.w.at, a.w.file], ["file", "web/a.js"]);
  for (const file_path of ["/tmp/x.js", "/data/worker/x.js", "/data/work/../secret", "/data/work", undefined, 7]) a.use("Write", { file_path, content: "x" }, { type: "create" });
  a.feed("PreToolUse", "Edit", { file_path: "/data/work/c.js" });
  a.feed("PostToolUseFailure", "Edit", { file_path: "/data/work/c.js" });
  a.use("Read", { file_path: "/data/work/d.js" });
  assert.equal(workView(a.w).file_count, 2);
  assert.equal(a.w.at, "step", "reading is not shaping");
  for (let i = 0; i < 300; i++) a.use("Write", { file_path: `/data/work/f${i}`, content: "" }, { type: "create" });
  assert.deepEqual([workView(a.w).files.length, workView(a.w).files.at(-1).path], [8, "f299"]);
}

// The preview: written, added to, corrected. It is not one of its files.
{
  const a = agent();
  const file_path = PREVIEW_FILE;
  a.use("Write", { file_path, content: "A\nB" }, { type: "create" });
  assert.deepEqual([a.text(), a.w.preview, a.w.at, a.w.files.length], ["A\nB", 1, "preview", 0]);
  a.use("Edit", { file_path, old_string: "B", new_string: "B\n$& $1" });
  assert.equal(a.text(), "A\nB\n$& $1", "taken as it is written");
  a.use("Edit", { file_path, old_string: "A", new_string: "C", replace_all: true });
  assert.equal(a.text(), "C\nB\n$& $1");
  assert.equal(a.use("Edit", { file_path, old_string: "not there", new_string: "x" }), false);
  a.use("Edit", { file_path, old_string: "S", new_string: "S\nT" }, { originalFile: "R\nS" });
  assert.equal(a.text(), "R\nS\nT", "changed by something else meanwhile: the log says what it held");
  const before = a.w.preview;
  a.feed("PreToolUse", "Write", { file_path, content: "refused" });
  a.feed("PostToolUseFailure", "Write", { file_path, content: "refused" });
  a.use("Write", { file_path, content: "x".repeat(200_001) });
  a.use("Write", { file_path, content: "R\nS\nT" });
  assert.deepEqual([a.text(), a.w.preview], ["R\nS\nT", before]);
  // Small enough to write, gigabytes once every letter of it is replaced.
  const letters = "y".repeat(100_000);
  a.use("Write", { file_path, content: letters });
  assert.equal(a.use("Edit", { file_path, old_string: "y", new_string: letters, replace_all: true }), false);
  assert.equal(a.text(), letters);
}

console.log("purpose-work.test.mjs: all passed");
