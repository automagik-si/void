import assert from "node:assert/strict";
import { parseStreamLine, formatToolLabel } from "./copilot-stream.mjs";

// 1. Antigravity init + tool + text_delta + result
{
  const init = parseStreamLine("antigravity", JSON.stringify({
    event: "init",
    conversation_id: "conv-123",
    init: { cwd: "/tmp", tools: ["run_command", "call_mcp_tool"] },
  }));
  assert.equal(init.length, 1);
  assert.equal(init[0].kind, "init");
  assert.equal(init[0].conversation_id, "conv-123");

  const toolStart = parseStreamLine("antigravity", JSON.stringify({
    event: "step_update",
    step_update: {
      step_index: 2,
      state: "ACTIVE",
      step_type: "tool",
      tool_name: "run_command",
      tool_info: { name: "run_command", parameters: { CommandLine: "git status" } },
    },
  }));
  assert.equal(toolStart[0].kind, "tool_start");
  assert.equal(toolStart[0].name, "run_command");

  const toolDone = parseStreamLine("antigravity", JSON.stringify({
    event: "step_update",
    step_update: {
      step_index: 2,
      state: "DONE",
      step_type: "tool",
      tool_name: "run_command",
      duration_seconds: 0.42,
      tool_info: { output: "clean" },
    },
  }));
  assert.equal(toolDone[0].kind, "tool_done");
  assert.equal(toolDone[0].duration_ms, 420);

  const delta = parseStreamLine("antigravity", JSON.stringify({
    event: "step_update",
    step_update: { step_index: 3, state: "ACTIVE", step_type: "agent_response", text_delta: "Hello " },
  }));
  assert.equal(delta[0].kind, "text_delta");
  assert.equal(delta[0].text, "Hello ");

  const res = parseStreamLine("antigravity", JSON.stringify({
    event: "result",
    result: { conversation_id: "conv-123", status: "SUCCESS", response: "Hello Captain!", duration_seconds: 1.5, usage: { total_tokens: 99 } },
  }));
  assert.equal(res[0].kind, "result");
  assert.equal(res[0].status, "ok");
  assert.equal(res[0].response, "Hello Captain!");
  assert.equal(res[0].duration_ms, 1500);
}

// 2. Claude stream-json events
{
  const cInit = parseStreamLine("claude", JSON.stringify({ type: "system", subtype: "init", session_id: "cl-9", tools: ["Bash"] }));
  assert.equal(cInit[0].kind, "init");
  assert.equal(cInit[0].conversation_id, "cl-9");

  const cDelta = parseStreamLine("claude", JSON.stringify({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi!" } },
  }));
  assert.equal(cDelta[0].kind, "text_delta");
  assert.equal(cDelta[0].text, "Hi!");

  const cRes = parseStreamLine("claude", JSON.stringify({ type: "result", is_error: false, result: "Hi!", session_id: "cl-9", duration_ms: 800 }));
  assert.equal(cRes[0].kind, "result");
  assert.equal(cRes[0].status, "ok");
}

// 3. Codex JSONL events
{
  const th = parseStreamLine("codex", JSON.stringify({ type: "thread.started", thread_id: "th-7" }));
  assert.equal(th[0].conversation_id, "th-7");

  const cmd = parseStreamLine("codex", JSON.stringify({ type: "item.started", item: { id: "i1", type: "command_execution", command: "ls" } }));
  assert.equal(cmd[0].kind, "tool_start");
}

// 4. Human-readable tool labels
{
  assert.equal(formatToolLabel("call_mcp_tool", { ToolName: "void_talk", Arguments: { text: "Hey!" } }).label, "Speaking in Void");
  assert.equal(formatToolLabel("run_command", { CommandLine: "cargo test" }).label, "Running cargo test");
  assert.equal(formatToolLabel("read_file", { Path: "/tmp/SKILL.md" }).label, "Reading SKILL.md");
}

console.log("copilot-stream.test.mjs: all 4 suites passed");
