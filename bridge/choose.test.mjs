/** What to change today and whether it paid off: plugins/history/choose.mjs, and what worthit tells of the other tools. All made up. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import plugin, { choose, plansNow } from "../plugins/history/plugin.mjs";
import { LANDED_COST, LARGE_SHARE, TRIAL, judge, measure, numbersOf, press, propose } from "../plugins/history/choose.mjs";
import { fold } from "../plugins/history/work.mjs";
import { createWorthit, daysOf, plansOf } from "../plugins/history/worthit.mjs";
import { createWorld } from "../web/app/checks/world.mjs";
import { viewFor } from "./guest-view.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createThings } from "./things.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR, home = fs.mkdtempSync(path.join(os.tmpdir(), "void-choose-"));
const now = new Date(2026, 5, 20, 15, 30).getTime(), whole = new Date(2026, 5, 20, 15).getTime();

/** Five records that work an hour each, every hour of the days asked for: `large` of 10 dollars on long prompts, `tiny` of 10 replies. */
const records = (days, large, { tiny = 0, project = "Red Barn", unknown = 0 } = {}) => Array.from({ length: 5 }, () => ({ project, hours: Object.fromEntries(days.flatMap(([from, to]) => Array.from({ length: (to - from) / HOUR }, (_, i) => [(from + i * HOUR) / HOUR, [10, large, 10, tiny, unknown]]))) }));
const today = [whole - DAY, whole], week = [whole - 8 * DAY, whole - DAY];
const world = (more = {}) => ({ from: whole - 20 * DAY, landed: {}, records: [...records([today], 6, { tiny: 3 }), ...records([week], 3)], ...more });
const landings = (each) => ({ "Red Barn": Array.from({ length: 30 * each }, (_, i) => whole - 15 * DAY + (i * DAY) / each + 1) });

// ---- The numbers: a day beside the week before it, and nothing that is not proven ----
{
  const n = numbersOf(world({ landed: landings(6) }), now);
  assert.deepEqual([n[LARGE_SHARE].now, n[LARGE_SHARE].before, n[LARGE_SHARE].why], [0.6, 0.3, undefined]);
  assert.equal(n[LANDED_COST].now, (5 * 24 * 10) / 6, "all that the project cost, by what landed in it");
  assert.equal(n[LANDED_COST].before, n[LANDED_COST].now);
  assert.equal(n.tiny, 0.3);
  const young = numbersOf(world({ from: whole - 3 * DAY }), now)[LARGE_SHARE];
  assert.deepEqual([young.now, young.before, young.why, young.ready_at], [0.6, undefined, "early", whole + 5 * DAY], "today is known, the week before it not yet, and it says when");
  assert.equal(numbersOf(world(), now)[LANDED_COST].why, "none", "no project has a ledger");
  assert.equal(numbersOf(world({ landed: { "Red Barn": [whole - 2 * HOUR] } }), now)[LANDED_COST].why, "early");
  assert.equal(numbersOf(world({ landed: landings(4) }), now)[LANDED_COST].why, "few", "four landed today");
  assert.equal(numbersOf(world({ records: records([today, week], 3, { unknown: 1 }) }), now)[LARGE_SHARE].why, "price", "at least so much is not compared");
  assert.equal(measure(LARGE_SHARE, world({ records: records([today], 3).slice(1) }), ...today).why, "few");
}

// ---- What to change: at most what speaks for itself, each number tried by one change at a time ----
const offered = propose(numbersOf(world(), now), [], now);
{
  assert.deepEqual(offered.map((c) => [c.lever, c.state, c.before, c.now]), [["fresh", "offered", 0.3, 0.6]]);
  const calm = numbersOf(world({ records: records([today, week], 3), landed: landings(6) }), now);
  assert.deepEqual(propose(calm, [], now), [], "nothing to change is a good day");
  const both = numbersOf(world({ records: [...records([today], 4, { tiny: 6 }), ...records([today, week], 3)], landed: landings(6) }), now);
  assert.deepEqual(propose(both, [], now).map((c) => c.lever), ["wait", "fresh"], "the one that is furthest from its week comes first");
  const again = (c, at = now + 10) => propose(numbersOf(world(), now), [{ ...offered[0], ...c }], at).length;
  assert.equal(again({}), 0);
  assert.equal(again({ state: "dropped" }), 0, "not twice on a day");
  assert.equal(again({ state: "dropped", offered_at: now - DAY }), 1);
  assert.equal(again({ state: "kept", offered_at: now - 9 * DAY }), 0, "it stands already");
  assert.equal(again({ state: "back", offered_at: now - 9 * DAY }), 0, "first it is taken back");
  const often = ["kept", "undone", "undone", "undone"].map((state, i) => ({ ...offered[0], state, offered_at: now - (20 - i) * DAY, ended_at: now - (17 - i) * DAY }));
  assert.equal(propose(numbersOf(world(), now), often, now).length, 0, "what did not help most times is not offered again");
  assert.equal(propose(numbersOf(world(), now), often.slice(1), now).length, 1);
  assert.equal(propose(both, Array.from({ length: 3 }, () => ({ ...offered[0], number: "x", lever: "x", state: "dropped" })), now).length, 0, "three a day");
}

// ---- The press, and three days later the same number ----
{
  const asked = press(offered[0], "take", now);
  assert.equal(asked.data.state, "asked");
  assert.match(asked.say, /^Yes, change this: .*Past 200,000 prompt tokens/);
  assert.equal(press({ ...offered[0], state: "asked" }, "take", now), null, "once");
  assert.equal(press({ ...offered[0], lever: "made up", line: "rm" }, "take", now), null, "only what is on the list");
  assert.equal(press(offered[0], "undo", now), null);
  assert.deepEqual(press(offered[0], "leave", now), { data: { state: "dropped", ended_at: now } });

  assert.equal(judge(offered[0], world(), now + HOUR), null);
  assert.equal(judge(offered[0], world(), now + DAY).state, "dropped");
  assert.equal(judge({ ...offered[0], state: "asked", asked_at: now }, world(), now + DAY).state, "dropped", "nobody carried it out");
  const on = { ...offered[0], state: "on" };
  assert.deepEqual(judge(on, world(), now), { on_at: now, ends_at: now + TRIAL });
  const running = { ...on, on_at: now, ends_at: now + TRIAL }, over = now + TRIAL, after = (large, some = 5) => world({ records: records([[whole + HOUR, whole + TRIAL]], large).slice(0, some) });
  assert.equal(judge(running, after(1), over - 1), null, "not before its time is over");
  assert.deepEqual(judge(running, after(2), over), { state: "kept", after: 0.2, ended_at: over });
  assert.equal(judge(running, after(2.8), over).state, "back", "two points are not enough");
  assert.equal(judge(running, after(3), over).state, "back");
  assert.deepEqual(judge(running, after(1, 4), over), { state: "unsure", why: "few", ended_at: over });
  const cost = { ...running, number: LANDED_COST, before: 100 }, landed = (n) => ({ ...after(1), landed: { "Red Barn": [whole - DAY, ...Array.from({ length: n }, (_, i) => whole + 2 * HOUR + i)] } });
  assert.deepEqual([40, 38].map((n) => judge(cost, landed(n), over).state), ["kept", "back"], "a tenth less, or it was for nothing");
}

// ---- Long prompts and tiny answers, from a record ----
{
  const r = { days: {}, hours: {}, folders: {}, said: [], first: null, last_at: null, active: 0, waits: false };
  const line = (id, read, written, minute) => fold(r, JSON.stringify({ type: "assistant", timestamp: new Date(whole + minute * 60_000).toISOString(), message: { id, model: "claude-opus-5-6", usage: { input_tokens: 0, cache_read_input_tokens: read, output_tokens: written }, content: [] } }));
  line("a", 200_000, 10, 1); line("a", 200_000, 1000, 1); line("b", 199_999, 49, 2);
  const [cost, large, replies, tiny] = r.hours[whole / HOUR];
  assert.deepEqual([replies, tiny], [2, 1], "a reply that is written again is counted once, by its last word");
  assert.ok(large > 0 && large < cost);
  assert.ok(Math.abs(Object.values(r.days)[0].models["claude-opus-5-6"][0] - cost) < 1e-9);
}

// ---- What worthit tells ----
const its = {
  since: "2026-06-18T00:00:00Z",
  activity: [
    { hour: "2026-06-19T12", provider: "codex", model: "m-1", project: "/x/red-barn", usd: 1.25, output: 10, cost_complete: true },
    { hour: "2026-06-19T13", provider: "codex", model: "m-1", project: "/x/red-barn", usd: 1, output: 5, cost_complete: true },
    { hour: "2026-06-19T13", provider: "alex", model: null, project: null, usd: 0, output: 7, cost_complete: false },
    { hour: "2026-06-19T13", provider: "claude", model: "claude-opus-5-6", project: "/x/red-barn", usd: 99, output: 7, cost_complete: true },
    { hour: "2026-06-17T12", provider: "codex", model: "m-1", project: null, usd: 1, output: 1, cost_complete: true },
  ],
  plans: [{ plan: "Big Plan", tool: "Claude Code", plan_usd_per_week: 46, usd_per_full_week: 900, proof: "measured" }],
  waste: [{ account: "ChatGPT Big (×2)", accounts: 2, account_weeks: 4, limit_usd: 800, used_pct: 75, unused_usd: 200 }],
  prices: { codex: 46.2 },
};
{
  assert.deepEqual(daysOf(its), { "2026-06-19": [
    { tool: "Codex", project: "/x/red-barn", model: "m-1", cost_usd: 2.25, written: 15 },
    { tool: "alex", project: null, model: "unknown", cost_usd: 0, written: 7, unknown: true },
  ] }, "Claude's own is counted by Void alone, and a day it does not know whole is left out");
  assert.deepEqual(plansOf(its), [
    { title: "Big Plan", tool: "Claude Code", price_usd: 46, worth_usd: 900, times: 19.6, at_least: false },
    { title: "ChatGPT Big", tool: "Codex", price_usd: 46.2, worth_usd: 200, times: 4.3, at_least: true, used_pct: 75, unused_usd: 200, open_usd: 0, accounts: 2 },
  ]);
}

// ---- What each plan gave for its price in seven days: a typed price goes before the list price ----
{
  const day = (back, ...used) => ({ day: new Date(now - back * DAY).toLocaleDateString("sv"), used }), days = [day(7, { tool: "Codex", cost_usd: 999 }), day(6, { tool: "Codex", cost_usd: 50 }), day(0, { tool: "Codex", cost_usd: 42.4, unknown: true }, { tool: "Claude Code", cost_usd: 12 }, { tool: "alex", cost_usd: 0, unknown: true })];
  const of = (before, from = now - 9 * DAY, readAt = now) => Object.fromEntries(plansNow(plansOf(its), days, before, from, now, readAt).map(({ id, data }) => [id, data])), all = of([]);
  assert.deepEqual([all["plan-codex"].earned, all["plan-codex"].earned_at_least, all["plan-codex"].paid_usd], [1, true, 92.4], "seven days, two accounts");
  assert.deepEqual(Object.keys(all).sort(), ["plan-claude-code", "plan-codex"], "a tool without any price has no plan");
  assert.equal(of([], now - 3 * DAY)["plan-codex"].earned, undefined, "seven days are not known yet");
  const old = of([{ data: { tool: "Claude Code", count: 1, month_usd: 52 } }], undefined, now - 2 * DAY);
  assert.deepEqual([old["plan-codex"].earned, old["plan-codex"].open_usd, old["plan-codex"].price_usd, old["plan-claude-code"].earned], [undefined, undefined, 46.2, 1], "not read for a day: no word on whether it rests, and Claude Code is Void's own to say");
  assert.deepEqual([all["plan-claude-code"].price_usd > 0, all["plan-claude-code"].paid_usd, all["plan-claude-code"].earned], [true, undefined, undefined], "how many plans there are is not known, so nothing is compared");
  const typed = of([{ data: { tool: "Codex", count: 3, month_usd: 52 } }, { data: { tool: "Resting", title: "Resting", count: 1, month_usd: 26 } }]);
  assert.deepEqual([typed["plan-codex"].paid_usd, typed["plan-codex"].count, typed["plan-resting"].earned], [36, 3, 0], "one that rests costs all the same");
  assert.equal(plansNow([], days, [], now - 9 * DAY, now)[0].data.paid_usd, undefined, "a price nobody knows is missing");
}

// ---- It is run from its source, in a folder of Void's, and seldom ----
{
  const origin = path.join(home, "origin"), dir = path.join(home, "worthit"), git = (at, ...args) => execFileSync("git", ["-C", at, "-c", "user.name=a", "-c", "user.email=a@example.invalid", ...args], { stdio: "pipe" }).toString().trim();
  fs.mkdirSync(path.join(origin, "src"), { recursive: true });
  fs.writeFileSync(path.join(origin, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(origin, "src/collect.mjs"), `
    export const scan = async (cfg) => ({ runDir: JSON.stringify([cfg, process.env.WORTHIT_HOME]) });
    export const analyse = async (dir) => ({ history_since: "2026-06-18T00:00:00Z", prices: { plan_usd_per_week: {} }, project_activity: [{ hour: "2026-06-19T12", provider: "codex", model: dir, usd: 1, output: 1 }] });
    export const buildData = () => ({ plans: [], waste: [] });`);
  git(origin, "init", "-q"); git(origin, "add", "."); git(origin, "commit", "-q", "-m", "a");
  let at = now, full = false;
  const one = createWorthit({ dir, now: () => at, busy: () => full }), where = { on: true, folder: origin };
  const look = async (w = where) => { await one.known(w); await one.settled(); return one.known(w); };
  assert.deepEqual([(await look({})).on, (await look({ folder: origin })).days], [false, {}], "without a word of the owner nothing is read, and all is as before");
  await one.known({ on: true }, false); await one.settled();
  assert.equal(fs.existsSync(path.join(dir, "source")), false, "and nothing is fetched where nobody has worked yet");
  full = true;
  const [cfg, folder] = JSON.parse((await look()).days["2026-06-19"][0].model), first = at;
  assert.deepEqual([cfg.hosts, cfg.git, folder], [[], false, path.join(dir, "home")], "local files only, and never the person's own folder; the first time at once");
  assert.equal(one.news(), true); assert.equal(one.news(), false);
  at += 3 * HOUR;
  assert.equal((await look()).at, first, "a full computer is left alone");
  one.ask();
  assert.equal((await look()).at, at, "but not when somebody asks");
  at += 3 * HOUR; full = false;
  assert.equal((await look()).at, at, "with room, after two hours");
  full = true; at += 6 * HOUR;
  const last = at;
  assert.equal((await look()).at, last, "and after six in any case");
  fs.writeFileSync(path.join(origin, "src/collect.mjs"), "throw new Error('broken')");
  at += 7 * HOUR;
  const broken = await look();
  assert.deepEqual([broken.at, /broken/.test(broken.trouble), Boolean(broken.days["2026-06-19"])], [last, true, true], "one that fails says so, and what was known stays, with its age");
  assert.deepEqual(await look({ ...where, on: false }), { days: {}, plans: [], on: false, reading: false, trouble: null }, "turned off again");
  fs.rmSync(origin, { recursive: true });
  at += 2 * HOUR;
  const gone = await look();
  assert.deepEqual([gone.at, Boolean(gone.trouble), Boolean(gone.days["2026-06-19"])], [last, true, true], "nor when the folder is gone");
  at += 2 * HOUR;
  assert.match((await look({ on: true, repository: "ext::sh -c x", commit: "a".repeat(40) })).trouble, /neither a folder nor a repository/);
}

// ---- In the world: the numbers and the change stand as things, and only the owner's press takes it ----
{
  let clock = now;
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(() => clock), now: () => clock, onAnswer: async (_n, { text }) => { heard.push(text); return { ok: there }; } }), heard = [];
  let there = false;
  const host = await createPluginHost({ pluginsDir: path.join(import.meta.dirname, "../plugins"), stateDir: home });
  await host.bring({ things, now: () => clock });
  await choose(things, world(), clock);
  assert.deepEqual(things.list("number").map((n) => [n.id, n.data.why]).sort(), [["number-checks", "link"], ["number-landed", "none"], ["number-large", undefined], ["number-lead", "link"], ["number-rounds", "rounds"]]);
  const [{ id }] = things.list("change"), state = () => things.get(id).data.state, owner = { role: "owner", id: "o" };
  assert.ok(["number", "change", "plan"].every((k) => things.isPrivate(k)));
  const act = (name, human, from = "report") => things.act({ from, id, name }, human);
  assert.equal((await act("take", { role: "admin", id: "x", name: "X" })).ok, false, "an admin does not decide it");
  assert.equal((await act("take", owner)).ok, false);
  assert.equal(state(), "offered", "the copilot was not there, so nothing was asked");
  there = true;
  assert.equal((await act("take", owner)).ok, true);
  assert.deepEqual([state(), heard.length], ["asked", 2]);
  assert.equal((await act("take", owner)).ok, false);
  // Nothing from outside is fetched and run before the owner says so, and it is stopped as easily.
  await things.put({ id: "reading", kind: "reading", data: { title: "The other AI tools", state: "off" } });
  const press = (name, human) => things.act({ from: "report", id: "reading", name }, human), choice = () => things.setting("worthit").on === true;
  assert.equal((await press("read", owner)).ok, false);
  assert.equal((await press("start", { role: "admin", id: "x", name: "X" })).ok, false);
  assert.equal(choice(), false, "not by an admin");
  assert.equal((await press("start", owner)).ok, true);
  assert.deepEqual([choice(), things.get("reading").data.state], [true, "reading"]);
  assert.equal((await press("stop", owner)).ok, true);
  assert.deepEqual([choice(), things.get("reading").data.state], [false, "off"]);
  // Money is the owner's alone, by any way in.
  await things.put({ id: "work-x", kind: "work", data: { day: "2026-06-20", clock_ms: 1, projects: [{ name: "Red Barn", active_ms: 1, cost_usd: 123.45, runs: 1, slots: [] }] } });
  await things.put({ id: "number-y", kind: "number", data: { title: "Y", unit: "money", now: 123.45, before: 123.45, of: 6 } });
  const asks = async (human, route) => JSON.stringify(await (await things.handleHttp(new Request("http://v/"), new URL(`http://v/api/things${route}`), { human })).json());
  for (const route of ["", "/history?kind=work&from=report"]) { assert.match(await asks(owner, route), /123\.45/); const theirs = await asks({ role: "admin", id: "x" }, route); assert.match(theirs, /Red Barn/); assert.doesNotMatch(theirs, /123\.45|_usd":/); }
  const told = viewFor({ role: "admin" }, "x", { type: "things", changed: [things.get("work-x"), things.get("number-y")], removed: [] });
  assert.doesNotMatch(JSON.stringify(told), /123\.45/);
  assert.equal((await things.act({ from: "report", id: "report", name: "money", args: { hide: true } }, { role: "admin", id: "x" })).ok, false);
  assert.equal((await things.act({ from: "report", id: "report", name: "money", args: { hide: true } }, owner)).ok, true);
  assert.equal(things.get("report").data.hide_money, true, "it is remembered");
  await things.tool("thing_put", { id, data: { state: "on" } }, "the copilot");
  await choose(things, world(), clock);
  assert.equal(things.get(id).data.ends_at, clock + TRIAL);
  clock += TRIAL;
  await choose(things, world({ records: records([[whole - 8 * DAY, whole + TRIAL]], 5) }), clock);
  assert.equal(state(), "back");
  assert.equal((await act("undo", owner)).ok, true);
  assert.match(heard.at(-1), /^Take this back/);
  assert.equal(state(), "undoing");
}
fs.rmSync(home, { recursive: true, force: true });
console.log("choose ok");
process.exit(0);
