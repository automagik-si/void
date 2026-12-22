/**
 * Void Copilot Stream Engine
 *
 * Emits real-time normalized activity (thinking, tool calls, streaming text deltas,
 * timings, token usage) over Void SSE, with zero terminal scraping.
 *   - Claude (`claude`) runs in its own `hc` terminal: see copilot-terminal.mjs.
 *   - Antigravity (`agy`), Codex (`codex`) and Alex (`alex`) are still children of the
 *     bridge, driven over their NDJSON pipes.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { createCopilotTerminal, createRecordReader } from "./copilot-terminal.mjs";

const MAX_STEPS = 40;
const DELTA_THROTTLE_MS = 90;
const NO_STOP_MS = 700; // an interrupted turn has no Stop event

function truncate(s, max = 44) {
  const clean = String(s || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function baseName(p) {
  const s = String(p || "").trim();
  return s ? path.basename(s) : "";
}

export function formatToolLabel(rawName, params = {}) {
  const name = String(rawName || "tool").trim();
  const p = params && typeof params === "object" ? params : {};

  if (name === "void_talk") return { label: "Speaking in Void", detail: truncate(p.text || p.action || "", 40) };
  if (name === "void_sense") return { label: "Sensing Void", detail: truncate(p.query || p.focus || "", 36) };
  if (name === "void_pilot") {
    if (p.action === "eject") return { label: "Ejecting to ship selection", detail: truncate(p.reason || "", 36) };
    return { label: "Piloting ship", detail: truncate(p.action || p.target || "", 36) };
  }
  if (name === "void_script") return { label: "Scripting space", detail: truncate(p.action || p.name || "", 36) };
  if (name === "void_admin") return { label: "Updating space", detail: truncate(p.action || p.name || "", 36) };

  if (name === "call_mcp_tool") {
    const tName = p.ToolName || p.tool_name || p.name || "MCP";
    return formatToolLabel(tName, p.Arguments || p.arguments || {});
  }
  if (name === "run_command" || name === "Bash" || name === "bash" || name === "command_execution") {
    const cmd = p.CommandLine || p.command || p.cmd || "";
    return { label: cmd ? `Running ${truncate(cmd, 34)}` : "Running command", detail: truncate(cmd, 90) };
  }
  if (name === "read_file" || name === "view_file" || name === "Read") {
    const f = baseName(p.Path || p.AbsolutePath || p.file_path || p.path);
    return { label: f ? `Reading ${truncate(f, 32)}` : "Reading file", detail: truncate(p.Path || p.file_path || "", 90) };
  }
  if (name === "edit_file" || name === "write_file" || name === "write_to_file" || name === "replace_file_content" || name === "multi_replace_file_content" || name === "Edit" || name === "Write") {
    const f = baseName(p.Path || p.TargetFile || p.file_path || p.path);
    return { label: f ? `Editing ${truncate(f, 32)}` : "Editing file", detail: truncate(p.Path || p.TargetFile || p.file_path || "", 90) };
  }
  if (name === "grep_search" || name === "find_by_name" || name === "Grep" || name === "Glob" || name === "search_web") {
    const q = p.Query || p.Pattern || p.pattern || p.query || "";
    return { label: q ? `Searching ${truncate(q, 30)}` : "Searching", detail: truncate(q, 90) };
  }
  if (name === "list_dir" || name === "LS") {
    const d = baseName(p.DirectoryPath || p.path || "");
    return { label: d ? `Listing ${truncate(d, 30)}` : "Listing files", detail: truncate(p.DirectoryPath || p.path || "", 90) };
  }

  const pretty = name.replace(/^mcp__[^_]+__/, "").replaceAll("_", " ");
  return { label: `Calling ${truncate(pretty, 30)}`, detail: truncate(JSON.stringify(p), 80) };
}

/**
 * Pure parser for a single NDJSON event line from any supported copilot.
 * Returns zero or more normalized actions:
 *   - { kind: "init", conversation_id, tools }
 *   - { kind: "thinking", label? }
 *   - { kind: "tool_start", id?, name, params }
 *   - { kind: "tool_done", id?, name, duration_ms?, output_preview?, error? }
 *   - { kind: "text_delta", text }
 *   - { kind: "usage", usage }
 *   - { kind: "result", status, response, duration_ms?, usage?, error? }
 */
export function parseStreamLine(copilotId, rawLine) {
  const line = String(rawLine || "").trim();
  if (!line || line[0] !== "{") return [];
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return [];
  }

  const actions = [];

  // 1. Antigravity (`agy --output-format stream-json`)
  if (obj.event) {
    if (obj.event === "init") {
      actions.push({
        kind: "init",
        conversation_id: obj.conversation_id || obj.init?.conversation_id || null,
        tools: Array.isArray(obj.init?.tools) ? obj.init.tools : [],
      });
      return actions;
    }
    if (obj.event === "step_update" && obj.step_update) {
      const su = obj.step_update;
      const stepKey = `agy_${su.step_index ?? 0}`;
      if (su.step_type === "user_input") {
        actions.push({ kind: "thinking", label: "Thinking…" });
      } else if (su.step_type === "tool") {
        const tName = su.tool_name || su.tool_info?.name || "tool";
        const tParams = su.tool_info?.parameters || {};
        if (su.state === "ACTIVE") {
          actions.push({ kind: "tool_start", id: stepKey, name: tName, params: tParams });
        } else {
          actions.push({
            kind: "tool_done",
            id: stepKey,
            name: tName,
            duration_ms: su.duration_seconds ? Math.round(su.duration_seconds * 1000) : null,
            output_preview: truncate(su.tool_info?.output || "", 140),
            error: su.state === "ERROR" ? (su.error || "tool_error") : null,
          });
        }
      } else if (su.step_type === "agent_response") {
        if (su.thinking_delta) {
          actions.push({ kind: "thinking", label: "Reasoning…" });
        }
        if (su.text_delta) {
          actions.push({ kind: "text_delta", text: su.text_delta });
        }
        if (su.usage) {
          actions.push({ kind: "usage", usage: su.usage });
        }
        if (su.state === "DONE" && !su.text_delta) {
          actions.push({ kind: "thinking", label: "Working…" });
        }
      }
      return actions;
    }
    if (obj.event === "result" && obj.result) {
      const r = obj.result;
      actions.push({
        kind: "result",
        conversation_id: r.conversation_id || obj.conversation_id || null,
        status: String(r.status || "SUCCESS").toUpperCase() === "ERROR" ? "error" : "ok",
        response: typeof r.response === "string" ? r.response : "",
        duration_ms: r.duration_seconds ? Math.round(r.duration_seconds * 1000) : null,
        usage: r.usage || null,
        error: r.error || null,
      });
      return actions;
    }
  }

  // 2. Codex (`codex exec --json`)
  if (obj.type) {
    if (obj.type === "thread.started") {
      actions.push({ kind: "init", conversation_id: obj.thread_id || null, tools: [] });
      return actions;
    }
    if (obj.type === "turn.started") {
      actions.push({ kind: "thinking", label: "Thinking…" });
      return actions;
    }
    if (obj.type === "item.started" && obj.item) {
      const it = obj.item;
      if (it.type === "reasoning") actions.push({ kind: "thinking", label: truncate(it.text || "Reasoning…", 42) });
      else if (it.type === "command_execution") actions.push({ kind: "tool_start", id: it.id, name: "run_command", params: { command: it.command } });
      else if (it.type === "mcp_tool_call") actions.push({ kind: "tool_start", id: it.id, name: it.tool || "mcp", params: it.arguments || {} });
      return actions;
    }
    if (obj.type === "item.completed" && obj.item) {
      const it = obj.item;
      if (it.type === "command_execution" || it.type === "mcp_tool_call") {
        actions.push({ kind: "tool_done", id: it.id, name: it.tool || "run_command", output_preview: truncate(it.aggregated_output || it.result || "", 140) });
      } else if (it.type === "agent_message" && it.text) {
        actions.push({ kind: "text_break" }, { kind: "text_delta", text: it.text });
      }
      return actions;
    }
    if (obj.type === "turn.completed") {
      actions.push({ kind: "result", status: "ok", response: "", usage: obj.usage || null });
      return actions;
    }

    // 3. Alex (`alex run --events-jsonl`)
    if (copilotId === "alex") {
      if (obj.type === "thinking" || obj.type === "reasoning") {
        actions.push({ kind: "thinking", label: truncate(obj.text || obj.summary || "Reasoning…", 42) });
      } else if (obj.type === "tool_start" || obj.type === "tool_call") {
        actions.push({ kind: "tool_start", id: obj.id || obj.call_id, name: obj.tool || obj.name || "tool", params: obj.args || obj.arguments || {} });
      } else if (obj.type === "tool_end" || obj.type === "tool_result") {
        actions.push({ kind: "tool_done", id: obj.id || obj.call_id, name: obj.tool || obj.name || "tool", duration_ms: obj.duration_ms || null, output_preview: truncate(obj.output || obj.result || "", 140) });
      } else if (obj.type === "text_delta" || obj.type === "delta" || obj.type === "token") {
        if (obj.text || obj.delta) actions.push({ kind: "text_delta", text: obj.text || obj.delta });
      } else if (obj.type === "done" || obj.type === "final" || obj.type === "complete") {
        actions.push({ kind: "result", status: obj.error ? "error" : "ok", response: obj.text || obj.response || "", usage: obj.usage || null, error: obj.error || null });
      }
      return actions;
    }
  }

  return actions;
}

export function createCopilotStream({
  onActivity = () => {},
  onInit = () => {},
  onTurnComplete = () => {},
  onTerminal = () => {},
  onHumanPrompt = () => {},
  onLogOffset = () => {},
  terminalFactory = createCopilotTerminal,
} = {}) {
  let active = null; // { copilotId, cwd, mcpPath, briefPath, mcpUrl, conversationId, proc, persistent, terminal, saidViaMcp, deltaTimer }
  let activity = null;

  function makeIdleActivity(copilotId, conversationId = null) {
    return {
      copilot_id: copilotId,
      transport: active?.terminal ? "terminal" : "stream-json",
      conversation_id: conversationId,
      state: "idle",
      phase: "idle",
      label: "",
      detail: "",
      tool_name: null,
      started_at: null,
      updated_at: Date.now(),
      streaming_text: "",
      steps: [],
      usage: null,
      turn_count: 0,
      last_error: null,
    };
  }

  function snapshot() {
    if (!activity) return null;
    return {
      ...activity,
      steps: activity.steps.map((s) => ({ ...s })),
      usage: activity.usage ? { ...activity.usage } : null,
    };
  }

  function emitNow() {
    if (!activity) return;
    if (active?.deltaTimer) {
      clearTimeout(active.deltaTimer);
      active.deltaTimer = null;
    }
    activity.updated_at = Date.now();
    onActivity(snapshot());
  }

  function emitThrottled() {
    if (!activity) return;
    if (!active) { emitNow(); return; }
    if (active.deltaTimer) return;
    active.deltaTimer = setTimeout(() => {
      if (active) active.deltaTimer = null;
      if (activity) {
        activity.updated_at = Date.now();
        onActivity(snapshot());
      }
    }, DELTA_THROTTLE_MS);
  }

  function pushStep(step) {
    if (!activity) return;
    const existing = step.id ? activity.steps.find((s) => s.id === step.id) : null;
    if (existing) {
      Object.assign(existing, step);
    } else {
      activity.steps.push(step);
      if (activity.steps.length > MAX_STEPS) activity.steps.shift();
    }
  }

  function finishOpenThinking() {
    if (!activity) return;
    for (const s of activity.steps) {
      if (s.kind === "thinking" && s.state === "active") {
        s.state = "done";
        s.duration_ms = Date.now() - s.started_at;
      }
    }
  }

  function beginTurn(copilotId) {
    if (!activity || activity.copilot_id !== copilotId) {
      activity = makeIdleActivity(copilotId, active?.conversationId || null);
    }
    if (active) active.saidViaMcp = false;
    activity.state = "working";
    activity.phase = "thinking";
    activity.label = "Thinking…";
    activity.detail = "";
    activity.tool_name = null;
    activity.started_at = Date.now();
    activity.streaming_text = "";
    activity.last_error = null;
    activity.steps = [{
      id: `think_${Date.now().toString(36)}`,
      kind: "thinking",
      name: "Thinking",
      detail: "",
      state: "active",
      started_at: Date.now(),
      duration_ms: null,
    }];
    emitNow();
  }

  function applyActions(actions) {
    if (!activity || !actions.length) return;
    let needsImmediate = false;
    let needsThrottle = false;

    for (const a of actions) {
      if (a.kind === "init") {
        if (a.conversation_id && active) {
          active.conversationId = a.conversation_id;
          activity.conversation_id = a.conversation_id;
        }
        onInit({ copilot_id: activity.copilot_id, conversation_id: a.conversation_id, tools: a.tools });
        needsImmediate = true;
      } else if (a.kind === "thinking") {
        if (activity.state !== "working") {
          activity.state = "working";
          activity.started_at ||= Date.now();
        }
        activity.phase = "thinking";
        activity.label = a.label || "Thinking…";
        activity.tool_name = null;
        const last = activity.steps[activity.steps.length - 1];
        if (!last || last.kind !== "thinking" || last.state !== "active") {
          pushStep({
            id: `think_${Date.now().toString(36)}_${activity.steps.length}`,
            kind: "thinking",
            name: a.label || "Thinking",
            detail: "",
            state: "active",
            started_at: Date.now(),
            duration_ms: null,
          });
        }
        needsImmediate = true;
      } else if (a.kind === "tool_start") {
        finishOpenThinking();
        const fmt = formatToolLabel(a.name, a.params);
        activity.state = "working";
        activity.phase = "tool";
        activity.tool_name = a.name;
        activity.label = fmt.label;
        activity.detail = fmt.detail;
        pushStep({
          id: a.id || `tool_${Date.now().toString(36)}_${activity.steps.length}`,
          kind: "tool",
          name: fmt.label,
          tool_name: a.name,
          detail: fmt.detail,
          state: "active",
          started_at: Date.now(),
          duration_ms: null,
        });
        needsImmediate = true;
      } else if (a.kind === "tool_done") {
        const match = (a.id && activity.steps.find((s) => s.id === a.id))
          || [...activity.steps].reverse().find((s) => s.kind === "tool" && s.state === "active");
        if (match) {
          match.state = a.error ? "error" : "done";
          match.duration_ms = a.duration_ms ?? (Date.now() - match.started_at);
          if (a.output_preview) match.output_preview = a.output_preview;
          if (a.error) match.error = a.error;
        }
        activity.phase = "thinking";
        activity.label = "Thinking…";
        activity.tool_name = null;
        needsImmediate = true;
      } else if (a.kind === "text_break") {
        // A new block of text after a tool call is a new paragraph.
        if (activity.streaming_text) activity.streaming_text = `${activity.streaming_text.trimEnd()}\n\n`;
      } else if (a.kind === "text_delta") {
        finishOpenThinking();
        activity.state = "working";
        // A terminal can report a tool before the sentence that introduced it.
        if (!activity.steps.some((s) => s.kind === "tool" && s.state === "active")) {
          activity.phase = "responding";
          activity.label = "Replying…";
          activity.tool_name = null;
        }
        activity.streaming_text += a.text;
        needsThrottle = true;
      } else if (a.kind === "usage" && a.usage) {
        activity.usage = a.usage;
      } else if (a.kind === "result") {
        finishOpenThinking();
        for (const s of activity.steps) {
          if (s.state === "active") {
            s.state = a.status === "error" ? "error" : "done";
            s.duration_ms = Date.now() - s.started_at;
          }
        }
        if (a.conversation_id && active) {
          active.conversationId = a.conversation_id;
          activity.conversation_id = a.conversation_id;
        }
        if (a.usage) activity.usage = a.usage;
        const said = a.response || activity.streaming_text || "";
        // The final response holds only the last block. Keep what was drawn on the canvas before it.
        const drawn = activity.streaming_text.split("\n").filter((l) => /^\s*\{"op":/.test(l) && !said.includes(l.trim()));
        const finalResponse = [...drawn, said].join("\n").trim();
        const usedMcp = Boolean(active?.saidViaMcp);
        activity.turn_count = (activity.turn_count || 0) + 1;
        activity.state = a.status === "error" ? "error" : "idle";
        activity.phase = a.status === "error" ? "error" : "idle";
        activity.label = a.status === "error" ? truncate(a.error || "Turn failed", 48) : "";
        activity.detail = "";
        activity.tool_name = null;
        activity.last_error = a.status === "error" ? (a.error || "Turn failed") : null;
        activity.streaming_text = "";
        needsImmediate = true;

        // Emit state idle first, then let copilotManager promote response if void_talk wasn't used
        emitNow();
        onTurnComplete({
          copilot_id: activity.copilot_id,
          conversation_id: activity.conversation_id,
          status: a.status,
          response: finalResponse,
          said_via_mcp: usedMcp,
          error: a.error || null,
          usage: activity.usage,
        });
        needsImmediate = false;
        needsThrottle = false;
      }
    }

    if (needsImmediate) emitNow();
    else if (needsThrottle) emitThrottled();
  }

  function attachStdout(proc, copilotId) {
    let buf = "";
    let stderrTail = "";

    proc.stdout.on("data", (chunk) => {
      if (!active || active.proc !== proc) return;
      buf += chunk.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        if (!active || active.proc !== proc) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const actions = parseStreamLine(copilotId, line);
        if (actions.length) applyActions(actions);
      }
    });

    proc.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-600);
    });

    proc.on("exit", (code, signal) => {
      if (!active || active.proc !== proc) return;
      if (buf.trim()) {
        const actions = parseStreamLine(copilotId, buf);
        if (actions.length) applyActions(actions);
      }
      if (active && active.proc === proc) {
        active.proc = null;
        if (activity && activity.state === "working") {
          activity.state = code === 0 ? "idle" : "error";
          activity.phase = code === 0 ? "idle" : "error";
          activity.label = code === 0 ? "" : truncate(stderrTail || `Process exited (${code ?? signal})`, 52);
          activity.last_error = code === 0 ? null : activity.label;
          const fallbackText = activity.streaming_text.trim();
          activity.streaming_text = "";
          emitNow();
          if (fallbackText && !active.saidViaMcp) {
            onTurnComplete({
              copilot_id: copilotId,
              conversation_id: active.conversationId,
              status: code === 0 ? "ok" : "error",
              response: fallbackText,
              said_via_mcp: false,
              error: activity.last_error,
              usage: activity.usage,
            });
          }
        }
      }
    });
  }

  function spawnPersistent(cfg) {
    let cmd;
    let args;
    if (cfg.copilotId === "antigravity") {
      cmd = "agy";
      args = [
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--dangerously-skip-permissions",
      ];
      if (cfg.conversationId) args.push("--conversation", cfg.conversationId);
      args.push("--print=");
    } else {
      return null;
    }

    const proc = spawn(cmd, args, {
      cwd: cfg.cwd || process.cwd(),
      env: { ...process.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    attachStdout(proc, cfg.copilotId);
    return proc;
  }

  function spawnTurnProcess(cfg, text) {
    let cmd;
    let args;
    if (cfg.copilotId === "codex") {
      cmd = "codex";
      args = cfg.conversationId
        ? ["exec", "resume", cfg.conversationId, "--json", text]
        : ["exec", "--json", ...(cfg.mcpUrl ? ["-c", `mcp_servers.void.url="${cfg.mcpUrl}"`] : []), text];
    } else {
      cmd = "alex";
      args = ["run", "--events-jsonl", "--cwd", cfg.cwd || process.cwd(), "-p", text];
    }
    const proc = spawn(cmd, args, {
      cwd: cfg.cwd || process.cwd(),
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachStdout(proc, cfg.copilotId);
    return proc;
  }

  // Claude in its own terminal. Everything below reads the hook log; nothing here owns the process.
  function attachTerminal(session) {
    const reader = createRecordReader();
    let finishedPrompt = null; // hooks run in parallel: lines logged after Stop must not open a new turn
    let currentPrompt = null;
    let prompted = false; // the current turn's prompt was handled
    let lastStatus = null;
    let seen = session.logOffset || 0;
    session.sent = []; // prompts Void typed, so they are not mistaken for a person's

    const working = () => activity?.state === "working";

    function finish(action) {
      finishedPrompt = currentPrompt;
      prompted = false;
      reader.reset();
      applyActions([action]);
      onLogOffset(seen);
      session.terminal.trimLog();
    }

    function begin() {
      beginTurn(session.copilotId);
      activity.conversation_id = session.conversationId || null;
    }

    function onPrompt(text, promptId) {
      const clean = text.replace(/\s+/g, " ").trim();
      const i = session.sent.indexOf(clean);
      if (i !== -1) session.sent.splice(i, 1);
      if (!working()) begin();
      // A restarted bridge reads this turn again from here, without its prompt.
      if (!prompted) onLogOffset(seen);
      prompted = true;
      // `<…>` is a note from hc or Claude Code itself, not a person.
      const typed = i === -1 && !clean.startsWith("[Void · ") && !/^<[a-z]/.test(clean);
      if (typed && clean) onHumanPrompt({ copilot_id: session.copilotId, text: text.trim(), id: `hm_${promptId}_${seen}` });
    }

    function onRecord(rec, end) {
      if (active !== session) return;
      seen = end;
      const promptId = rec.prompt_id || null;
      for (const action of reader.read(rec)) {
        if (action.kind === "init") {
          applyActions([action]);
        } else if (action.kind === "prompt") {
          currentPrompt = promptId;
          onPrompt(action.text, promptId);
        } else if (action.kind === "result") {
          currentPrompt = promptId;
          finish(action);
        } else {
          if (!working()) {
            if (action.kind === "tool_done" || (promptId && promptId === finishedPrompt)) {
              onLogOffset(seen);
              continue;
            }
            begin(); // a turn nobody typed, such as a background task reporting back
          }
          currentPrompt = promptId;
          if (action.kind === "tool_start" && /void_talk$/.test(action.name) && (action.params.action || "say") === "say") {
            session.saidViaMcp = true;
          }
          applyActions([action]);
        }
      }
    }

    function onStatus(status, { snapshot = false } = {}) {
      if (active !== session) return;
      lastStatus = status;
      if (status === "blocked") {
        if (!working()) begin();
        activity.phase = "blocked";
        activity.label = "Waiting for you in the terminal";
        emitNow();
      } else if (status === "working") {
        if (!working() && snapshot) begin();
        else if (activity?.phase === "blocked") {
          activity.phase = "thinking";
          activity.label = "Thinking…";
          emitNow();
        }
      } else if (working()) {
        const turn = activity.started_at;
        setTimeout(() => {
          if (active !== session || !working() || activity.started_at !== turn) return;
          if (lastStatus === "working" || lastStatus === "blocked") return;
          finish({ kind: "result", status: "ok", response: "" });
        }, NO_STOP_MS);
      }
    }

    session.terminal = terminalFactory(session, {
      onRecord,
      onStatus,
      onOpen: ({ hc_id }) => { if (active === session) onTerminal({ copilot_id: session.copilotId, hc_id }); },
      onGone: () => {
        if (active !== session) return;
        session.terminal.readLog();
        if (working()) finish({ kind: "result", status: "error", response: "", error: "The terminal was closed" });
        onTerminal({ copilot_id: session.copilotId, hc_id: null });
      },
    });
  }

  function sendToTerminal(text) {
    const session = active;
    // Slash commands such as /model answer in the terminal and may not start a turn.
    if (activity.state !== "working" && !text.startsWith("/")) beginTurn(session.copilotId);
    session.sent.push(text.replace(/\s+/g, " ").trim());
    if (session.sent.length > 20) session.sent.shift();
    const fresh = !session.conversationId && !session.opened;
    session.opened = true;
    session.terminal.send(text, session.conversationId, fresh).then((r) => {
      if (r.ok || active !== session) return;
      activity.state = "error";
      activity.phase = "error";
      activity.label = truncate(r.error || "The terminal did not take the message", 48);
      activity.last_error = r.error || activity.label;
      emitNow();
    });
    return { ok: true };
  }

  function start(cfg) {
    stop();
    const persistent = cfg.copilotId === "antigravity";
    active = {
      ...cfg,
      persistent,
      proc: null,
      saidViaMcp: false,
      deltaTimer: null,
    };
    if (cfg.copilotId === "claude") attachTerminal(active);
    activity = makeIdleActivity(cfg.copilotId, cfg.conversationId || null);
    if (active.terminal) {
      // A known conversation is attached to, or resumed. A new one starts with its first message.
      if (cfg.conversationId) active.terminal.open({ sessionId: cfg.conversationId });
    } else if (persistent) {
      active.proc = spawnPersistent(active);
    }
    return snapshot();
  }

  function sendTurn(text, cfgFallback = null) {
    if (!active && cfgFallback) start(cfgFallback);
    if (!active) return { ok: false, error: "stream_not_started" };
    if (active.terminal) return sendToTerminal(text);

    beginTurn(active.copilotId);

    if (active.persistent) {
      if (!active.proc || active.proc.killed || active.proc.exitCode !== null) {
        active.proc = spawnPersistent(active);
      }
      const wire = JSON.stringify({ event: "user", message: { content: text } });
      try {
        active.proc.stdin.write(wire + "\n");
        return { ok: true };
      } catch (err) {
        activity.state = "error";
        activity.phase = "error";
        activity.label = truncate(err?.message || "stdin_write_failed", 48);
        emitNow();
        return { ok: false, error: activity.label };
      }
    } else {
      if (active.proc && !active.proc.killed && active.proc.exitCode === null) {
        try { active.proc.kill("SIGTERM"); } catch {}
      }
      active.proc = spawnTurnProcess(active, text);
      return { ok: true };
    }
  }

  function markMcpSay() {
    if (active) active.saidViaMcp = true;
  }

  function noteMcpTool(toolName, args = {}) {
    if (!activity || activity.state !== "working") return;
    const fmt = formatToolLabel(toolName, args);
    activity.phase = "tool";
    activity.tool_name = toolName;
    activity.label = fmt.label;
    activity.detail = fmt.detail;
    const already = activity.steps.find((s) => s.tool_name === toolName && s.state === "active");
    if (!already) {
      pushStep({
        id: `mcp_${Date.now().toString(36)}`,
        kind: "tool",
        name: fmt.label,
        tool_name: toolName,
        detail: fmt.detail,
        state: "done",
        started_at: Date.now(),
        duration_ms: 0,
      });
    }
    emitNow();
  }

  function cancel() {
    if (!active) return { ok: true, activity: null };
    if (active.terminal) {
      // The turn ends when the terminal reports that it stopped.
      if (activity?.state === "working") {
        activity.label = "Stopping…";
        emitNow();
        active.terminal.interrupt();
      }
      return { ok: true, activity: snapshot() };
    }
    if (active.proc && !active.proc.killed) {
      try { active.proc.kill("SIGTERM"); } catch {}
      active.proc = null;
    }
    if (activity) {
      activity.state = "idle";
      activity.phase = "idle";
      activity.label = "";
      activity.detail = "";
      activity.streaming_text = "";
      emitNow();
    }
    return { ok: true, activity: snapshot() };
  }

  function detach(deferMs = 1200) {
    if (active?.deltaTimer) clearTimeout(active.deltaTimer);
    const outgoingProc = active?.proc || null;
    const outgoingTerminal = active?.terminal || null;
    active = null;
    activity = null;
    if (outgoingTerminal) {
      outgoingTerminal.close();
      if (deferMs > 0) setTimeout(() => outgoingTerminal.close({ kill: true }), deferMs);
      else outgoingTerminal.close({ kill: true });
    }
    if (outgoingProc && !outgoingProc.killed && outgoingProc.exitCode === null) {
      const killNow = () => {
        try {
          if (!outgoingProc.killed && outgoingProc.exitCode === null) outgoingProc.kill("SIGTERM");
        } catch {}
      };
      if (deferMs > 0) {
        const t = setTimeout(killNow, deferMs);
        if (typeof t.unref === "function") t.unref();
      } else {
        killNow();
      }
    }
  }

  function stop() {
    detach(0);
  }

  return {
    start,
    sendTurn,
    markMcpSay,
    noteMcpTool,
    cancel,
    detach,
    stop,
    getActivity: snapshot,
    getConversationId: () => active?.conversationId || activity?.conversation_id || null,
    isRunning: () => Boolean(active?.terminal) || Boolean(active?.proc && !active.proc.killed && active.proc.exitCode === null),
  };
}
