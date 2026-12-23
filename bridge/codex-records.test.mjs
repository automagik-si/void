// Codex's session records become the same steps, files and preview as Claude's hooks.
// The records have the fields Codex writes; the texts in them are made up.
import assert from "node:assert/strict";
import { applyChange, scriptCalls } from "./codex-records.mjs";
import { createWork, PREVIEW_FILE, readWork, workView } from "./purpose-work.mjs";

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
  const wrapped = (body, head = "Script completed") => [{ type: "input_text", text: `${head}\nWall time 0.1 seconds\nOutput:\n` }, { type: "input_text", text: body }];
  const c = {
    w, log, item, wrapped,
    at: (t) => { now = t; },
    text: () => text,
    files: () => workView(w).files,
    states: () => w.steps.map((s) => s.state),
    call: (name, args) => { item({ type: "function_call", name, arguments: JSON.stringify(args), call_id: `call_${++id}` }); return `call_${id}`; },
    custom: (name, input) => { item({ type: "custom_tool_call", status: "completed", call_id: `call_${++id}`, name, input }); return `call_${id}`; },
    out: (call_id, output, type = "custom_tool_call_output") => item({ type, call_id, output }),
    plan: (steps, output = "Plan updated") => c.out(c.call("update_plan", { explanation: "why", plan: steps }), output, "function_call_output"),
    script: (js, output = wrapped("")) => c.out(c.custom("exec", js), output),
    patched: (changes, more = {}) => log("event_msg", { type: "patch_apply_end", call_id: `patch_${++id}`, turn_id: "t1", stdout: "Success. Updated the following files:\n", stderr: "", success: true, changes, status: "completed", ...more }),
  };
  return c;
}
const steps = (...states) => states.map((status, i) => ({ step: `Step ${i}`, status }));
const [D, A, T] = ["completed", "in_progress", "pending"];
const update = (unified_diff, move_path = null) => ({ type: "update", unified_diff, move_path });
const OK = "Exit code: 0\nWall time: 0.1 seconds\nOutput:\nSuccess. Updated the following files:\nM a.js\n";

// Its plan is its steps, with a pace. A plan that was refused is not
{
  const c = codex();
  c.w.at = "preview";
  c.plan(steps(A, T, T));
  assert.deepEqual([c.w.steps[0], c.states(), c.w.at], [{ title: "Step 0", state: "active" }, ["active", "todo", "todo"], "preview"]);
  c.at(60_000);
  c.plan(steps(D, A, T));
  assert.deepEqual([c.w.pace.done, c.w.pace.last], [1, 60_000]);
  c.plan(steps(D, D, D), "failed to parse function arguments: missing field `step`");
  for (const plan of [undefined, "x", 7]) c.plan(plan);
  c.item({ type: "function_call", name: "update_plan", arguments: "{", call_id: "bad" });
  c.out("bad", "x");
  assert.deepEqual(c.states(), ["done", "active", "todo"]);
}

// Called from a script, however the script writes it
{
  const c = codex();
  c.script('const r = await tools.update_plan({"explanation":"x","plan":[{"step":"Step 0","status":"in_progress"}]}); text(r);');
  assert.deepEqual(c.states(), ["active"]);
  c.script("// it's done\nconst plan = [\n  { step: 'Read it\\'s \\u0041', status: 'completed' }, /* next */\n  { step: `Two`, status: \"in_progress\", },\n];\nawait tools.update_plan({ plan });\nawait tools.exec_command({cmd:\"bun test\"})");
  assert.deepEqual(c.w.steps, [{ title: "Read it's A", state: "done" }, { title: "Two", state: "active" }]);
  c.script("await tools.update_plan({plan:[{step:'Two',status:'completed'}]})", c.wrapped("boom", "Script failed"));
  c.script("await tools.update_plan({plan: make()})");
  c.script("text(\"await tools.update_plan({plan:[{step:'quoted',status:'completed'}]})\")");
  assert.equal(c.w.steps.length, 2);

  // It takes long: the rest of it comes from `wait`
  c.script("await tools.update_plan({plan:[{step:'Two',status:'completed'}]}); await tools.exec_command({cmd:'sleep 60'})", c.wrapped("", "Script running with cell ID 7"));
  assert.equal(c.w.steps.length, 2);
  c.out(c.call("wait", { cell_id: "7" }), c.wrapped("", "Script running with cell ID 7"), "function_call_output");
  c.out(c.call("wait", { cell_id: "7" }), c.wrapped(""), "function_call_output");
  assert.deepEqual(c.w.steps, [{ title: "Two", state: "done" }]);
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

  for (const js of [
    `const patch = ${JSON.stringify(patch)};\ntext(await tools.apply_patch(patch));`,
    `const patch = String.raw\`${patch}\`; await tools.apply_patch(patch)`,
    `await tools.apply_patch(${JSON.stringify(patch.split("\n"))}.join("\\n"))`,
    `await tools.apply_patch("*** Begin Patch\\n" + ${JSON.stringify(patch.slice(16))})`,
  ]) {
    const s = codex();
    s.script(js);
    assert.deepEqual(s.files(), all, js);
  }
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
  s.script(`await tools.apply_patch("*** Begin Patch\\n*** Add File: ${PREVIEW_FILE}\\n+A\\n+B\\n*** End Patch")`);
  s.script(`await tools.apply_patch("*** Begin Patch\\n*** Update File: ${PREVIEW_FILE}\\n@@\\n B\\n+C\\n*** End Patch")`);
  assert.deepEqual([s.text(), s.w.preview], ["A\nB\nC\n", 2]);
}

// An agent's script cannot run here, nor keep Void busy
{
  const began = Date.now();
  const read = (js) => { const [call] = scriptCalls(js).slice(-1); try { return call?.arg(); } catch { return "refused"; } };
  assert.equal(read("tools.update_plan((() => { throw 1 })())"), "refused");
  assert.equal(read("const a = a; tools.x(a)"), "refused");
  assert.equal(read(`let a0="${"y".repeat(1000)}";${Array.from({ length: 40 }, (_, i) => `let a${i + 1}=[a${i},a${i}];`).join("")} tools.x(a40)`), "refused");
  assert.equal(read(`let a0="${"y".repeat(1000)}";${Array.from({ length: 40 }, (_, i) => `let a${i + 1}=a${i}+a${i};`).join("")} tools.x(a40)`), "refused");
  assert.equal({}.bad, undefined, read('tools.x({"__proto__":{bad:1}})'));
  for (const s of ["/*", "`", "'", "\"", "tools.x(", "const a=", "{", "\\"]) read(s.repeat(100_000));
  for (const quote of ["\"", "'", "`"]) read(quote + `\\${quote}`.repeat(200_000)); // a text that never closes
  for (const { arg } of scriptCalls(`const a="${"y".repeat(500_000)}";${"tools.x(a);".repeat(20_000)}`)) try { arg(); } catch {}
  const same = "\n".repeat(100_000);
  applyChange(same, { type: "update", hunks: [{ at: null, lines: [...Array(50_000).fill(" "), "-x"] }] });
  assert.ok(Date.now() - began < 5000, `took ${Date.now() - began} ms`);
}

console.log("codex-records.test.mjs: all passed");
