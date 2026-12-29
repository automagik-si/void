/**
 * Void Copilot Stream Engine
 *
 * Emits real-time normalized activity (thinking, tool calls, streaming text, timings) over
 * Void SSE. Every copilot runs in its own `hc` terminal (copilot-terminal.mjs); nothing here
 * owns a process or scrapes a screen.
 */

import path from "node:path";
import { COPILOT_PROGRAMS } from "./copilot-programs.mjs";
import { createCopilotTerminal } from "./copilot-terminal.mjs";

const MAX_STEPS = 40;
const DELTA_THROTTLE_MS = 90;
const NO_STOP_MS = 700; // an interrupted turn, and any turn of Antigravity, ends without a record
const RETRY_MS = 30_000; // between two tries with words that wait, should the news that the question is over not come
const ASKS = "Waiting for an answer";
const PICKUP_MS = 20_000; // how long a sent message may wait before the program starts on it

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
    if (p.action === "renew") return { label: "Handing over to a fresh session", detail: "" };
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

export function createCopilotStream({
  onActivity = () => {},
  onInit = () => {},
  onTurnComplete = () => {},
  onTerminal = () => {},
  onHumanPrompt = () => {},
  onLogOffset = () => {},
  onHook = () => {}, // every record of Claude Code's hooks with its terminal, subagents' too; null: the program is gone
  onHeld = () => {}, // the words that wait now, oldest first: [{ turn, ids, mine, keep }]; a second `true`: what left the list did not arrive
  retryMs = RETRY_MS,
  terminalFactory = createCopilotTerminal,
} = {}) {
  let active = null; // the launch config plus { conversationId, terminal, saidViaMcp, deltaTimer }
  let activity = null;

  function makeIdleActivity(copilotId, conversationId = null) {
    return {
      copilot_id: copilotId,
      transport: "terminal",
      conversation_id: conversationId,
      state: "idle",
      phase: "idle",
      label: "",
      detail: "",
      tool_name: null,
      started_at: null,
      updated_at: Date.now(),
      streaming_text: "",
      breaks: [], // where each block of text after the first begins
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
      breaks: [...activity.breaks],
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
    activity.breaks = [];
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
        if (activity.streaming_text.trim()) {
          activity.streaming_text = `${activity.streaming_text.trimEnd()}\n\n`;
          activity.breaks.push(activity.streaming_text.length);
        }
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
        // Every block of the turn is kept. The program's own word for the last one counts, also when none of it was streamed.
        const { breaks } = activity, last = breaks.at(-1) ?? 0, before = activity.streaming_text.slice(0, last), said = (a.response || activity.streaming_text.slice(last)).trim();
        const finalResponse = `${before}${said}`.trim(), finalBreaks = said ? breaks : breaks.slice(0, -1);
        const usedMcp = Boolean(active?.saidViaMcp);
        activity.turn_count = (activity.turn_count || 0) + 1;
        activity.state = a.status === "error" ? "error" : "idle";
        activity.phase = a.status === "error" ? "error" : "idle";
        activity.label = a.status === "error" ? truncate(a.error || "Turn failed", 48) : "";
        activity.detail = "";
        activity.tool_name = null;
        activity.last_error = a.status === "error" ? (a.error || "Turn failed") : null;
        activity.streaming_text = "";
        activity.breaks = [];
        needsImmediate = true;

        // Emit state idle first, then let copilotManager promote response if void_talk wasn't used
        emitNow();
        onTurnComplete({
          copilot_id: activity.copilot_id,
          conversation_id: activity.conversation_id,
          status: a.status,
          response: finalResponse,
          breaks: finalBreaks,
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

  function attachTerminal(session) {
    const program = COPILOT_PROGRAMS[session.copilotId];
    const reader = program.createReader();
    let block = ""; // the last block of text: what the chat keeps when the turn ends
    let finishedPrompt = null; // hooks run in parallel: lines logged after Stop must not open a new turn
    let currentPrompt = null;
    let prompted = false; // the current turn's prompt was handled
    let lastStatus = null;
    let pickup = null; // set while a sent message waits for the program to start on it
    session.held = (session.held ?? []).map((h) => ({ ...h, done() {} })); // words that wait until the program's question is answered
    session.isAsked = () => lastStatus === "blocked";
    session.sent = []; // prompts Void typed, so they are not mistaken for a person's

    const working = () => activity?.state === "working";
    const pickedUp = () => { clearTimeout(pickup); pickup = null; };

    session.awaitPickup = () => {
      pickedUp();
      pickup = setTimeout(() => { pickup = null; if (active === session && working()) endIfIdle(); }, PICKUP_MS);
    };

    function finish(action) {
      finishedPrompt = currentPrompt;
      prompted = false;
      reader.reset();
      const response = action.response || block.trim();
      block = "";
      applyActions([{ ...action, response }]);
      savePosition();
      session.terminal.trimLog();
    }

    const savePosition = () => onLogOffset(session.terminal.position());

    function begin() {
      beginTurn(session.copilotId);
      activity.conversation_id = session.conversationId || null;
    }

    // The program stopped working. Unless a record ends the turn in a moment, this does.
    function endIfIdle() {
      const turn = activity.started_at;
      setTimeout(() => {
        if (active !== session || !working() || activity.started_at !== turn || pickup) return;
        if (lastStatus === "working" || lastStatus === "blocked") return;
        finish(lastStatus === "error"
          ? { kind: "result", status: "error", error: "Stopped with an error: see the terminal" }
          : { kind: "result", status: "ok" });
      }, NO_STOP_MS);
    }

    function onPrompt(text, promptId) {
      const clean = text.replace(/\s+/g, " ").trim();
      const i = session.sent.indexOf(clean);
      if (i !== -1) session.sent.splice(i, 1);
      if (!working()) begin();
      // A restarted bridge reads this turn again from here, without its prompt.
      if (!prompted) savePosition();
      prompted = true;
      // `<…>` is a note from hc or Claude Code itself, not a person; what came by WhatsApp was not typed here either.
      const typed = i === -1 && !/^\[(Void|WhatsApp) · /.test(clean) && !/^<[a-z]/.test(clean);
      if (typed && clean) onHumanPrompt({ copilot_id: session.copilotId, text: text.trim(), id: `hm_${promptId || session.conversationId}_${session.terminal.position().offset}` });
    }

    function onRecord(rec) {
      if (active !== session) return;
      if (rec.hook_event_name) onHook(rec, session.terminal);
      const promptId = reader.turnOf(rec);
      for (const action of reader.read(rec)) {
        if (action.kind !== "init") pickedUp();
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
              savePosition();
              continue;
            }
            begin(); // a turn nobody typed, such as a background task reporting back
            if (lastStatus && lastStatus !== "working") endIfIdle();
          }
          currentPrompt = promptId;
          if (action.kind === "tool_start" && /void_talk$/.test(action.name) && (action.params.action || "say") === "say") {
            session.saidViaMcp = true;
          }
          if (action.kind === "text_break") block = "";
          else if (action.kind === "text_delta") block += action.text;
          applyActions([action]);
        }
      }
    }

    function onStatus(status, { snapshot = false } = {}) {
      if (active !== session) return;
      lastStatus = status;
      if (status !== "blocked") void release(session);
      if (status === "blocked") {
        if (!working()) begin();
        activity.phase = "blocked";
        activity.label = ASKS;
        emitNow();
      } else if (status === "working") {
        pickedUp();
        if (!working() && snapshot) begin();
        else if (activity?.phase === "blocked") {
          activity.phase = "thinking";
          activity.label = "Thinking…";
          emitNow();
        }
      } else if (working()) endIfIdle();
    }

    session.terminal = terminalFactory(session, {
      onRecord,
      onStatus,
      onSession: (id) => { if (active === session) applyActions([{ kind: "init", conversation_id: id, tools: [] }]); },
      onOpen: ({ hc_id }) => { if (active === session) onTerminal({ copilot_id: session.copilotId, hc_id }); },
      onGone: () => {
        if (active !== session) return;
        lastStatus = null;
        onHook(null);
        pickedUp();
        if (working()) finish({ kind: "result", status: "error", response: "", error: "The terminal was closed" });
        onTerminal({ copilot_id: session.copilotId, hc_id: null });
      },
    });
  }

  // ---- Words that come while the program asks something ----
  // hc types nothing over a question, because it could be the answer. They wait here in order, and go in when it is over.
  const news = (session, over = false) => onHeld(session.held.map(({ turn, ids, mine, keep }) => ({ turn, ids, mine, keep })), over);
  function hold(session, item) {
    session.held.push(item);
    again(session);
    if (activity.state !== "working") beginTurn(session.copilotId); // its question is open, so its turn is
    activity.phase = "blocked";
    activity.label = ASKS;
    emitNow();
    news(session);
  }
  function again(session) {
    session.retry ??= setInterval(() => void release(session), retryMs);
    session.retry.unref?.();
  }
  async function release(session) {
    if (session.releasing || !session.held.length) return;
    session.releasing = true;
    try {
      // Tried by the clock, too: hc refuses by itself while the question stands.
      while (active === session && session.held.length) {
        const item = session.held[0], out = await type(session, item.turn);
        if (active !== session || isDialog(out)) return;
        session.held.shift();
        news(session, !out.ok);
        if (!out.ok) broke(out);
        item.done(out);
        if (session.isAsked()) return;
      }
    } finally {
      session.releasing = false;
      if (!session.held.length) { clearInterval(session.retry); session.retry = null; }
    }
  }
  const isDialog = (out) => !out.ok && /dialog/.test(out.error || "");
  function broke(out) {
    activity.state = "error";
    activity.phase = "error";
    activity.label = truncate(out.error || "The terminal did not take the message", 48);
    activity.last_error = out.error || activity.label;
    emitNow();
  }
  /** Into the terminal, once. What it did not take was not said by Void either. */
  async function type(session, text) {
    const clean = text.replace(/\s+/g, " ").trim(), fresh = !session.conversationId && !session.opened;
    session.sent.push(clean);
    if (session.sent.length > 20) session.sent.shift();
    session.opened = true;
    const out = await session.terminal.send(text, session.conversationId, fresh);
    if (isDialog(out)) { const i = session.sent.lastIndexOf(clean); if (i >= 0) session.sent.splice(i, 1); }
    return out;
  }

  /** For words that have to wait: `ids` are the messages they stand in, `mine` says that they are the owner's own, `keep` that Void has to remember them. */
  function sendToTerminal(text, { mine = false, keep = true, ids = [] } = {}) {
    const session = active;
    const item = { turn: text, ids, mine, keep }, later = new Promise((r) => { item.done = r; });
    if (session.isAsked() || session.held.length) { hold(session, item); return { ok: true, sent: later }; }
    // Slash commands such as /model answer in the terminal and may not start a turn.
    const waits = activity.state !== "working" && !text.startsWith("/");
    if (waits) beginTurn(session.copilotId);
    if (waits) session.awaitPickup();
    const sent = type(session, text).then((out) => {
      if (out.ok || active !== session) return out;
      if (isDialog(out)) { hold(session, item); return later; } // the question came a moment before the words
      broke(out);
      return out;
    });
    return { ok: true, sent };
  }

  function start(cfg) {
    // It follows this very terminal and conversation already: to begin again would close it, with all that runs beneath it.
    if (active && cfg.conversationId && active.termName === cfg.termName && active.conversationId === cfg.conversationId) {
      const more = (cfg.held ?? []).filter((h) => !active.held.some((x) => x.turn === h.turn));
      if (more.length) { active.held.unshift(...more.map((h) => ({ ...h, done() {} }))); again(active); }
      return snapshot();
    }
    stop();
    active = { ...cfg, saidViaMcp: false, deltaTimer: null };
    attachTerminal(active);
    activity = makeIdleActivity(cfg.copilotId, cfg.conversationId || null);
    // A known conversation is attached to, or resumed. A new one starts with its first message,
    // and so does one whose program was closed and cannot resume.
    if (active.held.length) again(active);
    if (cfg.conversationId) {
      active.terminal.open({ sessionId: cfg.conversationId, attachOnly: !COPILOT_PROGRAMS[cfg.copilotId].resumes });
    }
    return snapshot();
  }

  function sendTurn(text, cfgFallback = null, more = {}) {
    if (!active && cfgFallback) start(cfgFallback);
    if (!active) return { ok: false, error: "stream_not_started" };
    return sendToTerminal(text, more);
  }

  /** Puts a file beside the terminal, for the words that come next. */
  async function put(file, cfgFallback = null) {
    if (!active && cfgFallback) start(cfgFallback);
    if (!active) return { ok: false, kind: "no_copilot" };
    const session = active, fresh = !session.conversationId && !session.opened;
    session.opened = true;
    return session.terminal.put(file, session.conversationId, fresh);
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
    // The turn ends when the terminal reports that it stopped.
    if (activity?.state === "working") {
      activity.label = "Stopping…";
      emitNow();
      active.terminal.interrupt();
    }
    return { ok: true, activity: snapshot() };
  }

  function detach(deferMs = 1200) {
    if (active?.deltaTimer) clearTimeout(active.deltaTimer);
    const session = active, terminal = session?.terminal;
    if (session) {
      clearInterval(session.retry);
      const gone = session.held.splice(0);
      if (gone.length) news(session, true);
      for (const item of gone) item.done({ ok: false, error: "closed" });
    }
    active = null;
    activity = null;
    if (!terminal) return;
    onHook(null);
    terminal.close();
    if (deferMs === null) return;
    if (deferMs > 0) setTimeout(() => terminal.close({ kill: true }), deferMs);
    else terminal.close({ kill: true });
  }

  function stop() {
    detach(0);
  }

  return {
    start,
    sendTurn,
    put,
    markMcpSay,
    noteMcpTool,
    cancel,
    detach,
    stop,
    leave: () => detach(null), // it goes on by itself, and nobody follows it any more
    getActivity: snapshot,
    getConversationId: () => active?.conversationId || activity?.conversation_id || null,
    isRunning: () => Boolean(active),
  };
}
