import assert from "node:assert/strict";
import { formatToolLabel } from "./copilot-stream.mjs";

// Human-readable tool labels
{
  assert.equal(formatToolLabel("call_mcp_tool", { ToolName: "void_talk", Arguments: { text: "Hey!" } }).label, "Speaking in Void");
  assert.equal(formatToolLabel("run_command", { CommandLine: "cargo test" }).label, "Running cargo test");
  assert.equal(formatToolLabel("read_file", { Path: "/tmp/SKILL.md" }).label, "Reading SKILL.md");
}

console.log("copilot-stream.test.mjs: passed");
