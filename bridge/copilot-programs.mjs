/**
 * How Void starts each copilot in an `hc` terminal, and how it reads what the copilot does.
 *
 * Every program keeps a log of its session. Claude Code's comes from hooks Void adds, line by line.
 * The others write their own, one whole message at a time.
 *
 *   argv(cfg, { sessionId, prompt })  the command line; `prompt` is null unless `takesPrompt`
 *   resumes                           can continue a conversation after the program was closed
 *   takesPrompt                       accepts its first message on the command line
 *   findLog(pid)                      { path, sessionId } of the log that process is writing (Linux /proc)
 *   createReader()                    turns log records into the actions the stream engine applies
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.HOME || os.homedir();
const CODEX = path.join(HOME, ".codex");
const AGY = path.join(HOME, ".gemini", "antigravity-cli");
const ALEX_SESSIONS = process.env.ALEX_SESSIONS_DIR || path.join(HOME, ".alex", "sessions");

const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const message = (text) => (text ? [{ kind: "text_break" }, { kind: "text_delta", text }] : []);
// After "new conversation" a program can keep the old one open too: the one written last is on screen.
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const latest = (logs) => logs.reduce((a, b) => (a && mtime(a.path) >= mtime(b.path) ? a : b), null);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/* ---------- Claude Code: hook events ---------- */

function createClaudeReader() {
  let messages = new Map(); // message_id -> { next, held }: batches can be logged out of order
  return {
    reset() { messages = new Map(); },
    turnOf: (rec) => rec.prompt_id || null,
    read(rec) {
      if (rec.agent_id) return []; // a subagent's events are not this conversation
      switch (rec.hook_event_name) {
        case "SessionStart":
          return [{ kind: "init", conversation_id: rec.session_id || null, tools: [] }];
        case "UserPromptSubmit":
          return [{ kind: "prompt", text: String(rec.prompt || "") }];
        case "PreToolUse":
          return [{ kind: "tool_start", id: rec.tool_use_id, name: rec.tool_name || "tool", params: rec.tool_input || {} }];
        case "PostToolUse": {
          const out = rec.tool_response?.stdout ?? rec.tool_response ?? "";
          const text = typeof out === "string" ? out : JSON.stringify(out);
          return [{ kind: "tool_done", id: rec.tool_use_id, output_preview: text.slice(0, 140) }];
        }
        case "PostToolUseFailure":
          return [{ kind: "tool_done", id: rec.tool_use_id, error: String(rec.error || "tool_error").slice(0, 100) }];
        case "MessageDisplay": {
          const actions = [];
          let msg = messages.get(rec.message_id);
          if (!msg) {
            messages.set(rec.message_id, (msg = { next: 0, held: new Map() }));
            actions.push({ kind: "text_break" });
          }
          msg.held.set(rec.index, rec.delta || "");
          while (msg.held.has(msg.next)) {
            actions.push({ kind: "text_delta", text: msg.held.get(msg.next) });
            msg.held.delete(msg.next++);
          }
          return actions;
        }
        case "Stop":
          return [{ kind: "result", status: "ok", response: rec.last_assistant_message || "" }];
        case "StopFailure":
          return [{ kind: "result", status: "error", response: "", error: String(rec.error_details || rec.error || "The turn failed") }];
        default:
          return [];
      }
    },
  };
}

/* ---------- Codex: rollout file ---------- */

// Codex holds a lock named after its session. The kernel says which process holds which lock.
function findCodexLog(pid) {
  let locks;
  try { locks = fs.readFileSync("/proc/locks", "utf8"); } catch { return null; }
  const inodes = new Set([...locks.matchAll(/ (\d+) [0-9a-f]+:[0-9a-f]+:(\d+) /g)].filter((m) => Number(m[1]) === pid).map((m) => Number(m[2])));
  if (!inodes.size) return null;
  const dir = path.join(CODEX, "thread-writer-locks");
  const logs = [];
  for (const f of list(dir)) {
    try { if (!inodes.has(fs.statSync(path.join(dir, f)).ino)) continue; } catch { continue; }
    const sessionId = path.basename(f, ".lock");
    const file = codexLogOf(sessionId);
    if (file) logs.push({ path: file, sessionId });
  }
  return latest(logs);
}

// sessions/<year>/<month>/<day>/rollout-<time>-<session>.jsonl. Looked for once per session.
const codexLogs = new Map();
function codexLogOf(sessionId) {
  if (codexLogs.has(sessionId)) return codexLogs.get(sessionId);
  const root = path.join(CODEX, "sessions");
  const newest = (d) => list(d).filter((x) => /^\d+$/.test(x)).sort().reverse();
  for (const y of newest(root)) for (const m of newest(path.join(root, y))) for (const d of newest(path.join(root, y, m))) {
    const name = list(path.join(root, y, m, d)).find((x) => x.endsWith(`-${sessionId}.jsonl`));
    if (!name) continue;
    const file = path.join(root, y, m, d, name);
    // A helper agent's log is not this conversation. Its first line says so.
    const head = Buffer.alloc(4096);
    const fd = fs.openSync(file, "r");
    const n = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    if (!n) return null;
    const found = /"thread_source":"subagent"|"source":\{"subagent"/.test(head.toString("utf8", 0, n)) ? null : file;
    codexLogs.set(sessionId, found);
    return found;
  }
  return null;
}

function createCodexReader() {
  return {
    reset() {},
    turnOf: (rec) => rec.payload?.turn_id || rec.payload?.internal_chat_message_metadata_passthrough?.turn_id || null,
    read(rec) {
      const p = rec.payload || {};
      if (rec.type === "event_msg") {
        if (p.type === "task_complete") return [{ kind: "result", status: "ok", response: p.last_agent_message || "" }];
        if (p.type === "turn_aborted") return [{ kind: "result", status: "ok", response: "" }];
        if (p.type === "error") return [{ kind: "result", status: "error", response: "", error: String(p.message || "The turn failed") }];
        if (p.type !== "item_completed") return [];
        const text = (p.item?.content || []).map((c) => c.text || "").join("");
        if (p.item?.type === "UserMessage") return [{ kind: "prompt", text }];
        if (p.item?.type === "AgentMessage") return message(text);
      } else if (rec.type === "response_item") {
        if (p.type === "function_call") {
          return [{ kind: "tool_start", id: p.call_id, name: p.name || "tool", params: parse(p.arguments) || {} }];
        }
        if (p.type === "custom_tool_call") {
          // Codex runs commands from a script: show the first command in it.
          const cmd = /\bcmd"?\s*:\s*("(?:[^"\\]|\\.)*")/.exec(p.input || "");
          return [{ kind: "tool_start", id: p.call_id, name: cmd ? "command_execution" : p.name || "tool", params: cmd ? { command: parse(cmd[1]) } : {} }];
        }
        if (p.type === "function_call_output" || p.type === "custom_tool_call_output") return [{ kind: "tool_done", id: p.call_id }];
      }
      return [];
    },
  };
}

/* ---------- Antigravity: transcript ---------- */

// Antigravity keeps presence/<conversation>.lock open while it has that conversation on screen.
function findAntigravityLog(pid) {
  const logs = [];
  let presence;
  try { presence = fs.realpathSync(path.join(AGY, "presence")); } catch { return null; }
  for (const fd of list(`/proc/${pid}/fd`)) {
    let target;
    try { target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
    if (path.dirname(target) !== presence || !target.endsWith(".lock")) continue;
    const sessionId = path.basename(target, ".lock");
    // transcript.jsonl beside it cuts long replies short.
    const file = path.join(AGY, "brain", sessionId, ".system_generated", "logs", "transcript_full.jsonl");
    if (fs.existsSync(file)) logs.push({ path: file, sessionId });
  }
  return latest(logs);
}

function createAntigravityReader() {
  return {
    reset() {},
    turnOf: () => null,
    // It logs no end of turn: hc reports that the program stopped working.
    read(rec) {
      if (rec.type === "USER_INPUT" && rec.source === "USER_EXPLICIT") {
        const text = String(rec.content || "");
        return [{ kind: "prompt", text: /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(text)?.[1] ?? text }];
      }
      if (rec.type === "PLANNER_RESPONSE") {
        const tools = (rec.tool_calls || []).map((t, i) => ({
          kind: "tool_start",
          id: `agy_${rec.step_index}_${i}`,
          name: t.name || "tool",
          params: Object.fromEntries(Object.entries(t.args || {}).map(([k, v]) => [k, (typeof v === "string" && parse(v)) ?? v])),
        }));
        return [...message(rec.content), ...tools];
      }
      if (rec.type === "GENERIC") return [{ kind: "tool_done" }];
      return [];
    },
  };
}

/* ---------- Alex: session file ---------- */

function findAlexLog(pid) {
  const logs = [];
  for (const dir of list(ALEX_SESSIONS)) {
    for (const f of list(path.join(ALEX_SESSIONS, dir))) {
      if (!f.startsWith("alex-tui-") || !f.endsWith(`-${pid}.jsonl`)) continue;
      logs.push({ path: path.join(ALEX_SESSIONS, dir, f), sessionId: path.basename(f, ".jsonl") });
    }
  }
  return latest(logs);
}

function createAlexReader() {
  return {
    reset() {},
    turnOf: () => null,
    // It does not log what a person typed, only the replies.
    read(rec) {
      if (rec.type === "message" && rec.message?.role === "assistant") {
        const parts = Array.isArray(rec.message.content) ? rec.message.content : [];
        const text = parts.filter((p) => p.type === "text").map((p) => p.text).join("");
        const tools = parts.filter((p) => p.type === "toolCall").map((p) => ({ kind: "tool_start", id: p.id, name: p.name || "tool", params: p.arguments || {} }));
        const end = rec.finish_reason === "tool_calls" ? [] : [{ kind: "result", status: "ok", response: text }];
        return [...message(text), ...tools, ...end];
      }
      if (rec.type === "tool_result") {
        return [{ kind: "tool_done", id: rec.tool_call_id, output_preview: String(rec.output_preview || "").slice(0, 140), error: rec.ok === false ? "tool_error" : null }];
      }
      if (rec.type === "llm_retry_incident") {
        return [{ kind: "thinking", label: `Alex's model is not answering (${rec.http_status || rec.kind}), retrying…` }];
      }
      return [];
    },
  };
}

/**
 * Codex with Void's address. Every user of this computer reads the command line, so the mark of the session does not stand there: a shell takes
 * it out of the file that only its user can read, and Codex sends it out of its environment, as a header.
 * Without --no-daemon the session would live in a server shared by every Codex window.
 */
function codexWith({ mcpUrl, mcpPath }) {
  if (!mcpUrl) return ["codex", "--no-daemon"];
  const url = new URL(mcpUrl), marked = Boolean(mcpPath && url.searchParams.has("session"));
  if (marked) url.searchParams.delete("session");
  const at = ["-c", `mcp_servers.void.url=${JSON.stringify(marked ? url.href : mcpUrl)}`];
  return !marked ? ["codex", "--no-daemon", ...at] : ["sh", "-c", `VOID_SESSION=$(sed -n 's/.*[?&]session=\\([A-Za-z0-9-]*\\).*/\\1/p' "$0"); export VOID_SESSION; exec codex "$@"`, mcpPath, "--no-daemon", ...at, "-c", 'mcp_servers.void.env_http_headers={"X-Void-Session"="VOID_SESSION"}'];
}

export const COPILOT_PROGRAMS = {
  claude: {
    resumes: true,
    takesPrompt: true,
    hooks: true, // Void chooses where this log goes, so there is no findLog
    argv: (cfg, { sessionId, prompt }) => [
      "claude", "--dangerously-skip-permissions",
      ...(cfg.mcpPath ? ["--mcp-config", cfg.mcpPath] : []),
      ...(cfg.briefPath ? ["--append-system-prompt-file", cfg.briefPath] : []),
      ...(sessionId ? ["--resume", sessionId] : []),
      "--settings", cfg.settingsPath, // takes one value, so the prompt can follow it
      ...(prompt ? [prompt] : []),
    ],
    createReader: createClaudeReader,
  },
  codex: {
    resumes: true,
    takesPrompt: true,
    argv: (cfg, { sessionId, prompt }) => [
      ...codexWith(cfg),
      // Otherwise it asks a person before every Void tool, even to say hello. Nothing else is pre-approved.
      "-c", 'mcp_servers.void.default_tools_approval_mode="approve"',
      ...(sessionId ? ["resume", sessionId] : []),
      ...(prompt ? [prompt] : []),
    ],
    findLog: findCodexLog,
    createReader: createCodexReader,
  },
  antigravity: {
    resumes: true,
    takesPrompt: true,
    argv: (_, { sessionId, prompt }) => [
      "agy", "--no-server", "--dangerously-skip-permissions",
      ...(sessionId ? ["--conversation", sessionId] : []),
      ...(prompt ? ["-i", prompt] : []),
    ],
    findLog: findAntigravityLog,
    createReader: createAntigravityReader,
  },
  alex: {
    resumes: false,
    takesPrompt: false,
    argv: () => ["alex", "tui"],
    findLog: findAlexLog,
    createReader: createAlexReader,
  },
};
