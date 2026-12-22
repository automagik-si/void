import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCopilotStream } from "./copilot-stream.mjs";
import { createRecordReader, hookSettings } from "./copilot-terminal.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-terminal-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const patch = '{"op":"add","path":"/root","value":"a"}';

// The real engine with a stand-in for the hc terminal.
function setup(cfg = {}) {
  const t = { turns: [], typed: [], offsets: [], sent: [], opened: [], interrupts: 0, closes: [], on: null, end: 0 };
  t.stream = createCopilotStream({
    onTurnComplete: (x) => t.turns.push(x),
    onHumanPrompt: (x) => t.typed.push(x),
    onLogOffset: (x) => t.offsets.push(x),
    terminalFactory: (_, on) => {
      t.on = on;
      return {
        open: async (o) => { t.opened.push(o); return { ok: true }; },
        send: async (text, sessionId, fresh) => { t.sent.push({ text, sessionId, fresh }); return t.sendResult || { ok: true }; },
        interrupt: async () => { t.interrupts++; },
        close: (o = {}) => { t.closes.push(o); },
        readLog() {}, trimLog() {},
      };
    },
  });
  t.rec = (hook_event_name, fields = {}) => t.on.onRecord({ hook_event_name, prompt_id: "p1", ...fields }, (t.end += 10));
  t.text = (message_id, index, delta, prompt_id = "p1") => t.rec("MessageDisplay", { message_id, index, delta, prompt_id });
  t.stream.start({ copilotId: "claude", cwd: dir, ...cfg });
  return t;
}

try {
  // 1. Batches logged out of order are put back in order; a subagent's events are ignored
  {
    const r = createRecordReader();
    const show = (index, delta, extra = {}) => r.read({ hook_event_name: "MessageDisplay", message_id: "m", index, delta, ...extra });
    assert.deepEqual(show(1, "b"), [{ kind: "text_break" }]);
    assert.deepEqual(show(0, "a"), [{ kind: "text_delta", text: "a" }, { kind: "text_delta", text: "b" }]);
    assert.deepEqual(show(2, "c", { agent_id: "helper" }), []);
  }

  // 2. A turn: tool, text around it, a last line logged after Stop, early drawing kept
  {
    const t = setup();
    t.stream.sendTurn("[Void · Captain]: hi");
    assert.equal(t.sent[0].fresh, true);
    t.rec("SessionStart", { session_id: "s1", prompt_id: undefined });
    t.rec("UserPromptSubmit", { prompt: "[Void · Captain]: hi" });
    t.rec("PreToolUse", { tool_use_id: "u1", tool_name: "Bash", tool_input: { command: "ls" } });
    t.text("m1", 0, `Looking.\n${patch}`);
    assert.equal(t.stream.getActivity().label, "Running ls", "the running tool stays on screen");
    t.rec("PostToolUse", { tool_use_id: "u1", tool_response: { stdout: "x" } });
    t.text("m2", 0, "Found");
    assert.equal(t.stream.getActivity().streaming_text, `Looking.\n${patch}\n\nFound`);
    t.rec("Stop", { last_assistant_message: "Found it." });
    t.text("m2", 1, " it.");
    assert.equal(t.turns.length, 1);
    assert.equal(t.turns[0].response, `${patch}\nFound it.`);
    assert.equal(t.turns[0].conversation_id, "s1");
    assert.equal(t.stream.getActivity().state, "idle", "a late line does not reopen the turn");
    assert.equal(t.typed.length, 0);
    assert.deepEqual(t.offsets, [20, 70, 80], "saved when the turn starts, when it ends, and past late lines");
  }

  // 3. Typed in the terminal: reaches the chat. Notes from hc and commands from the chat do not.
  {
    const t = setup({ conversationId: "s1" });
    assert.deepEqual(t.opened, [{ sessionId: "s1" }]);
    t.rec("UserPromptSubmit", { prompt: "typed by hand" });
    t.rec("UserPromptSubmit", { prompt: '<hc from="t7 review">done</hc>' });
    t.stream.sendTurn("/verify the build");
    t.rec("UserPromptSubmit", { prompt: "/verify the build" });
    assert.deepEqual(t.typed.map((x) => x.text), ["typed by hand"]);
  }

  // 4. A slash command from the chat goes in as typed and does not leave the chat waiting
  {
    const t = setup({ conversationId: "s1" });
    t.stream.sendTurn("/model sonnet");
    assert.deepEqual(t.sent[0], { text: "/model sonnet", sessionId: "s1", fresh: false });
    assert.equal(t.stream.getActivity().state, "idle");
  }

  // 5. Interrupted: no Stop event, so the state from hc ends the turn and keeps the text so far
  {
    const t = setup({ conversationId: "s1" });
    t.rec("UserPromptSubmit", { prompt: "go" });
    t.on.onStatus("working");
    t.text("m1", 0, "Half an answer");
    t.stream.cancel();
    assert.equal(t.interrupts, 1);
    t.on.onStatus("idle");
    await wait(760);
    assert.equal(t.stream.getActivity().state, "idle");
    assert.equal(t.turns[0].response, "Half an answer");
  }

  // 6. Blocked on a question, then answered
  {
    const t = setup({ conversationId: "s1" });
    t.rec("UserPromptSubmit", { prompt: "go" });
    t.on.onStatus("blocked");
    assert.equal(t.stream.getActivity().phase, "blocked");
    t.on.onStatus("working");
    assert.equal(t.stream.getActivity().phase, "thinking");
  }

  // 7. The terminal closing, or refusing a message, is shown and not left as "working"
  {
    const t = setup({ conversationId: "s1" });
    t.rec("UserPromptSubmit", { prompt: "go" });
    t.on.onGone();
    assert.equal(t.stream.getActivity().state, "error");
    t.sendResult = { ok: false, error: "blocked" };
    t.stream.sendTurn("again");
    await wait(5);
    assert.equal(t.stream.getActivity().state, "error");
  }

  // 8. Only ending the session kills the program
  {
    const t = setup({ conversationId: "s1" });
    t.stream.detach(20);
    assert.deepEqual(t.closes, [{}]);
    await wait(40);
    assert.deepEqual(t.closes, [{}, { kill: true }]);
  }

  // 9. The hook script: whole records under parallel writes, patches hidden on screen only, never exit 2
  {
    const log = path.join(dir, "it's a log.jsonl");
    const command = hookSettings(log).hooks.MessageDisplay[0].hooks[0].command;
    const run = (rec) => execFileSync("sh", ["-c", command], { input: JSON.stringify(rec), encoding: "utf8" });
    const out = run({ hook_event_name: "MessageDisplay", delta: `before\n${patch}\nafter` });
    assert.equal(JSON.parse(out).hookSpecificOutput.displayContent, "before\nafter");
    assert.equal(run({ hook_event_name: "MessageDisplay", delta: "plain" }), "");
    await Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((done) => {
      const p = spawn("sh", ["-c", command]);
      p.on("exit", done);
      p.stdin.end(JSON.stringify({ hook_event_name: "PostToolUse", i, big: "x".repeat(100_000) }));
    })));
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines.length, 14);
    assert.equal(lines[0].delta, `before\n${patch}\nafter`);
    assert.equal(fs.statSync(log).mode & 0o777, 0o600);
    fs.mkdirSync(path.join(dir, "gone"));
    const broken = hookSettings(path.join(dir, "missing", "log")).hooks.PreToolUse[0].hooks[0].command;
    execFileSync("sh", ["-c", broken], { input: "{}", stdio: ["pipe", "ignore", "ignore"] }); // throws unless exit 0
  }

  console.log("copilot-terminal.test.mjs: all 9 suites passed");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
