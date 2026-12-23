/**
 * What the other AI tools on this computer did, and what each plan is worth: read by worthit, an open source tool that Void runs
 * from its source, without a package registry and without installing anything. Only when the owner said so: `on` in the setting
 * `worthit`. Usually it is the commit in worthit.json, which Void was tested with; the setting may name another one, or a folder.
 * When the source is gone, what was read last stays, with its age. A commit that was fetched once is not fetched again.
 * Claude Code's own usage is left out here: Void counts that itself (work.mjs), and two counts of one thing may not stand side by side.
 */
import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { dayOf } from "./work.mjs";
import KNOWN from "./worthit.json" with { type: "json" };

const run = promisify(execFile), HOUR = 3_600_000;
const SOON = 2 * HOUR, LATEST = 6 * HOUR, AGAIN = HOUR; // how old a reading may get while there is room, how old at all, and when one that failed is tried again
const DAYS = 21, KEEP = 31, LIMIT = 15 * 60_000; // how long one reading may take
const TOOLS = { codex: "Codex", antigravity: "Antigravity", alex: "alex", omp: "omp", dsh: "dsh" };
const cents = (v) => Math.round(v * 100) / 100;

/** Its hours by local day, tool, project and model. The day it began in the middle of is left out. */
export function daysOf({ since, activity = [] }) {
  const out = {}, first = dayOf(Date.parse(since));
  for (const { hour, provider, model, project, usd, output, cost_complete } of activity) {
    const tool = TOOLS[provider], day = dayOf(Date.parse(`${hour}:00:00Z`));
    if (!tool || !(day > first)) continue;
    const its = (out[day] ??= {}), row = (its[[tool, project, model].join("\n")] ??= { tool, project: project ?? null, model: model || "unknown", cost_usd: 0, written: 0 });
    row.cost_usd += usd ?? 0;
    row.written += output ?? 0;
    if (cost_complete === false) row.unknown = true;
  }
  return Object.fromEntries(Object.entries(out).map(([day, its]) => [day, Object.values(its).map((r) => ({ ...r, cost_usd: cents(r.cost_usd) })).filter((r) => r.cost_usd || r.written)]));
}

const times = (worth, price) => Math.round((worth / price) * 10) / 10;
/** Each plan, by the week: its price, what a full week of it is worth at list prices, and what was left of the weeks that ended. */
export function plansOf({ plans = [], waste = [], prices = {} }) {
  const out = plans.map((p) => ({ title: p.plan, tool: p.tool, price_usd: prices[p.key] ?? p.plan_usd_per_week, worth_usd: p.usd_per_full_week, times: times(p.usd_per_full_week, p.plan_usd_per_week), at_least: p.proof !== "measured" }));
  for (const w of waste) {
    const title = w.account.replace(/ \(×\d+\)$/, "");
    let its = out.find((p) => p.title === title || (p.tool === TOOLS.codex && title.startsWith("ChatGPT")));
    if (!its && title.startsWith("ChatGPT")) out.push((its = { title, tool: TOOLS.codex, price_usd: prices.codex, worth_usd: Math.round(w.limit_usd / w.account_weeks), times: times(w.limit_usd / w.account_weeks, prices.codex), at_least: true }));
    if (its) Object.assign(its, { used_pct: w.used_pct, unused_usd: w.unused_usd, open_usd: w.at_risk_usd ?? 0, ...(w.accounts > 1 && { accounts: w.accounts }) }); // it says 1 also when it could not tell
  }
  return out;
}

/** Where worthit is, by the setting `worthit`: a folder on this computer, which is only read, or a commit that Void fetches by git into its own. */
async function sourceOf({ folder, repository = KNOWN.repository, commit = KNOWN.commit } = {}, dir) {
  if (folder) return folder;
  if (!/^https:\/\//.test(repository) || !/^[0-9a-f]{40}$/.test(commit)) return null;
  const source = path.join(dir, "source"), git = (...args) => run("git", ["-C", source, ...args], { timeout: LIMIT });
  await fsp.mkdir(source, { recursive: true });
  await git("init", "-q");
  const has = await git("cat-file", "-e", `${commit}^{commit}`).then(() => true, () => false);
  if (!has) await git("fetch", "-q", "--depth", "1", repository, commit);
  await git("checkout", "-q", "--detach", "--force", commit);
  // The prices it does not know yet are laid beside its own.
  const file = path.join(source, "core/prices.json"), its = JSON.parse(await fsp.readFile(file, "utf8"));
  for (const [provider, rows] of Object.entries(KNOWN.prices)) its[provider] = { ...rows, ...its[provider] };
  await fsp.writeFile(file, JSON.stringify(its));
  return source;
}

export function createWorthit({ dir, now = Date.now, busy = () => os.loadavg()[0] > os.cpus().length, node = "node" }) {
  const file = path.join(dir, "usage.json");
  let kept = null, reading = null, triedAt = -Infinity, asked = false, trouble = null, news = false;
  const load = async () => (kept ??= await fsp.readFile(file, "utf8").then(JSON.parse).catch(() => ({ at: 0, days: {}, plans: [] })));

  async function read(where) {
    const source = await sourceOf(where, dir), began = now();
    if (!source) throw new Error("The setting names neither a folder nor a repository with a whole commit.");
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    // The lowest priority there is, for the processor and for the disk, and one reading at a time.
    const { stdout } = await run("nice", ["-n", "19", ...(process.platform === "linux" ? ["ionice", "-c", "3"] : []), node, path.join(import.meta.dirname, "worthit-scan.mjs"), source, String(DAYS)],
      { cwd: dir, env: { ...process.env, WORTHIT_HOME: path.join(dir, "home"), PYTHONDONTWRITEBYTECODE: "1" }, maxBuffer: 256 << 20, timeout: LIMIT });
    const seen = JSON.parse(stdout), oldest = dayOf(now() - KEEP * 24 * HOUR);
    kept = { at: began, took_ms: now() - began, plans: plansOf(seen), days: Object.fromEntries(Object.entries({ ...kept.days, ...daysOf(seen) }).filter(([day]) => day >= oldest)) };
    await fsp.writeFile(`${file}.tmp`, JSON.stringify(kept), { mode: 0o600 });
    await fsp.rename(`${file}.tmp`, file);
  }

  return {
    /** What is known, at once. `begin`: whether there is anybody to read it for. A reading begins by itself then: after two hours when the computer has room for it, after six in any case, and when somebody asked. */
    async known(where = {}, begin = true) {
      await load();
      const age = now() - kept.at, on = where.on === true;
      if (on && begin && !reading && (asked || (now() - triedAt >= AGAIN && (age >= LATEST || (age >= SOON && !busy()))))) {
        triedAt = now();
        asked = false;
        reading = read(where).then(() => { trouble = null; }, (err) => { const lines = String(err.stderr || err.message).trim().split("\n"); trouble = (lines.find((l) => /error/i.test(l)) ?? lines.at(-1)).trim().slice(0, 200); console.error(`[history] worthit gave no answer: ${trouble}`); }).finally(() => { reading = null; news = true; });
      }
      if (!on) return { days: {}, plans: [], on, reading: false, trouble: null }; // what was read is kept for when it is on again
      return { ...kept, on, reading: Boolean(reading), trouble };
    },
    ask: () => { asked = true; },
    /** Whether a reading ended since this was last asked. */
    news: () => { const had = news; news = false; return had; },
    settled: async () => reading,
  };
}
