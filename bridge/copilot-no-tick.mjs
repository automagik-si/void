// PreToolUse hook output for a subagent's void_view call: it may say a result is ready, never that it is checked.
// The copilot and its subagents share one MCP connection, so only the hook (it gets `agent_id`) can tell them apart.
const { agent_id, tool_name, tool_input } = JSON.parse(await Bun.stdin.text());
const read = (v) => (typeof v === "string" ? JSON.parse(v) : v);

if (agent_id && tool_name?.endsWith("__void_view")) {
  const { op } = tool_input, p = read(tool_input.params) ?? {};
  const ticks = op === "result" && p.state === "checked";
  const rewrites = op === "thing_put" && [p, ...[p.things ?? []].flat()].some((t) => Object.hasOwn(Object(t?.data), "results"));
  if (ticks || rewrites) {
    console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Only the copilot ticks a result or changes the list. When one of yours is ready, call void_view with op \"result\" and state \"shown\"; the copilot checks it.",
    } }));
  }
}
