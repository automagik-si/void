/**
 * The crew: the subagents of the copilot's own session, read from what Claude Code writes anyway. Void starts
 * nothing and asks them for nothing. In <claude config>/projects/<project>/<session>/subagents/ each has
 * agent-<id>.meta.json and a transcript agent-<id>.jsonl, which only grows: only what was added is read.
 */
import { moneyless } from "./guest-view.mjs";
import { isOwner, manages } from "./roles.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GAP_CAP_MS } from "./estimate.mjs";
import { settingOf } from "./settings.mjs";
import { stillRun } from "./still-runs.mjs";
import PRICES from "./prices.json" with { type: "json" };

const RECENT = 8; // ended agents still listed
const DAY = 86_400_000;
const AGAIN = 1000; // never read more often
const TICK = 10_000; // another session, a new folder, an agent going quiet: nothing on disk says these
const SOON = 2000; // while there is no folder to watch yet
const MAX_REPORT = 8000;
const KEEP = 300; // entries of each agent a panel can show
const HEARD = 20; // messages remembered, so that what the person wrote is found again
const WORDS = 8000; // of each thing said or heard
const INPUT = 4000, OUTPUT = 8000; // of a command and of what it gave back, read only on a press
const PEEK = 3, WIDE = 400; // lines of it that its terminal prints, and how much of each
const ACTS = 12, FILES = 12, TESTS = 8; // what a card can draw from
// Claude Code puts its own words around a message that reaches an agent.
const WRAP = /^The coordinator sent a message[^\n]*\n|\n\nAddress this before completing your current task\.\s*$/g;
// What each agent's ship is painted in, and its card a breath of. Measured to be told apart from each other and from the
// copilot's own clay, by day and by night; amber and red are left out, because there they mean something.
export const COLORS = ["#35AEEF", "#E9C62F", "#A03BA6", "#58B23E", "#F27DBB", "#4F58DC", "#86E3C0", "#0F9488", "#B7A0F8", "#8F8A1F"];
/** One that nobody in `taken` has, the same one for the same agent as far as that goes. */
export function colorFor(id, taken) {
  const from = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) % COLORS.length;
  const mine = [...COLORS.slice(from), ...COLORS.slice(0, from)];
  return mine.find((c) => !taken.includes(c)) ?? mine[0];
}
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** In place of the words of a message that is only files, as in one from WhatsApp. */
export const NO_WORDS = "(no words)";
/** Goes with the owner's words to an agent (copilot.mjs), and is not shown back to them. */
export const SHORT = "(Answer in one to three plain sentences, in their language: they read this in a small chat and do not code.)";

// A command that runs tests or checks, where a command starts: reading a test file is not one.
const CHECK = /(?:^|[;&|(\n]|\b(?:bunx|npx|timeout \d+)\b|\b[A-Z_]+=\S*)\s*(?:(?:bun|npm|pnpm|yarn)(?: run)? (?:test|typecheck)\b|(?:bun|node)(?: run| test)? +[^;&|\n]*?(?:\.test\.[cm]?[jt]sx?|checks\/\S+\.mjs)|cargo (?:test|clippy|check)\b|tsc\b|pytest\b|go test\b|(?:(?:ba)?sh )?\S*(?:chk|pii-check)\.sh\b)/;
const clip = (s, n) => {
  const clean = String(s ?? "").replace(/\s+/g, " ").trim();
  return clean.length > n ? `${clean.slice(0, n - 1)}…` : clean;
};
// What it does, in words a person reads: never a folder, an address or something that looks like a secret.
const SECRET = /\b(?:sk|pk|ghp|gho|ghs|glpat|xox[abp])[-_][\w-]{8,}|\bAKIA[0-9A-Z]{12,}|\beyJ[\w.-]{10,}|\b(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{24,}|\b(?:password|passwd|token|secret|api[_-]?key)\b\s*[:=]\s*\S+|\bbearer\s+\S+/gi;
const ADDRESS = /\b[a-z][\w+.-]*:\/\/[^\s)\]>"'`]+|[\w.+-]+@[\w.-]*\w|\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?|\blocalhost(?::\d+)?|\b(?:[\w-]+\.)+(?:com|net|org|io|dev|local|lan|internal)\b(?::\d+)?/gi;
const PATH = /(?<![\w.@-])(?:~|\.{1,2})?\/[\w.@+/-]+|[\w.@+-]+(?:\/[\w.@+-]+){2,}\/?|[\w.@+-]+\/[\w@+-]+\.[a-z]\w{0,4}\b/gi;
const baseOf = (path) => String(path ?? "").split("/").filter(Boolean).pop() || "";
const fileIn = (path) => { const name = baseOf(path); return /[^.]\.[a-z]\w{0,4}$/i.test(name) ? name : "a folder"; };
const plain = (text) => clip(String(text ?? "").slice(0, 1000).replace(SECRET, "…").replace(ADDRESS, "an address").replace(PATH, fileIn), 90);
// What only somebody who codes would read: code, paths, file names, flags, programs.
const TECHNICAL = /[`\\/_={}<>$|]|\w\(|\b[\w-]+\.(?:[cm]?[jt]sx?|json|md|css|html|rs|py|sh|toml|ya?ml|txt|csv|log|xml|sql|lock)\b|(?:^|\s)--?[a-z]|\b[a-z]+[A-Z]\w*|\b(?:git|bun|npm|pnpm|yarn|cargo|grep|sed|curl|tsc|bash)\b/;
// `Now: <sentence>` and `Number: <value> | <label>`, a line each: what an agent says about its own card.
const OWN = /^[^\w\n`]{0,6}(Now|Number)\b[*_]*:(.*)$/i;
const OWN_HOLDS = 3; // later readable messages without `Now:` after which the sentence found in them counts again
const NUMBERS = 3;
// Whole or not at all.
const fits = (s, n) => Boolean(s) && s.length <= n && !TECHNICAL.test(s) && s.search(SECRET) < 0 && s.search(ADDRESS) < 0;

/** Takes those lines out of what was said: { rest, now, numbers }. A number with value null is taken away. */
export function ownWords(text) {
  const rest = [], numbers = [];
  let now = null, fenced = false;
  for (const line of String(text ?? "").split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const own = !fenced && OWN.exec(line);
    if (!own) { rest.push(line); continue; }
    const said = own[2].replace(/^[*_\s]+|[*_\s]+$/g, "");
    if (own[1].toLowerCase() === "now") {
      if (fits(said, 160) && /\p{L}/u.test(said)) now = said;
      continue;
    }
    const [value, label, more] = said.split("|").map((s) => s.trim());
    if (more !== undefined || !fits(label, 28) || !/\p{L}/u.test(label)) continue;
    if (value === "-") numbers.push({ value: null, label });
    else if (fits(value, 16) && /[\p{L}\p{N}]/u.test(value) && `${label}: ${value}`.search(SECRET) < 0) numbers.push({ value, label });
  }
  return { rest: rest.join("\n").trim(), now, numbers };
}

/** The first sentence of what it said that anybody can read, or null. */
export function humanSentence(text) {
  for (const line of String(text ?? "").slice(0, 4000).replace(/```[\s\S]*?(?:```|$)/g, "\n").split("\n")) {
    const clean = line.replace(/^\s*(?:#+|>|[-*]\s|\d+\.\s)\s*/, "").replace(/\*\*/g, "").trim();
    for (const sentence of clean.split(/(?<=[.!?:])\s+/)) {
      const one = sentence.replace(/[:;,]$/, ".");
      if (one.split(/\s+/).length >= 3 && !TECHNICAL.test(one) && one.search(SECRET) < 0 && one.search(ADDRESS) < 0) return clip(one, 140);
    }
  }
  return null;
}
const BUILDS = /\b(?:bun|npm|pnpm|yarn)(?: run)? build\b/;
// What may stand before the program of a command.
const BEFORE = /^(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\$\([^)]*\)|\S*)|time|nohup|env|sudo|exec|timeout(?:\s+-\S+)*\s+[\d.]+[smhd]?)(?:\s+|$)|\(\s*)+/;

function commandWords(command) {
  if (CHECK.test(command)) {
    const one = /([\w-]+)\.test\.[cm]?[jt]sx?\b|checks\/([\w-]+)\.mjs/.exec(command);
    return one ? `Tests ${one[1] || one[2]}` : /pii-check/.test(command) ? "Checks for private data" : /chk\.sh/.test(command) ? "Runs all checks"
      : /\btsc\b|typecheck/.test(command) ? "Checks the types" : "Runs the tests";
  }
  if (BUILDS.test(command)) return "Builds the page";
  if (/\bcargo build\b/.test(command)) return "Builds the program";
  for (const part of command.split(/&&|\|\||[;\n|]/)) {
    const [program = "", ...rest] = part.trim().replace(BEFORE, "").split(/["'<>]/)[0].split(/\s+/); // what is quoted is not repeated
    const name = baseOf(program);
    if (!/^[\w.+-]+$/.test(name) || /^(?:cd|pushd|export|unset|set|source|mkdir|echo|true|\.)$/.test(name)) continue;
    const object = rest.find((w) => /^[\w./-]+$/.test(w) && !w.startsWith("-") && w !== "run");
    const of = object && (object.includes("/") ? fileIn(object) : object);
    return plain(`Runs ${name}${of && of !== "a folder" ? ` ${of}` : ""}`);
  }
  return "Runs a command";
}
/** What a command that outlives its agent's turn is, by the command and never by the name the agent gave it. `sure`: its silence is no quiet. */
const lasting = (command) => (CHECK.test(command) ? { words: "Its tests are still running.", sure: true } : BUILDS.test(command) ? { words: "Its build is still running.", sure: true } : { words: "Something it started still runs." });

/** One tool call: what sort of act it is, and what it is for. */
function act(name, input) {
  const file = baseOf(input.file_path || input.notebook_path);
  if (name === "Bash") {
    const command = String(input.command ?? "");
    return { kind: CHECK.test(command) ? "check" : "run", what: plain(input.description) || commandWords(command) };
  }
  if (name === "Read") return { kind: "read", what: plain(`Reads ${file}`) };
  if (name === "Edit" || name === "MultiEdit" || name === "NotebookEdit") return { kind: "write", what: plain(`Edits ${file}`) };
  if (name === "Write") return { kind: "write", what: plain(`Writes ${file}`) };
  if (name === "Grep" || name === "Glob") return { kind: "read", what: "Searches the code" };
  if (name === "WebFetch" || name === "WebSearch") return { kind: "read", what: "Reads the web" };
  return { kind: "other", what: plain(input.description) || plain(`Uses ${name.replace(/^mcp__.+?__/, "").replaceAll("_", " ")}`) };
}

/** Lines an edit put in and took out, without those it only repeats around the change. */
function changed(name, input) {
  const lines = (text) => (text ? String(text).replace(/\n$/, "").split("\n") : []);
  let added = 0, removed = 0;
  for (const edit of name === "Write" ? [{ new_string: input.content }] : input.edits || [input]) {
    const was = lines(edit.old_string), is = lines(edit.new_string ?? edit.new_source);
    let from = 0, to = 0;
    while (from < was.length && was[from] === is[from]) from++;
    while (to < was.length - from && to < is.length - from && was.at(-1 - to) === is.at(-1 - to)) to++;
    removed += was.length - from - to;
    added += is.length - from - to;
  }
  return { added, removed };
}

// A copy, so that a small part kept in memory does not hold the whole record.
const cut = (s, n) => {
  const all = String(s ?? "");
  return all.length > n ? `${Buffer.from(all.slice(0, n * 0.75))}\n… cut …\n${Buffer.from(all.slice(-n * 0.25))}` : all;
};
const outputOf = (content) => (typeof content === "string" ? content : (content || []).map((c) => c.text ?? `(${c.type})`).join("\n"));
/** How a result begins, as Claude Code prints it, and how many lines more there are. */
function peekOf(output) {
  const lines = output.trimEnd().split("\n");
  return { out: lines.slice(0, PEEK).map((l) => l.slice(0, WIDE)), more: Math.max(0, lines.length - PEEK) };
}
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

/** What one reply used, and what that costs at the API's list price: null when the price is not known. */
export function countOf({ model, usage: u }) {
  const written = u.output_tokens || 0, fresh = u.input_tokens || 0, stored = u.cache_creation_input_tokens || 0, reused = u.cache_read_input_tokens || 0;
  const short = u.cache_creation?.ephemeral_5m_input_tokens || 0, long = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  let price = PRICES.models[String(model).replace(/-\d{8}$/, "")];
  if (Array.isArray(price?.[0])) price = price.find(([upTo]) => upTo === null || fresh + stored + reused <= upTo).slice(1);
  // A faster mode has prices of its own, and a write whose lifetime is not said has two.
  const known = price && (u.speed ?? "standard") === "standard" && short + long === stored;
  const cost = known ? (fresh * price[0] + short * price[1] + long * price[2] + reused * price[3] + written * price[4]) / 1e6 * (u.inference_geo === "us" ? 1.1 : 1) : null;
  return { written, read: fresh + stored, reused, cost };
}

/** Of all its replies: what they read and wrote, and what that would cost. */
function spentBy(replies) {
  if (!replies.size) return { tokens: null, cost_usd: null };
  const tokens = { written: 0, read: 0, reused: 0 };
  let cost = 0;
  for (const one of replies.values()) {
    for (const k in tokens) tokens[k] += one[k];
    cost = cost === null || one.cost === null ? null : cost + one.cost;
  }
  return { tokens, cost_usd: cost === null ? null : Math.round(cost * 1e4) / 1e4 };
}

/**
 * Time at work, one record of a transcript after the other: `a.last_at`, `a.active` and `a.waits`. A silence counts for five
 * minutes at most, and what comes between the end of a turn and the next one is waiting, not work. Answers { from, ms }, the
 * piece this record adds, or null.
 */
export function workTime(a, { type, timestamp: at, message }) {
  if (!at) return null;
  const blocks = Array.isArray(message?.content) ? message.content : [];
  const from = Date.parse(a.last_at), ms = a.last_at && !a.waits ? Math.min(Math.max(0, Date.parse(at) - from), GAP_CAP_MS) : 0;
  a.active += ms;
  if (!(at < a.last_at)) a.last_at = at; // records of one moment can stand in another order: time never goes back
  if (type === "assistant") a.waits = ["end_turn", "stop_sequence"].includes(message?.stop_reason) || blocks.some((b) => b.name === "SubagentHandback");
  else if (!blocks.some((b) => b.type === "tool_result")) a.waits = false; // the answer to a handback begins nothing
  return ms ? { from, ms } : null;
}

const blank = () => ({ offset: 0, partial: Buffer.alloc(0), started_at: null, last_at: null, active: 0, waits: false, folder: null, model: null, doing: "", now: "", now_at: null, own: 0, closing: null, numbers: new Map(), said: 0, tool_calls: 0, steps: [], words: "", report: null, preview_url: null, preview_at: null, heard: [], log: [], count: 0, seq: 0, end: null, reopened: false, checks: { run: 0, failed: 0, last_failed: false }, checking: new Set(), lasts: new Map(), left: null, acts: 0, recent: [], files: new Map(), tests: [], pending: new Map(), replies: new Map() });

/** One line of a transcript. */
function take(a, record, ownPorts) {
  const { type, timestamp: at, message, attachment } = record;
  if (a.started_at && (type === "assistant" || type === "user" || attachment?.type === "queued_command")) workTime(a, record);
  const goOn = () => { a.end = null; a.report = null; a.reopened = true; };
  // `v` moves when an entry is new or changes: a panel asks for what moved.
  const add = (entry) => {
    const e = { n: ++a.count, v: ++a.seq, at, ...entry };
    if (a.log.push(e) > KEEP) a.log.shift();
    return e;
  };
  // A command in the background ended: Claude Code says so with a status. A line of a watch comes in the same way, without one.
  const told = attachment?.type === "queued_command" ? attachment.prompt : type === "user" ? message?.content : null;
  for (const t of typeof told === "string" ? [told] : (told ?? []).map((b) => b.text ?? "")) for (const [note] of t.matchAll(/<task-notification>[\s\S]*?<\/task-notification>/g)) if (note.includes("<status>")) a.lasts.delete(/<task-id>([\w-]+)</.exec(note)?.[1]);
  // Sent by SendMessage: while it works as an attachment, and otherwise as a record of its own.
  const sent = type === "attachment" && attachment?.type === "queued_command" && attachment.origin?.kind === "coordinator" ? attachment.prompt
    : type === "user" && record.origin?.kind === "coordinator" ? message?.content : null;
  if (sent) {
    const text = typeof sent === "string" ? sent : sent.map((b) => b.text || "").join("");
    const words = cut(text.replace(WRAP, ""), WORDS);
    a.heard = [...a.heard, { at, words, n: add({ kind: "heard", text: words }).n }].slice(-HEARD);
    if (a.end) goOn(); // it was given more to do
    return;
  }
  if ((type !== "assistant" && type !== "user") || record.isMeta || !message) return;
  if (!a.started_at && at) { a.started_at = at; workTime(a, record); }
  a.folder ??= record.cwd ?? null;
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content || [];
  const said = (text) => { const url = previewOf(text, ownPorts); if (url) Object.assign(a, { preview_url: url, preview_at: at }); };
  const end = (state) => {
    a.end = { state, at };
    a.doing = "";
    // Its last words say more than what it was doing before them, unless they carry a `Now:` of their own.
    if (a.closing) Object.assign(a, { now: a.closing, now_at: at });
    a.own = 0;
  };
  const did = (kind, what) => {
    const one = { n: ++a.acts, at, kind, what };
    if (a.recent.push(one) > ACTS) a.recent.shift();
    return one;
  };
  const count = ({ value, label }) => {
    const key = label.toLowerCase();
    if (value === null) return a.numbers.delete(key);
    a.numbers.set(key, { value, label, said: ++a.said }); // a label known already keeps its place
    if (a.numbers.size > NUMBERS) a.numbers.delete([...a.numbers].sort((x, y) => x[1].said - y[1].said)[0][0]);
  };
  const say = (said, failed) => {
    const { rest: text, now, numbers } = ownWords(said);
    numbers.forEach(count);
    const found = humanSentence(text);
    a.closing = now ? null : found;
    if (now) Object.assign(a, { now, now_at: at, own: OWN_HOLDS });
    else if (found && (!a.own || !--a.own)) Object.assign(a, { now: found, now_at: at });
    if (!text) return;
    add({ kind: "say", text: cut(text, WORDS), failed });
    const line = String(text).split("\n").map((l) => l.replace(/^[#>*\-\s]+|[*`]/g, "").trim()).find(Boolean);
    if (line) did("say", plain(line));
  };
  // A call that has its answer: whether it failed, what it changed, how the check went.
  const settle = (id, failed, content) => {
    const call = a.pending.get(id);
    if (!call) return;
    a.pending.delete(id);
    const output = outputOf(content);
    Object.assign(call.line, { output: cut(output, OUTPUT), printed: peekOf(output), failed, v: ++a.seq });
    if (failed) call.one.failed = true;
    else if (call.file) {
      const had = a.files.get(call.file) || { added: 0, removed: 0 };
      a.files.delete(call.file); // the newest last
      a.files.set(call.file, { name: plain(baseOf(call.file)), added: had.added + call.lines.added, removed: had.removed + call.lines.removed, at });
      if (a.files.size > FILES) a.files.delete(a.files.keys().next().value);
    }
    if (call.check && a.tests.push({ what: call.one.what, ok: !failed, at }) > TESTS) a.tests.shift();
  };
  if (type === "user") {
    for (const b of blocks) {
      if (b.type === "tool_result") {
        const { lasts, watch } = a.pending.get(b.tool_use_id) ?? {}, { backgroundTaskId, taskId, timeoutMs } = record.toolUseResult ?? {};
        if (lasts && backgroundTaskId) a.lasts.set(backgroundTaskId, lasts);
        else if (watch && taskId) a.lasts.set(taskId, { until: Date.parse(at) + timeoutMs }); // it writes to no file, and Claude Code ends it then
        settle(b.tool_use_id, Boolean(b.is_error), b.content);
        if (a.checking.delete(b.tool_use_id)) {
          a.checks.run++;
          a.checks.last_failed = Boolean(b.is_error);
          if (b.is_error) a.checks.failed++;
        }
        const step = a.steps.find((s) => s.use === b.tool_use_id);
        const id = step && /#(\d+)/.exec(JSON.stringify(b.content ?? ""))?.[1];
        if (id) step.id = id;
      } else if (b.type === "text") {
        if (b.text.startsWith("[Request interrupted")) {
          add({ kind: "note", text: "Stopped", failed: true });
          end("failed");
          continue;
        }
        add({ kind: "heard", text: cut(b.text, WORDS) });
        if (a.end) goOn(); // it was given more to do
      }
    }
    return;
  }
  if (message.model && message.model !== "<synthetic>") {
    a.model = message.model;
    // One reply is written once per block, each time with its count so far.
    if (message.id && message.usage) a.replies.set(message.id, countOf(message));
  }
  for (const b of blocks) {
    if (b.type === "text" && b.text?.trim()) {
      a.words = ownWords(b.text).rest || a.words;
      said(b.text);
      say(b.text, record.isApiErrorMessage);
      if (record.isApiErrorMessage) end("failed");
      else if (message.stop_reason === "end_turn") end("done");
    } else if (b.type === "tool_use") {
      const input = b.input || {};
      if (b.name === "SubagentHandback") { // its last words, handed to whoever sent it
        a.report = ownWords(input.message).rest;
        said(input.message);
        say(input.message);
        end("done");
        continue;
      }
      if (a.end) goOn();
      a.tool_calls++;
      const check = b.name === "Bash" && !input.run_in_background && CHECK.test(String(input.command ?? ""));
      if (b.name === "SendMessage") {
        say(input.message);
        a.doing = "Sends word";
      } else {
        const { kind, what } = act(b.name, input);
        a.doing = what;
        const file = kind === "write" && (input.file_path || input.notebook_path);
        const line = add({ kind: "tool", tool: b.name.replace(/^mcp__.+?__/, ""), text: what.replace(/^(?:Reads|Edits|Writes) /, ""),
          input: cut(b.name === "Bash" ? input.command : JSON.stringify(input, null, 2), INPUT) });
        a.pending.set(b.id, { one: did(kind, what), line, check, file, lines: file && changed(b.name, input), ...(b.name === "Bash" && { lasts: lasting(String(input.command ?? "")) }), watch: b.name === "Monitor" });
      }
      if (check) a.checking.add(b.id);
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

/**
 * What moved in one agent's transcript since `after`, and what the person wrote that has not reached it yet.
 * What a command was and gave back is not here: that is read one line at a time, on a press. `printed`: its terminal was opened,
 * which shows how each begins.
 */
function logOf(a, wrote, after, printed = false) {
  const yours = new Map(); // entry number -> the words as the person typed them, and who that was
  const waiting = [];
  for (const { text, ts, author, author_id, files } of wrote) {
    const by = { ...(author_id && { by: { id: author_id, name: author } }), ...(files && { files: files.map(({ id, name, picture }) => ({ id, name, picture })) }) };
    const words = oneLine(text || NO_WORDS).slice(0, WORDS);
    const heard = (h) => oneLine(h.words.replace(SHORT, ""));
    const found = a.heard.find((h) => !yours.has(h.n) && Date.parse(h.at) >= Date.parse(ts) - 1000 && (heard(h) === words || heard(h).endsWith(`]: ${words}`)));
    if (found) yours.set(found.n, { text, by });
    else if (a.heard.length < HEARD || Date.parse(ts) >= Date.parse(a.heard[0].at)) waiting.push({ at: ts, words: text.slice(0, WORDS), ...by });
  }
  const reset = !(after > 0 && after <= a.seq);
  const entries = a.log.filter((e) => reset || e.v > after).map(({ n, at, kind, tool, text, failed, input, printed: begins }) =>
    ({ n, at, kind, tool, text: yours.get(n)?.text ?? text, ...yours.get(n)?.by, failed, ...(printed && kind === "tool" && { ...(tool === "Bash" && { command: clip(input, WIDE) }), ...begins }), ...(kind === "heard" && { from: yours.has(n) ? "you" : "copilot" }) }));
  return { at: a.seq, reset, entries, waiting };
}

export function createCrew({
  session, // () => the id of the copilot's Claude Code session, or null
  sessions = () => [], // every session the copilot has had: [{ id, ended_at }], ended_at null for the one that runs
  claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
  ownPorts = [], // Void's own: never shown as a preview
  estimates = null, // bridge/estimate.mjs, when there is one
  wrote = () => [], // (agent id) => what the person wrote to it: [{ text, ts }]
  progress = () => null, // ({ id, title }) => { ready, of } of the results its tasks have, or null
  others = () => [], // agents that are none of the copilot's own, for the page: the overseers (overseers.mjs)
  runs = stillRun, // (ids of background commands) => those that run: Map of id -> { listens }, or null when nobody can tell
  onEvent = () => {},
  colorsFile = null, // who has which colour, for after a restart
  setting = (name) => settingOf(null, name),
  now = Date.now,
}) {
  const silent = (last) => now() - Date.parse(last) > setting("quiet_after_minutes") * 60_000;
  const root = path.join(claudeDir, "projects");
  let current = null; // { id, dir, watcher, records: Map(file name -> record) }
  let mine = null; // { id, file, record }: the copilot's own transcript
  let agents = [];
  let told = "[]";
  let kept = {}; // agent id -> its colour, as it was before a restart
  if (colorsFile) try { kept = JSON.parse(fs.readFileSync(colorsFile, "utf8")); } catch {}
  let running = null, pending = null, tick = null, looking = null, readAt = -Infinity, learnedAt = -Infinity;

  async function folder(id) {
    for (const project of await fs.promises.readdir(root).catch(() => [])) {
      const dir = path.join(root, project, id, "subagents");
      if (fs.existsSync(dir)) return dir;
    }
    return null;
  }

  async function agentsIn(dir) {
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
    return all;
  }

  /** The agents worth listing: those still open in the last day, and the last few that ended. Older ones are never opened. */
  async function pick(dir) {
    const all = (await agentsIn(dir)).sort((a, b) => b.at - a.at);
    return [...all.filter((a) => !a.meta.finished && now() - a.at < DAY), ...all.filter((a) => a.meta.finished).filter((a, i) => i < RECENT || current?.records.get(a.id)?.left)];
  }

  const endOf = (a, meta) => a.end || (meta.finished && !a.reopened ? { state: "done", at: a.last_at || a.started_at } : null);
  /**
   * Of agents whose turn is over, what each left running: `a.left` is how that is said, and null when nothing runs or it only listens.
   * What is seen to be over is not asked for again.
   */
  async function leave(those) {
    for (const a of those) a.left = null;
    const ids = those.flatMap((a) => [...a.lasts].flatMap(([id, one]) => (one.until || one.listens ? [] : [id]))), found = ids.length ? await runs(ids) : new Map();
    for (const a of those) for (const [id, one] of a.lasts) {
      if (one.until ? one.until <= now() : found && !one.listens && !found.has(id)) a.lasts.delete(id);
      else if (one.until || (!found && !one.listens)) a.left ??= { words: "" };
      else if (!(one.listens ||= found?.get(id)?.listens) && !a.left?.sure) a.left = one;
    }
  }

  function view(id, meta, a, at) {
    const started_at = a.started_at || new Date(at).toISOString();
    const last_at = a.last_at || started_at;
    const over = endOf(a, meta), left = over?.state === "done" ? a.left : null, end = left ? null : over && { ...over, at: over.at || last_at };
    const state = end?.state || (left && !left.words || !left?.sure && silent(last_at) ? "quiet" : "working");
    const one = {
      id, color: a.color, title: clip(meta.description || meta.name || meta.agentType || "Agent", 120), type: meta.agentType || null, folder: a.folder,
      model: a.model || meta.model || null, state, started_at, ended_at: end?.at || null, last_at, active_ms: a.active,
      doing: end ? "" : left?.words || a.doing, now: left?.words || a.now, now_at: a.now_at, numbers: [...a.numbers.values()].map(({ value, label }) => ({ value, label })), tool_calls: a.tool_calls, steps: a.steps.map(({ title, state }) => ({ title, state })),
      step: a.steps.find((s) => s.state === "active")?.title ?? null, ...spentBy(a.replies),
      preview_url: a.preview_url, preview_at: a.preview_at, checks: { ...a.checks }, recent: a.recent.map((one) => ({ ...one })), files: [...a.files.values()], tests: [...a.tests], news: `${a.seq} ${wrote(id).at(-1)?.ts ?? ""}`, estimate: null, report: end ? String(a.report ?? a.words).slice(0, MAX_REPORT) || null : null,
    };
    if (!end && estimates) {
      try { one.estimate = estimates.guess({ type: one.type, started_at, last_at, active_ms: a.active, ...(!one.steps.length && progress(one)) }) ?? null; } catch {}
    }
    return one;
  }

  async function transcriptOf(id) {
    for (const project of await fs.promises.readdir(root).catch(() => [])) {
      const file = path.join(root, project, `${id}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }
  /** A session of the copilot's, in the fields it shares with an agent. Its turns end all the time: only the session's end is one. */
  function sessionView(id, a, ended_at = null) {
    const state = ended_at ? "done" : silent(a.last_at) ? "quiet" : "working";
    return { id, who: "copilot", title: "Copilot", type: null, state, started_at: a.started_at, ended_at, last_at: a.last_at, active_ms: a.active, numbers: [...a.numbers.values()], ...spentBy(a.replies) };
  }

  let asking = null;
  /** The copilot itself, as it is now. Null while it has said nothing. */
  const copilot = () => (asking ??= readOwn().finally(() => { asking = null; }));
  async function readOwn() {
    const id = session() || null;
    if (mine?.id !== id) mine = { id, file: null, record: blank() };
    const { record } = mine;
    if (!id || !(mine.file ??= await transcriptOf(id))) return null;
    await readAdded(mine.file, record, ownPorts);
    return record.started_at ? sessionView(id, record) : null;
  }

  /**
   * Everybody who is over, as far as Claude Code still has it: all sessions of the copilot and all agents in them, one at a
   * time. `skip(id, written)` leaves out who is known already. Who never said that it ended, ended with its last word.
   */
  async function* past(skip = async () => false) {
    for (const { id, ended_at } of sessions()) {
      const file = await transcriptOf(id), dir = await folder(id);
      if (file && ended_at && !(await skip(id, (await fs.promises.stat(file)).mtimeMs))) {
        const a = blank();
        await readAdded(file, a, ownPorts);
        if (a.started_at) yield sessionView(id, a, ended_at);
      }
      for (const { id: agent, file, meta, at } of dir ? await agentsIn(dir) : []) {
        if (await skip(agent, at)) continue;
        const a = blank();
        try { await readAdded(file, a, ownPorts); } catch { continue; } // it left no transcript
        if (!a.started_at) continue;
        const one = view(agent, meta, a, at);
        if (one.ended_at) yield one;
        else if (ended_at || now() - Date.parse(one.last_at) > DAY) yield { ...one, state: "failed", ended_at: one.last_at };
      }
    }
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
    const picked = here.dir ? await pick(here.dir) : [];
    const colorOf = ({ id }) => here.records.get(id)?.color ?? kept[id], fresh = picked.some((p) => !here.records.has(p.id));
    for (const { id: agent, file, meta, at } of picked) {
      let a = here.records.get(agent);
      if (!a) {
        const worn = [...others().map((o) => o.color), ...picked.filter((p) => p.id !== agent).map(colorOf)]; // by those listed: one that left gives its colour back
        const before = COLORS.includes(kept[agent]) && !worn.includes(kept[agent]) ? kept[agent] : null;
        here.records.set(agent, (a = { ...blank(), color: before ?? colorFor(agent, worn) }));
      }
      try { await readAdded(file, a, ownPorts); } catch (err) { if (err.code !== "ENOENT") console.error(`[crew] ${err.message}`); }
    }
    await leave(picked.flatMap(({ id, meta }) => { const a = here.records.get(id); return endOf(a, meta) ? [a] : []; }));
    const next = picked.map(({ id, meta, at }) => view(id, meta, here.records.get(id), at));
    if (fresh && colorsFile) {
      kept = Object.fromEntries(picked.map((p) => [p.id, colorOf(p)]));
      try { fs.writeFileSync(`${colorsFile}.tmp`, JSON.stringify(kept), { mode: 0o600 }); fs.renameSync(`${colorsFile}.tmp`, colorsFile); } catch (err) { console.error(`[crew] ${err.message}`); }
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
    if (tick) return;
    tick = setInterval(poke, TICK);
    tick.unref?.();
    // The folder of a session appears with its first agent, and that one must be seen at once.
    looking = setInterval(() => { if (current?.id !== (session() || null) || (current?.id && !current.dir)) poke(); }, SOON);
    looking.unref?.();
  }

  return {
    root,
    list,
    watch,
    copilot,
    past,
    /** What the person wrote to this agent and has not reached it yet; null when nothing is known of the agent. */
    waiting(id) { const a = current?.records.get(id); return a ? logOf(a, wrote(id), a.seq).waiting : null; },
    /** GET /api/crew, /api/crew/<id>/log?after=&printed and /api/crew/<id>/log/<entry>, for who manages this Void. Watching starts when somebody first looks. */
    async handleHttp(req, url, { human = null, corsHeaders = {} } = {}) {
      const route = /^\/api\/crew(?:\/([\w-]+)\/log(?:\/(\d+))?)?$/.exec(url.pathname);
      if (!route || req.method !== "GET") return null;
      const [, id, entry] = route;
      const headers = { ...corsHeaders, "Cache-Control": "no-store" };
      if (!manages(human)) return Response.json({ ok: false, error: "owner_only", message: "Only who manages this Void sees the crew." }, { status: 403, headers });
      watch();
      const all = await list();
      if (!id) { const agents = [...all, ...others()]; return Response.json({ ok: true, agents: isOwner(human) ? agents : moneyless(agents) }, { headers }); }
      const a = all.some((one) => one.id === id) ? current?.records.get(id) : null;
      const line = a && entry ? a.log.find((e) => e.n === Number(entry) && e.kind === "tool") : null;
      if (!a || (entry && !line)) return Response.json({ ok: false, error: "not_found", message: "This is not kept any more." }, { status: 404, headers });
      if (line) return Response.json({ ok: true, input: line.input, output: line.output ?? null }, { headers });
      const log = logOf(a, wrote(id), Number(url.searchParams.get("after")), url.searchParams.has("printed"));
      // What an agent was told is the owner's and the copilot's: a brief repeats what the owner said.
      if (!isOwner(human)) Object.assign(log, { entries: log.entries.map((e) => (e.kind === "heard" ? { n: e.n, at: e.at, kind: e.kind, from: "copilot", text: "" } : e)), waiting: [] });
      return Response.json({ ok: true, ...log }, { headers });
    },
    close() {
      clearInterval(tick);
      clearInterval(looking);
      clearTimeout(pending);
      current?.watcher?.close();
      tick = pending = current = null;
    },
  };
}
