/**
 * How long a subagent still has to work: of the earlier agents of its kind that were still at work after this long,
 * how much longer did they take? Read from Claude Code's own records; bridge/estimate-backtest.mjs says how good it is.
 * Time means working time: a silence counts for five minutes at most, so limits and a sleeping computer do not.
 * The model, the tool calls and the steps are not used: the backtest shows no gain from the first two, and no record
 * of a subagent has steps to learn from. The cache holds only kinds, models, durations, counts and dates.
 */
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";

export const GAP_CAP_MS = 5 * 60_000;
const SETTLED_MS = 15 * 60_000; // untouched this long, a record that ends like an answer is finished
const ENOUGH = 8; // fewer than this say nothing
const LOW = 0.1, HIGH = 0.85; // rounding outwards adds to this: about 4 answers in 5 are inside the range
const MOST = 0.8; // past what this share took in all, it is "longer than most"
const TOO_WIDE_MS = 90 * 60_000;
const KEEP = 5000;
const CHUNK = 256 * 1024;
const MINUTES = [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440];

/** "plugin:reviewer" and "reviewer" are the same kind of agent. */
export const kindOf = (type) => String(type || "").split(":").pop().toLowerCase();

export const blank = () => ({ first: null, last: null, active: 0, tools: 0, model: "", ended: false, failed: false });

/** Adds one line of a transcript to what is known of its agent. */
export function fold(s, line) {
  let x;
  try { x = JSON.parse(line); } catch { return s; }
  const at = Date.parse(x?.timestamp);
  if (Number.isFinite(at)) {
    if (s.first === null) s.first = s.last = at;
    else if (at > s.last) { s.active += Math.min(at - s.last, GAP_CAP_MS); s.last = at; }
  }
  if (x?.type === "user") s.ended = s.failed = false;
  if (x?.type !== "assistant") return s;
  const { model, content, stop_reason } = x.message || {};
  if (typeof model === "string" && !model.startsWith("<")) s.model = model;
  if (Array.isArray(content)) s.tools += content.filter((c) => c?.type === "tool_use").length;
  s.failed = Boolean(x.isApiErrorMessage);
  s.ended = stop_reason === "end_turn" && !s.failed;
  return s;
}

/** A record still being written waits for its agent's own word; an old one that ends like an answer is finished too. */
export const finished = (e, now) =>
  e.active > 0 && !e.failed && (e.changed < now - SETTLED_MS ? e.finished || e.ended : e.finished && e.ended);

/** The meta files of all subagents, each with its transcript. */
export async function recordsIn(projectsDir) {
  const list = (dir) => fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const project of await list(projectsDir)) {
    for (const session of await list(path.join(projectsDir, project.name))) {
      if (!session.isDirectory()) continue;
      const dir = path.join(projectsDir, project.name, session.name, "subagents");
      for (const { name } of await list(dir)) {
        const id = /^(agent-.+)\.meta\.json$/.exec(name)?.[1];
        if (id) found.push({ meta: path.join(dir, name), log: path.join(dir, `${id}.jsonl`) });
      }
    }
  }
  return found;
}

/** Gives `onLine` every whole line after byte `from`, a piece at a time so Void goes on. Says where it stopped. */
export async function readLines(file, from, onLine) {
  const handle = await fsp.open(file, "r");
  try {
    const buffer = Buffer.alloc(CHUNK);
    let position = from, done = from, rest = [];
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK, position);
      if (!bytesRead) return done;
      const piece = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let end = piece.indexOf(10); end >= 0; end = piece.indexOf(10, start)) {
        const head = piece.subarray(start, end);
        onLine((rest.length ? Buffer.concat([...rest, head]) : head).toString("utf8"));
        rest = [];
        start = end + 1;
        done = position + start;
      }
      if (start < bytesRead) rest.push(Buffer.from(piece.subarray(start)));
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

const roundDown = (ms) => MINUTES.findLast((m) => m * 60_000 <= ms) * 60_000;
const roundUp = (ms) => (MINUTES.find((m) => m * 60_000 >= ms) ?? Math.ceil(ms / 3_600_000) * 60) * 60_000;
const hours = (min) => `${Math.round(min / 6) / 10}`;
const amount = (min) => (min < 60 ? `${min} min` : `${hours(min)} h`);

function span(low, high) {
  const a = low / 60_000, b = high / 60_000;
  if (!a) return `Up to ${amount(b)} more`;
  if (a >= 60) return `${hours(a)} to ${hours(b)} h more`;
  return b <= 60 ? `${a} to ${b} min more` : `${a} min to ${amount(b)} more`;
}

const say = (words, why, low_ms = null, high_ms = null) => ({ low_ms, high_ms, words, why });

/** How far the unfinished tasks that name this agent are: { ready: shown or checked, of }, or null without results. */
export function progressOf(tasks, { id, title }) {
  const all = tasks
    .filter((t) => t.data.state !== "done" && [t.data.agent].flat().some((n) => [id, title].includes(n?.id ?? n)))
    .flatMap((t) => t.data.results ?? []);
  return all.length ? { ready: all.filter((r) => r.state !== "open").length, of: all.length } : null;
}

/** From the agent's own pace, the rest may take half to twice as long. Null when that says too little. */
function paced(elapsed, ready, of) {
  if (ready >= of) return say("All results are ready", "Nothing is left to make.");
  const left = (elapsed / ready) * (of - ready), low = roundDown(left / 2), high = roundUp(left * 2);
  if (elapsed < 60_000 || high - low >= TOO_WIDE_MS) return null;
  const worked = amount(Math.round(elapsed / 60_000));
  return say(span(low, high), `${ready} of ${of} results are ready after ${worked} of work. From that pace; time spent waiting is not counted.`, low, high);
}

/**
 * The guess itself. `history` is [{ kind, active }] of finished agents, `elapsed` the working time so far, `ready` of
 * `of` the results it has ready: with none ready they say nothing.
 * { low_ms, high_ms, words, why }: the time still to go. low_ms and high_ms are null when no number would be true.
 */
export function estimate(history, { type, elapsed, ready = 0, of = 0 }) {
  if (!Number.isFinite(elapsed)) return null;
  const pace = ready > 0 && of > 0 ? paced(elapsed, ready, of) : null;
  if (pace || !history.length) return pace;
  if (history.length < ENOUGH) return say("Too early to say", `Only ${history.length} finished agents on record.`);
  const kind = kindOf(type);
  const same = history.filter((r) => r.kind === kind);
  const own = same.filter((r) => r.active > elapsed).length >= ENOUGH;
  const group = own ? same : history;
  const left = group.filter((r) => r.active > elapsed).map((r) => r.active - elapsed).sort((a, b) => a - b);
  // Judged against its own kind even when too few of them lasted this long to say how long is left.
  const peers = same.length >= ENOUGH ? same : history;
  const long = elapsed > 0 && peers.filter((r) => r.active <= elapsed).length >= MOST * peers.length;
  const worked = `after ${amount(Math.round(elapsed / 60_000))} of work`;
  if (left.length < ENOUGH) return say("Longer than most", `Hardly any earlier agent was still at work ${worked}.`);
  const who = own ? `${kind} agents` : "agents of all kinds";
  const why = `From ${left.length} earlier ${who} still at work ${worked}. Time spent waiting is not counted.`;
  const at = (q) => left[Math.min(left.length - 1, Math.floor(q * left.length))];
  const low = roundDown(at(LOW));
  let high = roundUp(at(HIGH));
  if (high <= low) high = roundUp(low + 1);
  if (high - low >= TOO_WIDE_MS) return say(long ? "Longer than most" : "Too early to say", why);
  return say(long ? `Longer than most: ${span(low, high).replace(/^Up/, "up")}` : span(low, high), why, low, high);
}

const time = (value) => (typeof value === "number" ? value : Date.parse(value));

export function createEstimates({ projectsDir, cacheFile, now = Date.now }) {
  let seen = null; // hash of the record's place -> numbers only
  let history = [];
  let running = null;

  async function load() {
    try {
      const saved = JSON.parse(await fsp.readFile(cacheFile, "utf8"));
      if (saved.version === 1) return new Map(Object.entries(saved.agents));
    } catch {}
    return new Map();
  }

  async function save() {
    if (!cacheFile) return;
    await fsp.mkdir(path.dirname(cacheFile), { recursive: true });
    await fsp.writeFile(`${cacheFile}.tmp`, JSON.stringify({ version: 1, agents: Object.fromEntries(seen) }), { mode: 0o600 });
    await fsp.rename(`${cacheFile}.tmp`, cacheFile);
  }

  /** Reads what is new of one agent. True when something changed. */
  async function update({ meta, log }) {
    const key = crypto.createHash("sha256").update(path.relative(projectsDir, log)).digest("hex").slice(0, 20);
    const [m, l] = await Promise.all([fsp.stat(meta), fsp.stat(log)]);
    let entry = seen.get(key);
    if (entry && entry.size === l.size && entry.changed === l.mtimeMs && entry.metaChanged === m.mtimeMs) return false;
    // A copy: if the reading fails half way, nothing is counted twice next time.
    entry = !entry || l.size < entry.offset ? { offset: 0, ...blank() } : { ...entry };
    const { agentType, finished } = JSON.parse(await fsp.readFile(meta, "utf8"));
    const offset = await readLines(log, entry.offset, (line) => fold(entry, line));
    Object.assign(entry, { offset, size: l.size, changed: l.mtimeMs, metaChanged: m.mtimeMs, kind: kindOf(agentType), finished: finished === true });
    seen.set(key, entry);
    return true;
  }

  async function read() {
    seen ||= await load();
    collect(); // what the cache knows is good to use while the rest is read
    let changed = false;
    for (const record of await recordsIn(projectsDir)) {
      try { changed = (await update(record)) || changed; } catch {} // gone or half written: next time
    }
    // Claude Code deletes old transcripts; what was learnt from them stays.
    if (seen.size > KEEP) seen = new Map([...seen].sort((a, b) => b[1].last - a[1].last).slice(0, KEEP));
    collect();
    if (changed) await save().catch(() => {});
  }

  function collect() {
    history = [...seen.values()].filter((e) => finished(e, now()));
  }

  return {
    refresh: () => (running ||= read().finally(() => { running = null; })),
    /**
     * `active_ms`, when the caller has it (fold() counts it), is the working time so far. Without it the clock is
     * used, which also counts every wait before last_at and so guesses worse.
     */
    guess({ type, started_at, last_at, active_ms, ready, of } = {}) {
      const start = time(started_at), last = time(last_at);
      const quiet = Number.isFinite(last) ? Math.min(Math.max(0, now() - last), GAP_CAP_MS) : 0;
      const worked = Number.isFinite(active_ms) ? active_ms : (Number.isFinite(last) ? last : now()) - start;
      return estimate(history, { type, elapsed: Math.max(0, worked) + quiet, ready, of });
    },
  };
}
