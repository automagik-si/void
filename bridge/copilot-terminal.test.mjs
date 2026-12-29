import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCopilotStream } from "./copilot-stream.mjs";
import { COPILOT_PROGRAMS } from "./copilot-programs.mjs";
import { createCopilotTerminal, hookSettings } from "./copilot-terminal.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-terminal-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const patch = '{"op":"add","path":"/root","value":"a"}';

// The real engine with a stand-in for the hc terminal.
function setup(cfg = {}) {
  const { copilotId = "claude" } = cfg;
  const t = { turns: [], typed: [], offsets: [], sent: [], opened: [], interrupts: 0, closes: [], on: null, end: 0 };
  t.stream = createCopilotStream({
    onTurnComplete: (x) => t.turns.push(x),
    onHumanPrompt: (x) => t.typed.push(x),
    onLogOffset: (x) => t.offsets.push(x.offset),
    terminalFactory: (_, on) => {
      t.on = on;
      return {
        open: async (o) => { t.opened.push(o); return { ok: true }; },
        send: async (text, sessionId, fresh) => { t.sent.push({ text, sessionId, fresh }); return t.sendResult || { ok: true }; },
        interrupt: async () => { t.interrupts++; },
        close: (o = {}) => { t.closes.push(o); },
        position: () => ({ path: "log", offset: t.end }), trimLog() {},
      };
    },
  });
  t.raw = (rec) => { t.end += 10; t.on.onRecord(rec); };
  t.rec = (hook_event_name, fields = {}) => t.raw({ hook_event_name, prompt_id: "p1", ...fields });
  t.text = (message_id, index, delta, prompt_id = "p1") => t.rec("MessageDisplay", { message_id, index, delta, prompt_id });
  t.stream.start({ copilotId, cwd: dir, ...cfg });
  return t;
}

try {
  // 1. Batches logged out of order are put back in order; a subagent's events are ignored
  {
    const r = COPILOT_PROGRAMS.claude.createReader();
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
    assert.equal(t.turns[0].response, `Looking.\n${patch}\n\nFound it.`, "every block of the turn is kept");
    assert.equal(t.turns[0].response.slice(t.turns[0].breaks[0]), "Found it.");
    assert.equal(t.turns[0].conversation_id, "s1");
    assert.equal(t.stream.getActivity().state, "idle", "a late line does not reopen the turn");
    assert.equal(t.typed.length, 0);
    assert.deepEqual(t.offsets, [20, 70, 80], "saved when the turn starts, when it ends, and past late lines");
  }

  // 3. Typed in the terminal: reaches the chat. Notes from hc and commands from the chat do not.
  {
    const t = setup({ conversationId: "s1" });
    assert.deepEqual(t.opened, [{ sessionId: "s1", attachOnly: false }]);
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
    t.stream.sendTurn("again");
    t.on.onStatus("idle");
    await wait(760);
    assert.equal(t.stream.getActivity().state, "working", "idle while the message waits to be picked up is not the end");
    t.on.onStatus("working");
    t.on.onStatus("idle");
    await wait(760);
    assert.equal(t.turns[1].response, "", "an empty turn does not repeat the last answer");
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

  // 9. Codex: whole messages, commands taken from its scripts, its own end of turn
  {
    const t = setup({ copilotId: "codex" });
    const event = (payload) => t.raw({ type: "event_msg", payload: { turn_id: "t1", ...payload } });
    const said = (type, text) => event({ type: "item_completed", item: { type, content: [{ text }] } });
    t.on.onSession("cx-1");
    said("UserMessage", "typed by hand");
    assert.deepEqual(t.typed.map((x) => x.text), ["typed by hand"]);
    said("AgentMessage", "On it.");
    t.raw({ type: "response_item", payload: { type: "custom_tool_call", call_id: "c1", name: "exec", input: 'await tools.exec_command({cmd:"cargo \\"x\\" test"})' } });
    assert.equal(t.stream.getActivity().label, 'Running cargo "x" test');
    t.raw({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1" } });
    said("AgentMessage", "Done.");
    event({ type: "task_complete", last_agent_message: "Done." });
    assert.deepEqual(t.turns.map((x) => [x.response, x.conversation_id]), [["On it.\n\nDone.", "cx-1"]]);
  }

  // 10. Antigravity: no end of turn in its log, so the state from hc ends it with the last message
  {
    const t = setup({ copilotId: "antigravity" });
    t.stream.sendTurn("[Void · Captain]: hi");
    t.on.onStatus("working");
    t.raw({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "<USER_REQUEST>\n[Void · Captain]: hi\n</USER_REQUEST>\n<USER_SETTINGS>x" });
    t.raw({ type: "PLANNER_RESPONSE", step_index: 1, content: "Looking.", tool_calls: [{ name: "run_command", args: { CommandLine: '"ls"' } }] });
    assert.equal(t.stream.getActivity().label, "Running ls");
    t.raw({ type: "GENERIC" });
    t.raw({ type: "PLANNER_RESPONSE", step_index: 3, content: "All good." });
    t.on.onStatus("done");
    await wait(760);
    assert.equal(t.typed.length, 0);
    assert.deepEqual(t.turns.map((x) => x.response), ["Looking.\n\nAll good."]);
    // Read again by a restarted bridge, after its state was already "done"
    t.raw({ type: "PLANNER_RESPONSE", step_index: 4, content: "Later." });
    await wait(760);
    assert.equal(t.stream.getActivity().state, "idle");
    assert.equal(t.turns[1].response, "Later.");
  }

  // 11. Alex: the reply ends the turn, an unreachable model is said out loud, and it is not reopened when closed
  {
    const t = setup({ copilotId: "alex", conversationId: "alex-tui-1-2" });
    assert.equal(t.opened[0].attachOnly, true);
    t.stream.sendTurn("hi");
    t.raw({ type: "llm_retry_incident", http_status: 503 });
    assert.match(t.stream.getActivity().label, /not answering \(503\)/);
    t.raw({ type: "message", finish_reason: "tool_calls", message: { role: "assistant", content: [{ type: "toolCall", id: "a", name: "bash", arguments: { command: "ls" } }] } });
    assert.equal(t.stream.getActivity().label, "Running ls");
    t.raw({ type: "tool_result", tool_call_id: "a", ok: true, output_preview: "x" });
    t.raw({ type: "message", finish_reason: "stop", message: { role: "assistant", content: [{ type: "thinking", thinking: "…" }, { type: "text", text: "Hello." }] } });
    assert.equal(t.turns[0].response, "Hello.");
  }

  // 12. A message sent while the program is asking something is kept and said to be, and the turn stays open (words-wait.test.mjs)
  {
    const t = setup({ conversationId: "s1" });
    t.on.onStatus("blocked");
    t.sendResult = { ok: false, error: "terminal is waiting on a dialog (typing would answer its dialog)" };
    t.stream.sendTurn("hi");
    await wait(5);
    const a = t.stream.getActivity();
    assert.deepEqual([a.state, a.phase, a.label], ["working", "blocked", "Waiting for an answer"]);
  }

  // 13. How each program is started: resuming, its first message, and only Void's tools pre-approved in Codex
  {
    const argv = (id, opts) => COPILOT_PROGRAMS[id].argv({ mcpUrl: "http://x/mcp", settingsPath: "/s" }, { sessionId: null, prompt: null, ...opts });
    const codex = argv("codex", { sessionId: "c1", prompt: "hi" });
    assert.deepEqual(codex.slice(-3), ["resume", "c1", "hi"]);
    assert.deepEqual(codex.filter((x) => /approv|bypass/.test(x)), ['mcp_servers.void.default_tools_approval_mode="approve"']);
    // The mark of a session stands in no list of processes: Codex gets it from the file, through its environment.
    const mcpPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "void-codex-")), "it's mcp.json"), url = "http://127.0.0.1:7777/mcp?actor=copilot-codex&role=copilot&session=5e55-10n";
    fs.writeFileSync(mcpPath, JSON.stringify({ mcpServers: { void: { type: "http", url } } }, null, 2));
    fs.writeFileSync(path.join(path.dirname(mcpPath), "codex"), '#!/bin/sh\nprintf "%s\\n" "$VOID_SESSION" "$@"\n', { mode: 0o755 });
    const run = COPILOT_PROGRAMS.codex.argv({ mcpUrl: url, mcpPath, settingsPath: "/s" }, { sessionId: "c1", prompt: "say $HOME" });
    assert.ok(!run.join(" ").includes("5e55-10n"), run.join(" "));
    const [session, ...given] = spawnSync(run[0], run.slice(1), { encoding: "utf8", env: { ...process.env, PATH: `${path.dirname(mcpPath)}:${process.env.PATH}` } }).stdout.trim().split("\n");
    assert.deepEqual([session, given[0], given[2], given[4], given.slice(-3)], ["5e55-10n", "--no-daemon", 'mcp_servers.void.url="http://127.0.0.1:7777/mcp?actor=copilot-codex&role=copilot"', 'mcp_servers.void.env_http_headers={"X-Void-Session"="VOID_SESSION"}', ["resume", "c1", "say $HOME"]]);
    fs.rmSync(path.dirname(mcpPath), { recursive: true });
    assert.deepEqual(argv("antigravity", { sessionId: "a1", prompt: "hi" }).slice(-4), ["--conversation", "a1", "-i", "hi"]);
    assert.deepEqual(argv("claude", { sessionId: "k1", prompt: "hi" }).slice(-5), ["--resume", "k1", "--settings", "/s", "hi"]);
    assert.deepEqual(argv("alex", {}), ["alex", "tui"]);
  }

  // 14. After "new conversation" a program can hold two logs: the one written last is followed
  {
    const agy = path.join(dir, ".gemini", "antigravity-cli");
    const script = `
      import fs from "node:fs";
      import { COPILOT_PROGRAMS } from ${JSON.stringify(path.join(import.meta.dirname, "copilot-programs.mjs"))};
      fs.mkdirSync("${agy}/presence", { recursive: true });
      const touch = (file, time) => { fs.writeFileSync(file, "{}\\n"); fs.utimesSync(file, time, time); };
      fs.mkdirSync("${dir}/alex/x", { recursive: true });
      const see = () => ["antigravity", "alex"].map((k) => COPILOT_PROGRAMS[k].findLog(process.pid)?.sessionId.replace(String(process.pid), "PID") ?? null);
      const seen = [see()];
      for (const [id, time] of [["one", 100], ["two", 200], ["three", 150]]) {
        fs.openSync("${agy}/presence/" + id + ".lock", "w");
        const logs = "${agy}/brain/" + id + "/.system_generated/logs";
        fs.mkdirSync(logs, { recursive: true });
        touch(logs + "/transcript_full.jsonl", time);
        touch("${dir}/alex/x/alex-tui-" + time + "-" + process.pid + ".jsonl", time);
        seen.push(see());
      }
      console.log(JSON.stringify(seen));`;
    const out = execFileSync(process.execPath, ["-e", script], { env: { ...process.env, HOME: dir, ALEX_SESSIONS_DIR: path.join(dir, "alex") }, encoding: "utf8" });
    assert.deepEqual(JSON.parse(out), [[null, null], ["one", "alex-tui-100-PID"], ["two", "alex-tui-200-PID"], ["two", "alex-tui-200-PID"]]);
  }

  // 15. A stop waits for the message before it, which hc can hold for a moment
  {
    const bin = path.join(dir, "bin");
    const calls = path.join(dir, "calls");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh
case $1 in
  get) echo '{"address":"t1","state":"live","pid":1,"status":{"app":"codex","state":"idle"}}' ;;
  send) sleep 0.3; echo send >> "${calls}" ;;
  interrupt) echo interrupt >> "${calls}" ;;
esac
`, { mode: 0o755 });
    const none = () => {};
    const terminal = createCopilotTerminal(
      { copilotId: "codex", termName: "x", cwd: dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
      { onRecord: none, onSession: none, onStatus: none, onOpen: none, onGone: none },
    );
    terminal.send("hi", "s1");
    await terminal.interrupt();
    terminal.close();
    assert.equal(fs.readFileSync(calls, "utf8"), "send\ninterrupt\n");
  }

  // 16. The hook script: whole records under parallel writes, patches hidden on screen only, never exit 2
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

  // 16b. A subagent cannot tick: the hook refuses it, lets everything else be, and refuses it too when it cannot look
  {
    const log = path.join(dir, "ticks.jsonl");
    const ask = (tool_input, more = { agent_id: "a1" }, script, bun) => {
      const command = hookSettings(log, script, bun).hooks.PreToolUse[0].hooks[0].command;
      const out = execFileSync("sh", ["-c", command], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "mcp__void__void_view", tool_input, ...more }), encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
      return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "";
    };
    const tick = { op: "result", params: { id: "job", n: 1, state: "checked" } };
    const list = [{ text: "x", state: "checked" }];
    for (const refused of [tick, { op: "thing_put", params: { id: "job", data: { results: list } } }, { op: "thing_put", params: { id: "job", data: { results: null } } },
      { op: "thing_put", params: { things: [{ id: "a", data: {} }, { id: "job", data: { results: list } }] } }, { op: "result", params: JSON.stringify(tick.params) }]) {
      assert.equal(ask(refused), "deny", JSON.stringify(refused));
    }
    for (const fine of [{ op: "result", params: { id: "job", n: 1, state: "shown" } }, { op: "result", params: { id: "job", n: 1, state: "open", note: "results checked" } },
      { op: "thing_put", params: { id: "job", data: { title: "results checked" } } }, { op: "thing_get", params: { id: "results" } }]) {
      assert.equal(ask(fine), "", JSON.stringify(fine));
    }
    assert.equal(ask(tick, {}), "", "the copilot itself ticks");
    assert.equal(ask(tick, { agent_id: "a1", tool_name: "mcp__other__write" }), "");
    assert.equal(ask(tick, { agent_id: "a1" }, undefined, "/nowhere/bun"), "deny", "a check that cannot run does not let a tick through");
    assert.equal(ask({ op: "canvas" }, { agent_id: "a1" }, undefined, "/nowhere/bun"), "", "and stops nothing else");
    assert.equal(ask(tick, {}, undefined, "/nowhere/bun"), "");
    assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 14, "every event is still logged");
  }

  // 16c. A subagent of the copilot is told at its start how to speak on its card; a purpose's agent is not
  {
    const none = () => {};
    const on = { onRecord: none, onSession: none, onStatus: none, onOpen: none, onGone: none };
    const written = (more) => {
      const settingsPath = path.join(dir, "card-settings.json");
      createCopilotTerminal({ copilotId: "claude", termName: "card", cwd: dir, settingsPath, logPath: path.join(dir, "card.jsonl"), ...more }, on).close();
      return JSON.parse(fs.readFileSync(settingsPath, "utf8")).hooks;
    };
    assert.equal(written({ program: COPILOT_PROGRAMS.claude, single: true }).SubagentStart, undefined);
    assert.ok(written({}).PermissionRequest, "the copilot's questions are heard");
    assert.equal(written({ program: COPILOT_PROGRAMS.claude, single: true }).PermissionRequest, undefined, "nobody else's");
    const [hook] = written({}).SubagentStart?.[0].hooks ?? [];
    assert.ok(hook, "the copilot's settings ask for it");
    const event = JSON.stringify({ hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "general-purpose" });
    const out = JSON.parse(execFileSync("sh", ["-c", hook.command], { input: event, encoding: "utf8" })).hookSpecificOutput;
    assert.equal(out.hookEventName, "SubagentStart");
    for (const needed of [/`Now: /, /`Number: .+ \| /, /`Preview: http:\/\/127\.0\.0\.1:<port>\/`/, /does not code/, /never a guess/]) assert.match(out.additionalContext, needed);
    assert.ok(out.additionalContext.split(/\s+/).length <= 90);
    // A log that cannot be written does not stop the agent, nor the words.
    const broken = hookSettings(path.join(dir, "no", "log"), undefined, undefined, ["SubagentStart"]).hooks.SubagentStart[0].hooks[0].command;
    assert.match(execFileSync("sh", ["-c", broken], { input: event, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }), /additionalContext/);
  }

  // 17. A caller's own program: its label and settings, and a single one is never started twice
  {
    const bin = path.join(dir, "bin17");
    const calls = path.join(dir, "calls17");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh
printf '%s ' "$@" >> "${calls}"; echo >> "${calls}"
case $1 in
  get) exit 1 ;;
  run) echo '{"address":"t3"}' ;;
esac
`, { mode: 0o755 });
    const none = () => {};
    const settingsPath = path.join(dir, "own-settings.json");
    const cfg = {
      program: { ...COPILOT_PROGRAMS.claude, argv: () => ["mine", "--flag"] },
      single: true, purpose: "existo para x", settings: { autoMemoryEnabled: false },
      termName: "own", cwd: dir, settingsPath, logPath: path.join(dir, "own.jsonl"),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    };
    const on = { onRecord: none, onSession: none, onStatus: none, onOpen: none, onGone: none };
    const terminal = createCopilotTerminal(cfg, on);
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(settings.autoMemoryEnabled, false);
    assert.ok(settings.hooks.Stop);
    assert.equal((await terminal.send("hi", null)).ok, false);
    assert.doesNotMatch(fs.readFileSync(calls, "utf8"), /^run /m, "a program that is gone stays gone");
    const opening = terminal.open({ fresh: true });
    const started = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : "").split("\n").find((l) => l.startsWith("run "));
    for (let i = 0; i < 200 && !started(); i++) await wait(50); // on a busy computer a program takes its time to start
    terminal.close();
    await opening;
    const run = started();
    assert.match(run, /--label purpose=existo para x -- mine --flag/);
    await createCopilotTerminal(cfg, on).close({ kill: true });
    assert.match(fs.readFileSync(calls, "utf8"), /kill own --json/, "removed by name when Void has no address");
  }

  console.log("copilot-terminal.test.mjs: all 17 suites passed");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
