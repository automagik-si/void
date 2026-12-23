/**
 * What Claude did in every project on this computer, from Claude Code's own records: when, how long and at what list price.
 * Only figures and folders are taken from a record, never a word. A record is read once and then only what is new in it, one
 * at a time and with pauses, so that it costs the computer next to nothing. `file` keeps where the reading stands.
 *
 * A folder belongs to the repository it is in, also a worktree somewhere else, and that to the project of the same name, or
 * to the one that names it in the setting `projects`. What no source places is "Other".
 */
import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { countOf, workTime } from "../../bridge/crew.mjs";
import { readLines } from "../../bridge/estimate.mjs";

const run = promisify(execFile), pause = (ms) => new Promise((done) => setTimeout(done, ms));
const DAY = 86_400_000, HOUR = 3_600_000, MINUTE = 60_000;
const REACH = 9, KEEP = 31; // days: how far back it looks the first time (a day and the week before it), and how long a record that rests is known
const HOURS = 24 * 9; // of each hour is known what the choices are judged by (choose.mjs), for as long
const READ = 2; // a record that was read by an older Void is read again, as far as it is there
export const LARGE = 200_000, TINY = 50; // tokens: a prompt that is long, and an answer that says next to nothing
const REPEATS = 50; // a reply is written once per block, each time with its count so far
export const SLOTS = 48; // half hours of a day
export const OTHER = "Other", COPILOT = "Orchestration", CLAUDE = "Claude Code", TALK = "talk";

const midnight = (t, days = 0) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days); return d.getTime(); };
export const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const slug = (name) => String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
const there = (file) => fsp.stat(file).catch(() => null);

/** The name of the repository a folder is in, or null. What is gone and says nothing of its own is not guessed. */
async function repositoryOf(folder) {
  for (let at = folder.split("/.claude/worktrees/")[0]; at !== path.dirname(at); at = path.dirname(at)) {
    const git = path.join(at, ".git"), is = await there(git);
    if (is?.isDirectory()) return path.basename(at);
    if (is) return /^gitdir: .*\/([^/]+)\/\.git\/worktrees\//m.exec(await fsp.readFile(git, "utf8"))?.[1] ?? path.basename(at);
  }
  return null;
}

/** What sort of agent wrote a record, as Claude Code calls it, or nothing for a session somebody talks with. */
async function kindOf(file) {
  if (!/\/subagents\/(?:.*\/)?agent-[^/]+$/.test(file)) return "";
  try { return String(JSON.parse(await fsp.readFile(file.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType || "agent"); } catch { return "agent"; }
}

/**
 * One line of a record, laid over what is known of it: `r.days` { day: { ms, cost, slots, minutes, models } }, where a model has
 * [cost, tokens written, ms at work, 1 when a price is not known], and `r.hours` { hour: [cost, of it on long prompts, replies, of them tiny, unknown] }.
 */
export function fold(r, line) {
  // Most of the bulk is records of requests: those are not even parsed.
  if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return;
  let record;
  try { record = JSON.parse(line); } catch { return; }
  const { type, timestamp: at, message, cwd } = record;
  if ((type !== "assistant" && type !== "user") || !at) return;
  const on = (t) => (r.days[dayOf(t)] ??= { ms: 0, cost: 0, slots: Array(SLOTS).fill(0), minutes: [], models: {} });
  const model = (day, name) => ((day.models ??= {})[name] ??= [0, 0, 0, 0]);
  if (cwd) r.folders[cwd] = (r.folders[cwd] ?? 0) + 1;
  const piece = workTime(r, record);
  for (let from = piece?.from, left = piece?.ms; left > 0; ) { // cut where a minute ends, and so also a half hour and a day
    const ms = Math.min(left, MINUTE - (from % MINUTE)), day = on(from), minute = Math.min(1439, Math.floor((from - midnight(from)) / MINUTE));
    day.ms += ms;
    if (r.model) model(day, r.model)[2] += ms;
    day.slots[Math.floor(minute / 30)] += ms;
    if (day.minutes.at(-1)?.[1] >= minute - 1) day.minutes.at(-1)[1] = Math.max(minute, day.minutes.at(-1)[1]); else day.minutes.push([minute, minute]);
    from += ms;
    left -= ms;
  }
  if (type !== "assistant" || !message?.id || !message.usage || !message.model?.startsWith("claude-")) return;
  const { cost, written, read, reused } = countOf(message), said = r.said.find(([id]) => id === message.id), t = Date.parse(at);
  if (!said) r.first ??= t;
  r.model = message.model;
  const before = said ?? [message.id, 0, dayOf(t), 0, Math.floor(t / HOUR)], day = said ? r.days[said[2]] : on(t);
  const its = model(day, message.model), hour = (r.hours[before[4]] ??= [0, 0, 0, 0, 0]), more = cost === null ? 0 : cost - before[1];
  if (cost === null) day.unknown = its[3] = hour[4] = true;
  day.cost += more;
  its[0] += more;
  its[1] += written - before[3];
  hour[0] += more;
  if (read + reused >= LARGE) hour[1] += more;
  if (!said) hour[2]++;
  hour[3] += (written < TINY) - (said ? before[3] < TINY : 0);
  Object.assign(before, { 1: cost ?? before[1], 3: written });
  if (!said && r.said.push(before) > REPEATS) r.said.shift();
}
const blank = () => ({ v: READ, offset: 0, last_at: null, active: 0, waits: false, days: {}, hours: {}, folders: {}, said: [], first: null, model: null });

/** Adds figures up under a name of several words. `unknown` stays once it is there: the cost is then at least so much. */
function add(sums, name, { unknown, ...figures }) {
  const key = name.join("\n"), its = sums.get(key) ?? sums.set(key, {}).get(key);
  for (const [k, v] of Object.entries(figures)) its[k] = (its[k] ?? 0) + v;
  if (unknown) its.unknown = true;
}
const listed = (sums, names) => [...sums].map(([key, n]) => ({ ...Object.fromEntries(key.split("\n").map((v, i) => [names[i], v])), ...n, cost_usd: Math.round((n.cost_usd ?? 0) * 100) / 100, ...(n.active_ms !== undefined && { active_ms: Math.round(n.active_ms) }) })).filter((o) => o.cost_usd || o.written || o.active_ms)
  .sort((a, b) => b.cost_usd - a.cost_usd || (b.written ?? 0) - (a.written ?? 0));

/** Minutes in which somebody was at work, whoever it was. */
function together(all) {
  let sum = 0, end = -1;
  for (const [a, b] of all.sort((x, y) => x[0] - y[0])) { sum += Math.max(0, b - Math.max(a, end + 1) + 1); end = Math.max(end, b); }
  return sum;
}

export function createWork({ file, ledgers = null, now = Date.now, rest = 15 }) {
  let state = null; // { from, files: { path: record }, repositories: { folder: name | null }, names: [project], tones: [project, in the order of their colours] }

  let loading = null;
  const load = () => (loading ??= (async () => {
    try { state = JSON.parse(await fsp.readFile(file, "utf8")); } catch { state = { v: READ, from: midnight(now(), 1 - REACH), files: {}, repositories: {}, names: [], tones: [] }; }
    if (state.v !== READ) Object.assign(state, { v: READ, from: Math.min(state.from, midnight(now(), 1 - REACH)) });
  })());
  async function save() {
    await fsp.writeFile(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
    await fsp.rename(`${file}.tmp`, file);
  }

  /** Every record that was written since the last look. */
  async function* fresh(root) {
    for (const project of await fsp.readdir(root).catch(() => [])) {
      const names = (await fsp.readdir(path.join(root, project), { recursive: true }).catch(() => [])).filter((n) => n.endsWith(".jsonl"));
      for (const name of names) {
        const key = path.join(project, name), is = await there(path.join(root, key)), r = state.files[key];
        if (is && (r ? is.size !== r.offset || r.v !== READ : is.mtimeMs >= state.from)) yield { key, size: is.size };
      }
    }
  }

  async function read(root) {
    await load();
    let some = false;
    for await (const { key, size } of fresh(root)) {
      const old = state.files[key], r = old?.v === READ && old.offset <= size ? old : (state.files[key] = blank()); // written anew
      r.kind ??= await kindOf(path.join(root, key));
      try { r.offset = await readLines(path.join(root, key), r.offset, (line) => fold(r, line)); } catch (err) { if (err.code !== "ENOENT") throw err; }
      for (const folder of Object.keys(r.folders)) state.repositories[folder] ??= await repositoryOf(folder);
      some = true;
      await pause(rest);
    }
    for (const [key, r] of Object.entries(state.files)) if (Date.parse(r.last_at) < now() - KEEP * DAY) { delete state.files[key]; some = true; }
    const old = now() / HOUR - HOURS;
    for (const r of some ? Object.values(state.files) : []) for (const hour of Object.keys(r.hours ?? {})) if (hour < old) delete r.hours[hour];
    if (some) await save();
  }

  /** A project stays known when its last card is gone. */
  const know = (names) => { state.names = [...new Set([...state.names, ...names.filter(Boolean)])]; };
  function placed(folder, more = {}) {
    const names = new Map([...state.names.map((n) => [slug(n), n]), ...Object.entries(more).flatMap(([name, its]) => [[slug(name), name], ...[its].flat().map((f) => [slug(f), name])])]);
    const repository = state.repositories[folder];
    return names.get(slug(repository ?? "")) ?? (repository ? null : String(folder).split("/").map((s) => names.get(slug(s))).findLast(Boolean)) ?? OTHER;
  }

  /** When each change landed, by the signed ledger of a repository: { repository: [ms, the newest first] }. */
  async function landed() {
    const out = {};
    for (const name of ledgers ? await fsp.readdir(ledgers).catch(() => []) : []) {
      if (!name.endsWith(".git")) continue;
      try {
        const { stdout } = await run("git", ["--git-dir", path.join(ledgers, name), "log", "--format=%ct", "refs/arca/ledger", "--"]);
        out[name.slice(0, -4)] = stdout.split("\n").filter(Boolean).map((t) => t * 1000);
      } catch {} // it has none
    }
    return out;
  }

  /** The project of a record: of the run Void knows itself, or of the folder it worked in most. */
  const projectFor = async (key, r, more, projectOf) => (await projectOf(path.basename(key, ".jsonl").replace(/^agent-/, ""))) ?? placed(Object.entries(r.folders).sort((a, b) => b[1] - a[1])[0]?.[0], more);

  /**
   * Each day since it reads, by project, the largest first. `projectOf(id)` says the project of a run Void knows itself, `names`
   * are the projects it has cards of, and `more` the setting. `others`: { day: [{ tool, project, model, cost_usd, written, unknown }] }.
   */
  async function days({ names = [], more = {}, projectOf = async () => null, others = {} }) {
    await load();
    know(names);
    const out = new Map(), of = (day, name) => {
      if (!out.has(day)) out.set(day, { minutes: [], projects: new Map(), used: new Map(), kinds: new Map() });
      const its = out.get(day).projects;
      if (!its.has(name)) its.set(name, { name, active_ms: 0, cost_usd: 0, runs: 0, slots: Array(SLOTS).fill(0) });
      return its.get(name);
    };
    const first = dayOf(state.from);
    // What tools beside Claude Code did (worthit.mjs). Claude's own is counted here alone, so that no two sums can differ.
    for (const [day, rows] of Object.entries(others)) if (day >= first) for (const { tool, project, model, ...n } of rows) {
      const name = project ? placed(project, more) : OTHER;
      of(day, name);
      add(out.get(day).used, [tool, name, model], n);
    }
    for (const [key, r] of Object.entries(state.files)) {
      if (r.first === null) continue; // no word of Claude's
      const name = await projectFor(key, r, more, projectOf);
      for (const [day, d] of Object.entries(r.days)) {
        if (day < first) continue; // of that day not all is known
        const p = of(day, name);
        p.active_ms += d.ms;
        p.cost_usd = p.cost_usd === null || d.unknown ? null : p.cost_usd + d.cost;
        if (dayOf(r.first) === day) p.runs++;
        d.slots.forEach((ms, i) => { p.slots[i] += ms; });
        out.get(day).minutes.push(...d.minutes);
        for (const [model, [cost, written, ms, unknown]] of Object.entries(d.models ?? {})) {
          add(out.get(day).used, [CLAUDE, name, model], { cost_usd: cost, written, unknown });
          add(out.get(day).kinds, [r.kind || TALK, model], { cost_usd: cost, active_ms: ms, unknown });
        }
      }
    }
    for (const [repository, its] of Object.entries(await landed())) {
      const name = placed(repository, more);
      for (const day of its.map(dayOf)) if (day >= first) { const p = of(day, name); p.landed = (p.landed ?? 0) + 1; }
    }
    // A project keeps its place among the colours for good, whatever it does later.
    const sums = new Map(), known = state.tones.length;
    for (const { projects } of out.values()) for (const p of projects.values()) if (p.name !== OTHER && p.name !== COPILOT && (p.active_ms || p.landed)) sums.set(p.name, (sums.get(p.name) ?? 0) + p.active_ms);
    state.tones.push(...[...sums].sort((a, b) => b[1] - a[1]).map(([name]) => name).filter((name) => !state.tones.includes(name)));
    if (state.tones.length > known) await save();
    const toned = ({ name, ...p }) => ({ name, ...(sums.has(name) && { tone: state.tones.indexOf(name) }), ...p });
    return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([day, { minutes, projects, used, kinds }]) => ({
      day,
      clock_ms: together(minutes.map((m) => [...m])) * MINUTE,
      projects: [...projects.values()].sort((a, b) => b.active_ms - a.active_ms)
        .map((p) => ({ ...toned(p), active_ms: Math.round(p.active_ms), cost_usd: p.cost_usd === null ? null : Math.round(p.cost_usd * 100) / 100, slots: p.slots.map((ms) => Math.round(ms / MINUTE)) })),
      used: listed(used, ["tool", "project", "model"]),
      kinds: listed(kinds, ["kind", "model"]),
    }));
  }

  /** What the choices are judged by: each hour of each record, with its project, and when changes landed. */
  async function hours({ names = [], more = {}, projectOf = async () => null }) {
    await load();
    know(names);
    const records = [];
    for (const [key, r] of Object.entries(state.files)) if (r.first !== null && Object.keys(r.hours ?? {}).length) records.push({ project: await projectFor(key, r, more, projectOf), hours: r.hours });
    return { from: state.from, records, landed: Object.fromEntries(Object.entries(await landed()).map(([repository, its]) => [placed(repository, more), its])) };
  }

  /** The project a folder belongs to, and "Other" when no source says it. */
  async function place(folder, { names = [], more = {} } = {}) {
    await load();
    know(names);
    if (folder) state.repositories[folder] ??= await repositoryOf(folder);
    return placed(folder, more);
  }

  return { read, days, hours, place };
}
