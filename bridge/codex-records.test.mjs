// Codex's session records become the same steps, files and preview as Claude's hooks.
// The records have the fields Codex writes; the texts in them are made up.
import assert from "node:assert/strict";
import { applyChange } from "./codex-records.mjs";
import { createWork, PREVIEW_FILE, readWork, STEPS_FILE, workView } from "./purpose-work.mjs";

const roots = ["/data/work", "/srv/copy"];
function codex() {
  const w = createWork();
  let text = "", id = 0, now = 0;
  const log = (type, payload) => {
    // As it comes out of the file
    const r = readWork(w, JSON.parse(JSON.stringify({ timestamp: "2026-12-22T22:00:00.000Z", type, payload })), { roots, now, preview: () => text });
    if (r.preview !== undefined) text = r.preview;
    return r;
  };
  const item = (payload) => log("response_item", payload);
  const c = {
    w, log, item,
    at: (t) => { now = t; },
    text: () => text,
    files: () => workView(w).files,
    states: () => w.steps.map((s) => s.state),
    call: (name, args) => { item({ type: "function_call", name, arguments: JSON.stringify(args), call_id: `call_${++id}` }); return `call_${id}`; },
    custom: (name, input) => { item({ type: "custom_tool_call", status: "completed", call_id: `call_${++id}`, name, input }); return `call_${id}`; },
    out: (call_id, output, type = "custom_tool_call_output") => item({ type, call_id, output }),
    patched: (changes, more = {}) => log("event_msg", { type: "patch_apply_end", call_id: `patch_${++id}`, turn_id: "t1", stdout: "Success. Updated the following files:\n", stderr: "", success: true, changes, status: "completed", ...more }),
  };
  return c;
}
const update = (unified_diff, move_path = null) => ({ type: "update", unified_diff, move_path });
const OK = "Exit code: 0\nWall time: 0.1 seconds\nOutput:\nSuccess. Updated the following files:\nM a.js\n";

// Its steps, from the file it keeps them in, with a pace. That file is not one of its files, nor a place to be
{
  const c = codex();
  c.w.at = "preview";
  c.patched({ [STEPS_FILE]: { type: "add", content: "- [>] Read it's A\n- [ ] Two\n- [ ] Three\n" } });
  assert.deepEqual([c.w.steps[0], c.states(), c.w.at, c.files()], [{ title: "Read it's A", state: "active" }, ["active", "todo", "todo"], "preview", []]);
  c.at(60_000);
  c.patched({ [STEPS_FILE]: update("@@ -1,2 +1,2 @@\n-- [>] Read it's A\n-- [ ] Two\n+- [x] Read it's A\n+- [>] Two\n") });
  assert.deepEqual([c.states(), c.w.pace.done, c.w.pace.last], [["done", "active", "todo"], 1, 60_000]);
  c.patched({ [STEPS_FILE]: update("@@ -2 +2 @@\n-- [>] Two\n+- [x] Two\n") }, { success: false, status: "failed" });
  c.patched({ [STEPS_FILE]: update("@@ -2 +2 @@\n-- [ ] Not there\n+- [x] Not there\n") });
  c.patched({ [STEPS_FILE]: { type: "delete", content: "" } });
  assert.deepEqual(c.states(), ["done", "active", "todo"]);
  c.patched({ "/data/work/a.js": { type: "add", content: "x\n" }, [STEPS_FILE]: update("@@ -2 +2 @@\n-- [>] Two\n+- [x] Two\n") });
  assert.deepEqual([c.states(), c.w.file, c.files().length], [["done", "done", "todo"], "a.js", 1], "with a file: the ship is at the file");
}

// From a script: its patches are known by what they did, whatever the script computes. The script itself is not read
{
  const c = codex();
  const id = c.custom("exec", `await tools.apply_patch(make(steps)); await tools.update_plan({plan:[{step:"No",status:"completed"}]})`);
  c.patched({ [STEPS_FILE]: { type: "add", content: "- [>] One\n" }, [PREVIEW_FILE]: { type: "add", content: "A\n" } });
  c.patched({ "/data/work/a.js": { type: "add", content: "x\n" } });
  c.out(id, [{ type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }]);
  assert.deepEqual([c.w.steps, c.text(), c.files().length, c.w.file], [[{ title: "One", state: "active" }], "A\n", 1, "a.js"]);
}

// Files, by what Codex says its patches did
{
  const c = codex();
  const patch = "*** Begin Patch\n*** Update File: web/a.js\n@@\n-x\n+y\n*** End Patch";
  const id = c.custom("apply_patch", patch);
  assert.deepEqual([c.w.at, c.w.file, c.files()], ["file", "web/a.js", []], "the ship is there before it is done");
  c.patched({ "/data/work/web/a.js": update("@@ -1,3 +1,4 @@\n same\n--- x\n+++ y\n+z\n same\n") }, { call_id: id });
  c.log("event_msg", { type: "item_completed", thread_id: "s", turn_id: "t1", item: { type: "FileChange", id, changes: { "/data/work/web/a.js": update("@@ -1 +1 @@\n-x\n+y\n") }, status: "completed" } });
  c.out(id, OK);
  assert.deepEqual(c.files(), [{ path: "web/a.js", added: 2, removed: 1 }], "counted once");

  c.log("event_msg", { type: "item_completed", thread_id: "s", turn_id: "t1", item: { type: "FileChange", id: "new", changes: { "/data/work/new.js": { type: "add", content: "one\ntwo\n" }, "/data/work/old.js": { type: "delete", content: "1\n2\n3\n" } }, status: "completed" } });
  assert.deepEqual(c.files().slice(1), [{ path: "new.js", added: 2, removed: 0 }, { path: "old.js", added: 0, removed: 3 }]);
  c.patched({ "/data/work/new.js": update("@@ -1,2 +1,2 @@\n one\n-two\n+2\n\\ No newline at end of file\n", "/data/work/lib/new.js") });
  assert.deepEqual(c.files().at(-1), { path: "lib/new.js", added: 3, removed: 1 }, "moved: it keeps its lines");
  assert.equal(c.files().length, 3);

  c.patched({ "/data/work/no.js": { type: "add", content: "x\n" } }, { success: false, status: "failed" });
  c.patched({ "/data/work/no.js": { type: "add", content: "x\n" } }, { status: "declined" });
  c.patched({ "/data/worker/no.js": { type: "add", content: "x\n" }, "/data/work/../no.js": { type: "add", content: "x\n" }, "/tmp/no.js": { type: "add", content: "x\n" } });
  for (const changes of [null, 7, { "/data/work/no.js": null }, { "/data/work/no.js": { type: "?" } }]) c.patched(changes);
  assert.equal(c.files().length, 3);
  c.call("exec_command", { cmd: "ls" });
  assert.deepEqual([c.w.at, c.w.file], ["step", null]);
}

// A session that does not log that: by the text of its patches, once they went well
{
  const c = codex();
  const patch = "*** Begin Patch\n*** Add File: b.js\n+one\n+two\n*** Update File: a.js\n*** Move to: c.js\n@@ function a() {\n same\n-x\n+y\n+z\n*** Delete File: d.js\n*** End Patch\n";
  c.out(c.custom("apply_patch", patch), "apply_patch verification failed: Failed to find expected lines in /data/work/a.js");
  assert.deepEqual(c.files(), []);
  c.out(c.custom("apply_patch", patch), JSON.stringify({ output: "Success. Updated the following files:\nA b.js\n", metadata: { exit_code: 0, duration_seconds: 0 } }));
  const all = [{ path: "b.js", added: 2, removed: 0 }, { path: "c.js", added: 2, removed: 1 }, { path: "d.js", added: 0, removed: 0 }];
  assert.deepEqual(c.files(), all);

  c.w.at = "preview";
  c.out(c.custom("apply_patch", `*** Begin Patch\n*** Add File: ${STEPS_FILE}\n+- [>] One\n+- [ ] Two\n*** End Patch`), OK);
  c.out(c.call("apply_patch", { input: `*** Begin Patch\n*** Update File: ${STEPS_FILE}\n@@\n-- [>] One\n+- [x] One\n*** End Patch` }), OK, "function_call_output");
  assert.deepEqual([c.states(), c.w.at], [["done", "todo"], "preview"]);
  c.item({ type: "function_call", name: "apply_patch", arguments: "{", call_id: "bad" });
  c.out("bad", OK);
  assert.deepEqual(c.files(), all);
}

// The preview: written, added to, corrected. It is not one of its files
{
  const c = codex();
  c.patched({ [PREVIEW_FILE]: { type: "add", content: "A\nB\n" } });
  assert.deepEqual([c.text(), c.w.preview, c.w.at, c.files()], ["A\nB\n", 1, "preview", []]);
  c.patched({ [PREVIEW_FILE]: update("@@ -2 +2,3 @@\n B\n+C $&\n+D\n") });
  assert.equal(c.text(), "A\nB\nC $&\nD\n");
  c.patched({ [PREVIEW_FILE]: update("@@ -1,2 +1,2 @@\n-A\n+a\n B\n@@ -4 +4 @@\n-D\n+d\n") });
  assert.equal(c.text(), "a\nB\nC $&\nd\n");
  c.patched({ [PREVIEW_FILE]: update("@@ -1 +1 @@\n-not there\n+x\n") });
  c.patched({ [PREVIEW_FILE]: { type: "add", content: "x".repeat(200_001) } });
  c.patched({ [PREVIEW_FILE]: { type: "delete", content: "" } });
  assert.deepEqual([c.text(), c.w.preview], ["a\nB\nC $&\nd\n", 3]);

  const s = codex();
  s.out(s.custom("apply_patch", `*** Begin Patch\n*** Add File: ${PREVIEW_FILE}\n+A\n+B\n*** End Patch`), OK);
  s.out(s.custom("apply_patch", `*** Begin Patch\n*** Update File: ${PREVIEW_FILE}\n@@\n B\n+C\n*** End Patch`), OK);
  assert.deepEqual([s.text(), s.w.preview], ["A\nB\nC\n", 2]);
}

// An agent's patch cannot keep Void busy
{
  const began = Date.now();
  const same = "\n".repeat(100_000);
  applyChange(same, { type: "update", hunks: [{ at: null, lines: [...Array(50_000).fill(" "), "-x"] }] });
  assert.ok(Date.now() - began < 5000, `took ${Date.now() - began} ms`);
}

console.log("codex-records.test.mjs: all passed");

// Its plan and its tokens, as its records say them
{
  const c = codex();
  c.log("response_item", { type: "function_call", call_id: "p1", name: "update_plan", arguments: JSON.stringify({ plan: [{ step: "Read", status: "completed" }, { step: "Change", status: "in_progress" }, { step: "Check", status: "pending" }] }) });
  assert.deepEqual(c.w.steps, [{ title: "Read", state: "done" }, { title: "Change", state: "active" }, { title: "Check", state: "todo" }]);
  assert.ok(!("tokens" in workView(c.w)), "nothing is said, nothing is claimed");
  c.log("event_msg", { type: "token_count", info: null });
  c.log("event_msg", { type: "token_count", info: { total_token_usage: { input_tokens: 900, cached_input_tokens: 600, output_tokens: 50 } } });
  assert.deepEqual(workView(c.w).tokens, { written: 50, read: 300, reused: 600 });
  // The list in its own file goes first.
  c.patched({ [STEPS_FILE]: { type: "add", content: "- [>] Mine\n" } });
  c.log("response_item", { type: "function_call", call_id: "p2", name: "update_plan", arguments: JSON.stringify({ plan: [{ step: "Other", status: "pending" }] }) });
  assert.deepEqual(c.w.steps.map((s) => s.title), ["Mine"]);
}
