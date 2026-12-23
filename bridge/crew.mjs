/**
 * The crew: the subagents of the copilot's own session, read from what Claude Code writes anyway. Void starts
 * nothing and asks them for nothing. In <claude config>/projects/<project>/<session>/subagents/ each has
 * agent-<id>.meta.json and a transcript agent-<id>.jsonl, which only grows: only what was added is read.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatToolLabel } from "./copilot-stream.mjs";
import { GAP_CAP_MS } from "./estimate.mjs";

const RECENT = 8; // ended agents still listed
const DAY = 86_400_000;
const QUIET = 5 * 60_000; // working, but nothing written for this long
const AGAIN = 1000; // never read more often
const TICK = 10_000; // another session, a new folder, an agent going quiet: nothing on disk says these
const MAX_REPORT = 8000;
const TALK = 5; // exchanges a panel shows
const HEARD = 20; // messages remembered, so that what the person wrote is found again
const WORDS = 2000; // of each message, and of each thing said after it
// Claude Code puts its own words around a message that reaches an agent.
const WRAP = /^The coordinator sent a message[^\n]*\n|\n\nAddress this before completing your current task\.\s*$/g;
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// A command that runs tests or checks, where a command starts: reading a test file is not one.
const CHECK = /(?:^|[;&|(\n]|\b(?:bunx|npx|timeout \d+)\b|\b[A-Z_]+=\S*)\s*(?:(?:bun|npm|pnpm|yarn)(?: run)? (?:test|typecheck)\b|(?:bun|node)(?: run| test)? +[^;&|\n]*?(?:\.test\.[cm]?[jt]sx?|checks\/\S+\.mjs)|cargo (?:test|clippy|check)\b|tsc\b|pytest\b|go test\b|(?:(?:ba)?sh )?\S*(?:chk|pii-check)\.sh\b)/;
const clip = (s, n) => {
  const clean = String(s ?? "").replace(/\s+/g, " ").trim();
  return clean.length > n ? `${clean.slice(0, n - 1)}…` : clean;
};
const STATES = { pending: "todo", in_progress: "active", completed: "done" };

/** The address in the last `Preview:` line: http on this computer, with a port of its own. Anything else is ignored. */
export function previewOf(text, ownPorts = []) {
  let found = null;
  for (const [, address] of String(text).matchAll(/^[^\w\n]{0,6}Preview:[*_ \t]*[<`]?(http:\/\/[^\s<>`"*]+?)[>`*.,;)]*[ \t]*$/gim)) {
    try {
      const url = new URL(address);
      if (["127.0.0.1", "localhost"].includes(url.hostname) && url.port && !url.username && !url.password && !ownPorts.includes(Number(url.port))) found = url.href;
    } catch {}
  }
  return found;
}

const blank = () => ({ offset: 0, partial: Buffer.alloc(0), started_at: null, last_at: null, active: 0, model: null, doing: "", tool_calls: 0, steps: [], words: "", report: null, preview_url: null, heard: [], end: null, reopened: false, checks: { run: 0, failed: 0, last_failed: false }, checking: new Set() });

/** One line of a transcript. */
function take(a, record, ownPorts) {
  const { type, timestamp: at, message, attachment } = record;
  const goOn = () => { a.end = null; a.report = null; a.reopened = true; };
  // Sent by SendMessage: while it works as an attachment, and otherwise as a record of its own.
  const sent = type === "attachment" && attachment?.type === "queued_command" && attachment.origin?.kind === "coordinator" ? attachment.prompt
    : type === "user" && record.origin?.kind === "coordinator" ? message?.content : null;
  if (sent) {
    const text = typeof sent === "string" ? sent : sent.map((b) => b.text || "").join("");
    a.heard = [...a.heard, { at, words: text.replace(WRAP, "").slice(0, WORDS), said: [] }].slice(-HEARD);
    a.last_at = at || a.last_at;
    if (a.end) goOn(); // it was given more to do
    return;
  }
  if ((type !== "assistant" && type !== "user") || record.isMeta || !message) return;
  a.started_at ||= at || null;
  if (at && a.last_at) a.active += Math.min(Math.max(0, Date.parse(at) - Date.parse(a.last_at)), GAP_CAP_MS); // as estimate.mjs counts it
  a.last_at = at || a.last_at;
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content || [];
  const said = (text) => { a.preview_url = previewOf(text, ownPorts) || a.preview_url; };
  const end = (state) => { a.end = { state, at }; a.doing = ""; };
  // What it says after a message: the first words, which answer it, and the latest.
  const answer = (text) => {
    const said = a.heard.at(-1)?.said;
    if (!said || !String(text ?? "").trim()) return;
    said.push(String(text).slice(0, WORDS));
    if (said.length > 3) said.splice(1, 1);
  };
  if (type === "user") {
    for (const b of blocks) {
      if (b.type === "tool_result") {
        if (a.checking.delete(b.tool_use_id)) {
          a.checks.run++;
          a.checks.last_failed = Boolean(b.is_error);
          if (b.is_error) a.checks.failed++;
        }
        const step = a.steps.find((s) => s.use === b.tool_use_id);
        const id = step && /#(\d+)/.exec(JSON.stringify(b.content ?? ""))?.[1];
        if (id) step.id = id;
      } else if (b.type === "text") {
        if (b.text.startsWith("[Request interrupted")) end("failed");
        else if (a.end) goOn(); // it was given more to do
      }
    }
    return;
  }
  if (message.model && message.model !== "<synthetic>") a.model = message.model;
  for (const b of blocks) {
    if (b.type === "text" && b.text?.trim()) {
      a.words = b.text;
      said(b.text);
      answer(b.text);
      if (record.isApiErrorMessage) end("failed");
      else if (message.stop_reason === "end_turn") end("done");
    } else if (b.type === "tool_use") {
      const input = b.input || {};
      if (b.name === "SubagentHandback") { // its last words, handed to whoever sent it
        a.report = String(input.message ?? "");
        said(a.report);
        answer(a.report);
        end("done");
        continue;
      }
      if (a.end) goOn();
      if (b.name === "SendMessage") answer(input.message);
      a.tool_calls++;
      a.doing = clip(input.description || formatToolLabel(b.name, input).label, 80);
      if (b.name === "Bash" && !input.run_in_background && CHECK.test(String(input.command ?? ""))) a.checking.add(b.id);
      if (b.name === "TodoWrite" && Array.isArray(input.todos)) a.steps = input.todos.map((t) => ({ title: clip(t.content, 120), state: STATES[t.status] || "todo" }));
      else if (b.name === "TaskCreate") a.steps.push({ use: b.id, id: null, title: clip(input.subject, 120), state: "todo" });
      else if (b.name === "TaskUpdate") {
        const step = a.steps.find((s) => s.id === String(input.taskId));
        if (step && input.status === "deleted") a.steps.splice(a.steps.indexOf(step), 1);
        else if (step) Object.assign(step, { state: STATES[input.status] || step.state, title: input.subject ? clip(input.subject, 120) : step.title });
      }
    }
  }
}

async function readAdded(file, a, ownPorts) {
  const handle = await fs.promises.open(file, "r");
  try {
    if ((await handle.stat()).size < a.offset) Object.assign(a, blank()); // written anew
    const chunk = Buffer.alloc(1024 * 1024);
    for (let n; ({ bytesRead: n } = await handle.read(chunk, 0, chunk.length, a.offset)).bytesRead > 0; ) {
      a.offset += n;
      const data = Buffer.concat([a.partial, chunk.subarray(0, n)]);
      const end = data.lastIndexOf(10);
      a.partial = Buffer.from(data.subarray(end + 1));
      if (end < 0) continue;
      for (const line of data.subarray(0, end).toString("utf8").split("\n")) {
        // Most of the bulk is records of requests: those are not even parsed.
        if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"') && !line.includes('"type":"queued_command"')) continue;
        try { take(a, JSON.parse(line), ownPorts); } catch {} // one odd line must not lose the rest
      }
    }
  } finally { await handle.close(); }
}

/** The last exchanges: what reached it, and what the person wrote that has not reached it yet. */
function talkOf(heard, wrote) {
  const talk = heard.map((h) => ({ at: h.at, words: h.words, said: h.said.join("\n\n"), from: "copilot", delivered: true }));
  const full = heard.length >= HEARD;
  for (const { text, ts } of wrote) {
    const words = oneLine(text).slice(0, WORDS);
    const found = talk.find((t) => t.from === "copilot" && t.delivered && Date.parse(t.at) >= Date.parse(ts) - 1000
      && (oneLine(t.words) === words || oneLine(t.words).endsWith(`]: ${words}`)));
    if (found) Object.assign(found, { from: "you", words: text.slice(0, WORDS) });
    else if (!full || Date.parse(ts) >= Date.parse(heard[0].at)) talk.push({ at: ts, words: text.slice(0, WORDS), said: "", from: "you", delivered: false });
  }
  return talk.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-TALK);
}

export function createCrew({
  session, // () => the id of the copilot's Claude Code session, or null
  claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
  ownPorts = [], // Void's own: never shown as a preview
  estimates = null, // bridge/estimate.mjs, when there is one
  wrote = () => [], // (agent id) => what the person wrote to it: [{ text, ts }]
  onEvent = () => {},
  now = Date.now,
}) {
  const root = path.join(claudeDir, "projects");
  let current = null; // { id, dir, watcher, records: Map(file name -> record) }
  let agents = [];
  let told = "[]";
  let running = null, pending = null, tick = null, readAt = -Infinity, learnedAt = -Infinity;

  async function folder(id) {
    for (const project of await fs.promises.readdir(root).catch(() => [])) {
      const dir = path.join(root, project, id, "subagents");
      if (fs.existsSync(dir)) return dir;
    }
    return null;
  }

  /** The agents worth listing: those still open in the last day, and the last few that ended. Older ones are never opened. */
  async function pick(dir) {
    const all = [];
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      const id = /^agent-([\w-]+)\.meta\.json$/.exec(name)?.[1];
      if (!id) continue;
      const file = path.join(dir, `agent-${id}.jsonl`);
      try {
        const meta = JSON.parse(await fs.promises.readFile(path.join(dir, name), "utf8"));
        const written = await fs.promises.stat(file).catch(() => fs.promises.stat(path.join(dir, name)));
        all.push({ id, file, meta, at: written.mtimeMs });
      } catch {} // half written: the next change brings it
    }
    all.sort((a, b) => b.at - a.at);
    return [...all.filter((a) => !a.meta.finished && now() - a.at < DAY), ...all.filter((a) => a.meta.finished).slice(0, RECENT)];
  }

  function view(id, meta, a, at) {
    const started_at = a.started_at || new Date(at).toISOString();
    const last_at = a.last_at || started_at;
    const end = a.end || (meta.finished && !a.reopened ? { state: "done", at: last_at } : null);
    const state = end?.state || (now() - Date.parse(last_at) > QUIET ? "quiet" : "working");
    const one = {
      id, title: clip(meta.description || meta.name || meta.agentType || "Agent", 120), type: meta.agentType || null,
      model: a.model || meta.model || null, state, started_at, ended_at: end?.at || null, last_at,
      doing: end ? "" : a.doing, tool_calls: a.tool_calls, steps: a.steps.map(({ title, state }) => ({ title, state })),
      preview_url: a.preview_url, checks: { ...a.checks }, talk: talkOf(a.heard, wrote(id)), estimate: null, report: end ? String(a.report ?? a.words).slice(0, MAX_REPORT) || null : null,
    };
    if (!end && estimates) {
      try { one.estimate = estimates.guess({ type: one.type, started_at, last_at, active_ms: a.active }) ?? null; } catch {}
    }
    return one;
  }

  async function read() {
    const id = session() || null;
    if (current?.id !== id) {
      current?.watcher?.close();
      current = { id, dir: null, watcher: null, records: new Map() };
    }
    const here = current;
    if (id && !here.dir) {
      here.dir = await folder(id);
      if (here.dir) try { here.watcher = fs.watch(here.dir, poke); here.watcher.on("error", () => {}); } catch {} // the tick still reads
    }
    const next = [];
    for (const { id: agent, file, meta, at } of here.dir ? await pick(here.dir) : []) {
      let a = here.records.get(agent);
      if (!a) here.records.set(agent, (a = blank()));
      try { await readAdded(file, a, ownPorts); } catch (err) { if (err.code !== "ENOENT") console.error(`[crew] ${err.message}`); }
      next.push(view(agent, meta, a, at));
    }
    const ended = next.filter((a) => a.ended_at).sort((a, b) => b.ended_at.localeCompare(a.ended_at)).slice(0, RECENT);
    agents = [...next.filter((a) => !a.ended_at), ...ended];
    readAt = now();
    // At the first look, and now and then: agents that ended since say how long such work takes.
    if (estimates && now() - learnedAt > 600_000) {
      learnedAt = now();
      Promise.resolve(estimates.refresh?.()).catch(() => {});
    }
    const look = JSON.stringify(agents);
    if (look !== told) { told = look; onEvent({ type: "crew" }); } // words stay here: the event only says to look
    return agents;
  }

  async function list() {
    while (running) await running;
    running = read().finally(() => { running = null; });
    return running;
  }
  function poke() {
    if (pending) return;
    pending = setTimeout(() => { pending = null; list().catch((err) => console.error(`[crew] ${err.message}`)); }, Math.max(0, readAt + AGAIN - now()));
    pending.unref?.();
  }

  /** Reads again when something is written, and now and then. */
  function watch() {
    if (!tick) { tick = setInterval(poke, TICK); tick.unref?.(); }
  }

  return {
    list,
    watch,
    /** GET /api/crew, for the owner only. Watching starts when somebody first looks. */
    async handleHttp(req, url, { human = null, corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/crew" || req.method !== "GET") return null;
      const headers = { ...corsHeaders, "Cache-Control": "no-store" };
      if (human?.role !== "owner") return Response.json({ ok: false, error: "owner_only", message: "Only the owner of this Void sees the crew." }, { status: 403, headers });
      watch();
      return Response.json({ ok: true, agents: await list() }, { headers });
    },
    close() {
      clearInterval(tick);
      clearTimeout(pending);
      current?.watcher?.close();
      tick = pending = current = null;
    },
  };
}
