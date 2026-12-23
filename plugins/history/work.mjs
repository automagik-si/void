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
const DAY = 86_400_000, MINUTE = 60_000;
const REACH = 7, KEEP = 31; // days: how far back it looks the first time, and how long a record that rests is known
const REPEATS = 50; // a reply is written once per block, each time with its count so far
export const SLOTS = 48; // half hours of a day
export const OTHER = "Other", COPILOT = "Orchestration";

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

/** One line of a record, laid over what is known of it: `r.days` { day: { ms, cost, slots, minutes } }. */
export function fold(r, line) {
  // Most of the bulk is records of requests: those are not even parsed.
  if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return;
  let record;
  try { record = JSON.parse(line); } catch { return; }
  const { type, timestamp: at, message, cwd } = record;
  if ((type !== "assistant" && type !== "user") || !at) return;
  const on = (t) => (r.days[dayOf(t)] ??= { ms: 0, cost: 0, slots: Array(SLOTS).fill(0), minutes: [] });
  if (cwd) r.folders[cwd] = (r.folders[cwd] ?? 0) + 1;
  const piece = workTime(r, record);
  for (let from = piece?.from, left = piece?.ms; left > 0; ) { // cut where a minute ends, and so also a half hour and a day
    const ms = Math.min(left, MINUTE - (from % MINUTE)), day = on(from), minute = Math.min(1439, Math.floor((from - midnight(from)) / MINUTE));
    day.ms += ms;
    day.slots[Math.floor(minute / 30)] += ms;
    if (day.minutes.at(-1)?.[1] >= minute - 1) day.minutes.at(-1)[1] = Math.max(minute, day.minutes.at(-1)[1]); else day.minutes.push([minute, minute]);
    from += ms;
    left -= ms;
  }
  if (type !== "assistant" || !message?.id || !message.usage || !message.model?.startsWith("claude-")) return;
  const { cost } = countOf(message), said = r.said.find(([id]) => id === message.id);
  if (!said) r.first ??= Date.parse(at);
  const day = said ? r.days[said[2]] : on(Date.parse(at));
  if (cost === null) day.unknown = true;
  else day.cost += cost - (said?.[1] ?? 0);
  if (said) said[1] = cost ?? said[1];
  else if (r.said.push([message.id, cost ?? 0, dayOf(Date.parse(at))]) > REPEATS) r.said.shift();
}
const blank = () => ({ offset: 0, last_at: null, active: 0, waits: false, days: {}, folders: {}, said: [], first: null });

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
    try { state = JSON.parse(await fsp.readFile(file, "utf8")); } catch { state = { from: midnight(now(), 1 - REACH), files: {}, repositories: {}, names: [], tones: [] }; }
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
        if (is && (r ? is.size !== r.offset : is.mtimeMs >= state.from)) yield { key, size: is.size };
      }
    }
  }

  async function read(root) {
    await load();
    let some = false;
    for await (const { key, size } of fresh(root)) {
      const r = state.files[key]?.offset <= size ? state.files[key] : (state.files[key] = blank()); // written anew
      try { r.offset = await readLines(path.join(root, key), r.offset, (line) => fold(r, line)); } catch (err) { if (err.code !== "ENOENT") throw err; }
      for (const folder of Object.keys(r.folders)) state.repositories[folder] ??= await repositoryOf(folder);
      some = true;
      await pause(rest);
    }
    for (const [key, r] of Object.entries(state.files)) if (Date.parse(r.last_at) < now() - KEEP * DAY) { delete state.files[key]; some = true; }
    if (some) await save();
  }

  /** A project stays known when its last card is gone. */
  const know = (names) => { state.names = [...new Set([...state.names, ...names.filter(Boolean)])]; };
  function placed(folder, more = {}) {
    const names = new Map([...state.names.map((n) => [slug(n), n]), ...Object.entries(more).flatMap(([name, its]) => [[slug(name), name], ...[its].flat().map((f) => [slug(f), name])])]);
    const repository = state.repositories[folder];
    return names.get(slug(repository ?? "")) ?? (repository ? null : String(folder).split("/").map((s) => names.get(slug(s))).findLast(Boolean)) ?? OTHER;
  }

  /** How many changes landed on each day by the signed ledger of a repository: { repository: { day: n } }. */
  async function landed() {
    const out = {};
    for (const name of ledgers ? await fsp.readdir(ledgers).catch(() => []) : []) {
      if (!name.endsWith(".git")) continue;
      try {
        const { stdout } = await run("git", ["--git-dir", path.join(ledgers, name), "log", "--format=%ct", "refs/arca/ledger", "--"]);
        const days = (out[name.slice(0, -4)] = {});
        for (const t of stdout.split("\n").filter(Boolean)) { const day = dayOf(t * 1000); days[day] = (days[day] ?? 0) + 1; }
      } catch {} // it has none
    }
    return out;
  }

  /**
   * Each day since it reads, by project, the largest first. `projectOf(id)` says the project of a run Void knows itself, `names`
   * are the projects it has cards of, and `more` the setting.
   */
  async function days({ names = [], more = {}, projectOf = async () => null }) {
    await load();
    know(names);
    const out = new Map(), of = (day, name) => {
      if (!out.has(day)) out.set(day, { minutes: [], projects: new Map() });
      const its = out.get(day).projects;
      if (!its.has(name)) its.set(name, { name, active_ms: 0, cost_usd: 0, runs: 0, slots: Array(SLOTS).fill(0) });
      return its.get(name);
    };
    const first = dayOf(state.from);
    for (const [key, r] of Object.entries(state.files)) {
      if (r.first === null) continue; // no word of Claude's
      const folder = Object.entries(r.folders).sort((a, b) => b[1] - a[1])[0]?.[0];
      const name = (await projectOf(path.basename(key, ".jsonl").replace(/^agent-/, ""))) ?? placed(folder, more);
      for (const [day, d] of Object.entries(r.days)) {
        if (day < first) continue; // of that day not all is known
        const p = of(day, name);
        p.active_ms += d.ms;
        p.cost_usd = p.cost_usd === null || d.unknown ? null : p.cost_usd + d.cost;
        if (dayOf(r.first) === day) p.runs++;
        d.slots.forEach((ms, i) => { p.slots[i] += ms; });
        out.get(day).minutes.push(...d.minutes);
      }
    }
    for (const [repository, its] of Object.entries(await landed())) {
      const name = placed(repository, more);
      for (const [day, n] of Object.entries(its)) if (day >= first) { const p = of(day, name); p.landed = (p.landed ?? 0) + n; }
    }
    // A project keeps its place among the colours for good, whatever it does later.
    const sums = new Map(), known = state.tones.length;
    for (const { projects } of out.values()) for (const p of projects.values()) if (p.name !== OTHER && p.name !== COPILOT) sums.set(p.name, (sums.get(p.name) ?? 0) + p.active_ms);
    state.tones.push(...[...sums].sort((a, b) => b[1] - a[1]).map(([name]) => name).filter((name) => !state.tones.includes(name)));
    if (state.tones.length > known) await save();
    const toned = ({ name, ...p }) => ({ name, ...(sums.has(name) && { tone: state.tones.indexOf(name) }), ...p });
    return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([day, { minutes, projects }]) => ({
      day,
      clock_ms: together(minutes.map((m) => [...m])) * MINUTE,
      projects: [...projects.values()].sort((a, b) => b.active_ms - a.active_ms)
        .map((p) => ({ ...toned(p), active_ms: Math.round(p.active_ms), cost_usd: p.cost_usd === null ? null : Math.round(p.cost_usd * 100) / 100, slots: p.slots.map((ms) => Math.round(ms / MINUTE)) })),
    }));
  }

  /** The project a folder belongs to, and "Other" when no source says it. */
  async function place(folder, { names = [], more = {} } = {}) {
    await load();
    know(names);
    if (folder) state.repositories[folder] ??= await repositoryOf(folder);
    return placed(folder, more);
  }

  return { read, days, place };
}
