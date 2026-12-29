import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCopilotStats, limit } from "./copilot-stats.mjs";
import { statusSettings } from "./copilot-terminal.mjs";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "void-stats-"));
const stateDir = path.join(home, "state");
const projects = path.join(home, ".claude/projects/-work");
for (const d of [stateDir, projects]) fs.mkdirSync(d, { recursive: true });
const soon = Math.round(Date.now() / 1000) + 3600;
const line = (o) => `${JSON.stringify(o)}\n`;
const says = (id, usage, extra = {}) => line({ type: "assistant", message: { id, model: "claude-test", usage }, ...extra });

try {
  const stats = createCopilotStats({ stateDir, home, env: {} });
  const cur = { id: "claude", name: "Claude", conversation_id: "s1", log_path: path.join(stateDir, "events.jsonl") };
  assert.equal(stats.read(null), null);
  // Nothing is known yet: nothing is made up.
  assert.deepEqual(stats.read(cur, { mine: true }).limits, []);
  assert.equal(stats.read(cur, { mine: true }).tokens, null);

  // A message logged several times counts once, and a line still being written waits.
  const log = path.join(projects, "s1.jsonl");
  fs.writeFileSync(log, says("m1", { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 8, output_tokens: 1 })
    + says("m1", { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 8, output_tokens: 50 }) + '{"type":"assistant","message":{"id":"m2","usage":');
  fs.writeFileSync(cur.log_path, line({ hook_event_name: "Stop", model: "claude-test", effort: { level: "high" }, context_window: { context_window_size: 1000 } }));
  let r = stats.read(cur, { mine: true });
  assert.deepEqual(r.tokens, { written: 50, read: 10, reused: 100, replies: 1 });
  assert.deepEqual(r.context, { used: 110, size: 1000, percent: 11 });
  assert.equal(r.effort, "high");
  fs.appendFileSync(log, '{"input_tokens":0,"cache_read_input_tokens":200,"output_tokens":5}}}\n');
  assert.deepEqual(stats.read(cur, { mine: true }).tokens, { written: 55, read: 10, reused: 300, replies: 2 });

  // The same for any session on this computer, one beside the other.
  fs.writeFileSync(path.join(projects, "s9.jsonl"), says("n1", { input_tokens: 7, output_tokens: 1 }));
  assert.deepEqual([stats.heldBy("s1"), stats.heldBy("s9"), stats.heldBy("s1"), stats.heldBy("nobody")], [200, 7, 200, null]);
  assert.equal(stats.read(cur, { mine: true }).tokens.replies, 2, "each is read once");

  // The status line's own numbers win; a reading of another session gives only the quota.
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { displayName: "Ada", emailAddress: "ada@example.com", planDisplayName: "Max", organizationRateLimitTier: "default_claude_max_20x" } }));
  const status = { session_id: "s1", model: { display_name: "Test 1" }, cost: { total_cost_usd: 1.5 }, context_window: { total_input_tokens: 400, context_window_size: 1000, used_percentage: 50 }, rate_limits: { seven_day: { used_percentage: 80, resets_at: soon } } };
  fs.writeFileSync(stats.statusFile("claude"), JSON.stringify(status));
  r = stats.read(cur, { mine: true });
  assert.equal(r.model, "Test 1");
  assert.equal(r.context.percent, 50);
  assert.equal(r.cost_usd, 1.5);
  assert.deepEqual(r.limits, [{ id: "seven_day", label: "7-day limit", percent: 80, resets_at: soon * 1000 }]);
  assert.deepEqual(r.account, { name: "Ada", email: "ada@example.com", organization: null, plan: "Max 20x" });
  assert.equal(stats.read({ ...cur, conversation_id: "s2" }, { mine: true }).cost_usd, null);

  // Someone else's screen shows the ship, not the owner's account.
  const guest = JSON.stringify(stats.read(cur));
  assert.doesNotMatch(guest, /ada|Ada|80|1\.5/);

  // A window that has reset is empty again.
  assert.deepEqual(limit("x", "X", 90, 100, 200_000), { id: "x", label: "X", percent: 0, resets_at: null });
  assert.equal(limit("x", "X", undefined, soon), null);

  const codexLog = path.join(stateDir, "codex.jsonl");
  fs.writeFileSync(codexLog, line({ type: "turn_context", payload: { model: "gpt-test", effort: "high" } }) + line({ type: "event_msg", payload: { type: "token_count",
    info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 }, last_token_usage: { input_tokens: 50 }, model_context_window: 200 },
    rate_limits: { primary: { used_percent: 66, window_minutes: 10080, resets_at: soon }, secondary: null, plan_type: "pro" } } }));
  r = stats.read({ id: "codex", name: "Codex", log_path: codexLog }, { mine: true });
  assert.deepEqual([r.context.percent, r.limits[0].label, r.tokens.read, r.model], [25, "7-day limit", 40, "gpt-test"]);

  // The status line keeps its input and still runs the person's own, quotes and all.
  fs.writeFileSync(path.join(home, ".claude/settings.json"), JSON.stringify({ statusLine: { type: "command", command: "printf \"it's \"; cat", padding: 2 } }));
  delete process.env.CLAUDE_CONFIG_DIR;
  const out = path.join(stateDir, "kept.json");
  const { statusLine } = statusSettings(out, undefined, home);
  assert.equal(statusLine.padding, 2);
  assert.equal(spawnSync("sh", ["-c", statusLine.command], { input: '{"a":1}', encoding: "utf8" }).stdout, `it's {"a":1}`);
  assert.equal(fs.readFileSync(out, "utf8"), '{"a":1}');
  console.log("copilot stats tests passed");
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
