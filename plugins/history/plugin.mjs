/**
 * What Void remembers of the work: a `run` for each agent and for each session of the copilot. Every change of a run
 * stays in the world's log, so each is one point of a chart (`useHistory` in a face). Titles and figures only, never
 * what somebody said.
 *
 * A run begins with a point at its true start and, when it is over, has one at its true end, also when both are written
 * later: `as_of` says since when a point is true. A day after its end a run leaves the world; the log keeps it.
 *
 * And a `work` for each day: what Claude did in every project on this computer, also where no agent of Void's was (work.mjs),
 * and what the other AI tools did, with what each `plan` is worth, where worthit is there to read them (worthit.mjs).
 *
 * From these come the `number`s of today beside the week before, and the `change`s they speak for (choose.mjs).
 */
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { LANDED_COST, LARGE_SHARE, judge, numbersOf, press, propose } from "./choose.mjs";
import { CLAUDE, COPILOT, LARGE, OTHER, createWork, dayOf } from "./work.mjs";
import { createWorthit } from "./worthit.mjs";

const MINUTE = 60_000, DAY = 86_400_000;
const PAUSE = 5000; // no run is written more often, whatever seems to have changed
const PAST_AGAIN = 60 * MINUTE; // who ended while nobody looked

const runOf = (id) => `run-${id}`.slice(0, 64);
const namesOf = (task) => [task.data.agent].flat().map((n) => n?.id ?? n);
const doneAt = (task) => (task.data.state === "done" ? Date.parse(task.data.done_at) || task.updated_at_ms : Infinity);

/** The task it worked on: one still open before one that is done, and none that was done before it began. */
function taskOf(tasks, a) {
  return tasks
    .filter((t) => !t.data.auto && namesOf(t).some((n) => n === a.id || n === a.title) && doneAt(t) >= Date.parse(a.started_at))
    .sort((x, y) => doneAt(y) - doneAt(x) || y.updated_at_ms - x.updated_at_ms)[0];
}

const projectsOf = (things) => things.list("task").map((t) => t.data.project);
const drop = (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

/** The project of the task it worked on, or of the folder it worked in. */
const projectOf = (a, task, old) => (a.who === "copilot" ? COPILOT : task?.data.project ?? (old?.project === OTHER ? undefined : old?.project));

export function dataOf(a, tasks, old, place = OTHER) {
  const task = a.who === "copilot" ? undefined : taskOf(tasks, a);
  const results = task?.data.results;
  return drop({
    title: a.title,
    who: a.who ?? "agent",
    type: a.type ?? undefined,
    task: task?.id ?? old?.task,
    project: projectOf(a, task, old) ?? place,
    state: a.state,
    started_at: a.started_at,
    ended_at: a.ended_at ?? undefined,
    active_ms: a.active_ms,
    cost_usd: a.tokens ? a.cost_usd : 0, // null: a price is not known
    numbers: a.numbers?.length ? Object.fromEntries(a.numbers.map(({ label, value }) => [label, value])) : undefined,
    verdicts: task?.data.verdicts?.map(({ happy, at }) => ({ happy, at })) ?? old?.verdicts,
    results: results?.length ? { ready: results.filter((r) => r.state !== "open").length, of: results.length } : old?.results,
  });
}

/** What changes at once; time and cost move all the while. */
const steady = ({ active_ms, cost_usd, as_of, ...rest }) => rest;

export function createKeep({ now = Date.now, work = () => null } = {}) {
  const over = new Map(); // run -> the end the log has of it
  const wroteAt = new Map();
  let session, readAt = -Infinity, reading = null;

  /** It ended before what the person wants remembered. */
  const forgotten = (things, end) => { const days = things.setting("history_days"); return days !== null && end < now() - days * DAY; };

  /** A run from before Void knew projects is read again once: its project comes to it, and its time without the waiting. */
  const whole = (data) => Boolean(data?.ended_at && data.project);

  async function write(things, a) {
    const id = runOf(a.id);
    if (now() - wroteAt.get(id) < PAUSE) return;
    const here = things.get(id);
    if (!here && forgotten(things, Date.parse(a.ended_at))) return;
    if (!here && a.ended_at && over.get(id) === a.ended_at) return;
    const old = here?.data ?? (await things.last(id));
    if (!here && whole(old) && old.ended_at === a.ended_at) return void over.set(id, a.ended_at);
    const put = async (data) => { const out = await things.put({ id, kind: "run", data }); if (!out.ok) throw new Error(`${id} was not kept: ${out.message}`); };
    const next = dataOf(a, things.list("task"), old, await work()?.place(a.folder, { names: projectsOf(things), more: things.setting("projects") }));
    if (!old) {
      const { title, who, type, task, project, started_at } = next;
      await put(drop({ title, who, type, task, project, state: "working", started_at, active_ms: 0, cost_usd: 0, as_of: Date.parse(started_at) }));
    } else if (isDeepStrictEqual(steady(old), steady(next))) {
      const moved = old.cost_usd !== next.cost_usd || old.active_ms !== next.active_ms;
      if (!moved || (here && now() - here.updated_at_ms < things.setting("run_every_minutes") * MINUTE)) return;
    }
    wroteAt.set(id, now());
    await put(next.ended_at && (next.ended_at !== old?.ended_at || !old.project) ? { ...next, as_of: Date.parse(next.ended_at) } : next);
  }
  let writing = Promise.resolve();
  /** One at a time: what is read from the past may be about an agent that is at work again. */
  const inTurn = (things, a) => { const done = writing.then(() => write(things, a)); writing = done.catch(() => {}); return done; };

  async function past(things, crew) {
    const known = async (agent, written) => {
      if (forgotten(things, written)) return true;
      const id = runOf(agent);
      const kept = things.get(id)?.data ?? (over.has(id) ? { ended_at: over.get(id), project: true } : await things.last(id)), end = whole(kept) && kept.ended_at;
      if (end) over.set(id, end);
      return Boolean(end) && written - Date.parse(end) < MINUTE;
    };
    for await (const a of crew.past(known)) await inTurn(things, a);
  }

  return async function keep({ things, crew, agents }) {
    if (!things.kind("run")) return;
    const own = await crew.copilot();
    for (const a of own ? [...agents, own] : agents) await inTurn(things, a);
    for (const { id, data } of things.list("run")) {
      if (now() - Date.parse(data.ended_at) > DAY && !agents.some((a) => runOf(a.id) === id)) await things.remove(id);
    }
    if (reading || (session === own?.id && now() - readAt < PAST_AGAIN)) return;
    session = own?.id;
    readAt = now();
    reading = past(things, crew).catch((err) => { readAt = now() - PAST_AGAIN + MINUTE; console.error(`[history] ${err.message}`); }).finally(() => { reading = null; });
    return { reading };
  };
}

/** A day of work is written while it goes on, and again when more is known of it; a day after it, it leaves the world. */
export function createDays({ work, tools = () => null, now = Date.now }) {
  const wrote = new Map(), projects = new Map(); // day -> what the log has of it; run -> its project
  let readAt = -Infinity, late = false;
  const end = (day) => new Date(`${day}T23:59:59.999`).getTime();
  /** The next beat looks again, whatever the time. */
  keep.soon = () => { late = true; };
  return keep;
  async function keep({ things, crew }) {
    if (tools()?.news()) late = true;
    if (!work() || !things.kind("work") || (!late && now() - readAt < things.setting("run_every_minutes") * MINUTE)) return;
    readAt = now();
    late = false;
    await work().read(crew.root);
    const projectOf = async (id) => {
      const here = things.get(runOf(id))?.data;
      if (here || !projects.has(id)) projects.set(id, (here ?? (await things.last(runOf(id))))?.project ?? null);
      return projects.get(id) === OTHER ? null : projects.get(id); // its folder may have a project by now
    };
    const ways = { names: projectsOf(things), more: things.setting("projects"), projectOf }, seen = (await tools()?.known(things.setting("worthit"), things.list("work").length > 0)) ?? { days: {}, plans: [] }, { days: others, plans } = seen;
    const all = await work().days({ ...ways, others });
    for (const data of all) {
      const id = `work-${data.day}`, old = wrote.get(id) ?? (await things.last(id)), { as_of: _, ...before } = old ?? {};
      wrote.set(id, data);
      if (isDeepStrictEqual(before, data)) continue;
      const out = await things.put({ id, kind: "work", data: { ...data, as_of: Math.min(now(), end(data.day)) } });
      if (!out.ok) { wrote.delete(id); throw new Error(`${id} was not kept: ${out.message}`); }
    }
    for (const { id, data } of things.list("work")) if (now() - end(data.day) > DAY) await things.remove(id);
    if (!all.length && !seen.at) return; // a Void where nobody has worked yet has nothing to compare
    if (things.kind("reading")) await keepAll(things, "reading", [{ id: "reading", data: { title: "The other AI tools", state: !seen.on ? "off" : seen.reading ? "reading" : seen.trouble ? "failed" : "read", claude_at: readAt, ...(seen.at && { at: seen.at }), ...(seen.on && !seen.reading && seen.trouble && { trouble: seen.trouble }) } }]);
    const known = await work().hours(ways);
    if (things.kind("plan")) await keepAll(things, "plan", plansNow(plans, all, things.list("plan"), known.from, now(), seen.at));
    if (things.kind("change")) await choose(things, known, now());
  }
}

/**
 * Each plan, with what it gave in the last seven days for what it costs: one for every tool whose work has a price. How many of a
 * plan are paid for is in no record of Claude Code's, so without a word of the person (`count`, and `month_usd` for one of them),
 * or accounts that worthit told apart, nothing is compared. What they typed stays, also when the tool rests.
 * `readAt`: when the other tools were read. After a day without that, nobody knows whether one of them rests, and nothing is said.
 */
export function plansNow(plans, days, before, from, now, readAt = 0) {
  const first = new Date(now).setHours(0, 0, 0, 0) - 6 * DAY, week = days.filter((d) => new Date(`${d.day}T12:00:00`).getTime() > first).flatMap((d) => d.used ?? []);
  const typed = new Map(before.filter(({ data }) => data.count !== undefined || data.month_usd !== undefined).map(({ data: { tool, title, count, month_usd } }) => [tool, { title, count, month_usd }]));
  const tools = new Set([...plans.map((p) => p.tool), ...week.filter((u) => u.cost_usd > 0).map((u) => u.tool), ...typed.keys()]);
  return [...tools].map((tool) => {
    const { title, ...said } = typed.get(tool) ?? {}, its = plans.find((p) => p.tool === tool) ?? { title: title ?? tool, tool };
    const known = tool === CLAUDE || readAt >= now - DAY, paid = (said.month_usd === undefined ? its.price_usd : (said.month_usd * 12) / 52) * (said.count ?? its.accounts), used = week.filter((u) => u.tool === tool), got = used.reduce((n, u) => n + u.cost_usd, 0);
    return { id: `plan-${slug(tool)}`, data: JSON.parse(JSON.stringify({
      ...its, ...(!known && { open_usd: undefined }), ...said, ...(paid >= 0 && { paid_usd: Math.round(paid * 100) / 100 }), got_usd: Math.round(got),
      ...(known && paid > 0 && from <= first + DAY / 2 && { earned: Math.round((got / paid) * 10) / 10, ...(used.some((u) => u.unknown) && { earned_at_least: true }) }),
    })) };
  });
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50);
const good = (out) => { if (!out.ok) throw new Error(out.message); };
/** Writes what is new, and takes away what is no more. */
async function keepAll(things, kind, all) {
  for (const { id, data } of all) if (!isDeepStrictEqual(things.get(id)?.data, data)) good(await things.put({ id, kind, data }));
  for (const { id } of things.list(kind)) if (!all.some((a) => a.id === id)) await things.remove(id);
}

/** Worthit's five numbers. Three need what no source of Void's says yet, and say so. */
const NUMBERS = [
  { id: LANDED_COST, title: "Cost of a landed change", unit: "money" },
  { id: LARGE_SHARE, title: "Spent in very long conversations", unit: "share", note: `Very long: for its next answer Claude has to read ${LARGE.toLocaleString("en-US")} tokens or more again, roughly 150,000 words. Counted is what those answers cost, of all that Claude Code cost.` },
  { id: "lead", title: "From the wish to the landed change", unit: "time", why: "link" },
  { id: "checks", title: "Share of that time spent in checks", unit: "share", why: "link" },
  { id: "rounds", title: "Rounds until a change was right", unit: "count", why: "rounds" },
];
const DIGITS = { money: 100, share: 1000 };

/** What becomes of the changes there are, and which to offer now. */
export async function choose(things, known, now) {
  const numbers = numbersOf(known, now), round = (v, unit) => (v === undefined ? v : Math.round(v * DIGITS[unit]) / DIGITS[unit]);
  await keepAll(things, "number", NUMBERS.map(({ id, title, unit, why, note }) => {
    const n = numbers[id] ?? { why };
    return { id: `number-${id}`, data: JSON.parse(JSON.stringify({ title, unit, note, now: round(n.now, unit), before: round(n.before, unit), of: n.of, why: n.why, ready_at: n.ready_at })) };
  }));
  for (const { id, data } of things.list("change")) {
    if (data.state === "dropped" && now - data.ended_at > DAY) { await things.remove(id); continue; } // the log keeps it
    const next = judge(data, known, now);
    if (next) good(await things.change(id, next));
  }
  for (const data of propose(numbers, things.list("change").map((t) => t.data), now)) good(await things.put({ id: `change-${data.lever}-${dayOf(now)}`, kind: "change", data }));
}

const text = { type: "string" };
let work = null, tools = null;
const keepRuns = createKeep({ work: () => work }), keepDays = createDays({ work: () => work, tools: () => tools });

export default {
  id: "history",
  name: "History",
  description: "Remembers the time, cost and numbers of every agent, and how much was done in each project.",
  connect({ stateDir }) {
    tools = createWorthit({ dir: path.join(stateDir, "worthit") });
    work = createWork({ file: path.join(stateDir, "work.json"), ledgers: path.join(os.homedir(), ".local/state/arca-git/repos") });
  },
  kinds: {
    work: {
      label: "Work of a day",
      private: true,
      schema: {
        type: "object",
        required: ["day", "clock_ms", "projects"],
        properties: {
          day: text, as_of: { type: "integer" }, clock_ms: { type: "integer", description: "How long somebody was at work, whoever it was." },
          projects: { type: "array", items: { type: "object", required: ["name", "active_ms", "cost_usd", "runs", "slots"], properties: {
            name: text, tone: { type: "integer", description: "Its place among the colours, which it keeps. Missing for what is no project." }, active_ms: { type: "integer" }, cost_usd: { description: "At the API's list price; null when a price is not known." }, runs: { type: "integer", description: "Agents and sessions that began on this day." },
            slots: { type: "array", description: "Minutes of work in each half hour of the day." }, landed: { type: "integer", description: "Changes with a signed receipt. Missing when the project has no ledger." },
          } } },
          used: { type: "array", description: "What each AI tool did in each project with each model.", items: { type: "object", required: ["tool", "project", "model", "cost_usd"], properties: { tool: text, project: text, model: text, cost_usd: { type: "number" }, written: { type: "integer", description: "Tokens the model wrote." }, unknown: { type: "boolean", description: "Some of it has no list price: the cost is at least so much." } } } },
          kinds: { type: "array", description: "Which model did which kind of work, of Claude Code alone.", items: { type: "object", required: ["kind", "model", "cost_usd"], properties: { kind: text, model: text, cost_usd: { type: "number" }, active_ms: { type: "integer" }, unknown: { type: "boolean" } } } },
        },
      },
    },
    plan: {
      label: "AI plan",
      private: true,
      actions: ["price"],
      schema: { type: "object", required: ["title", "tool"], properties: {
        title: text, tool: text, price_usd: { type: "number", description: "A week of it for one account, by its list price. Missing when no list price is known." }, count: { type: "integer", description: "How many of it the person said they pay for." }, month_usd: { type: "number", description: "What the person said one of it costs in a month." },
        paid_usd: { type: "number", description: "What a week of it costs, all accounts together." }, got_usd: { type: "number", description: "The work of the last seven days, at list prices." }, earned: { type: "number", description: "That work by that price. Missing while seven days are not known." }, earned_at_least: { type: "boolean" }, worth_usd: { type: "number", description: "What a full week of it does, at list prices." }, times: { type: "number", description: "Its worth by its price." }, at_least: { type: "boolean" },
        used_pct: { type: "number", description: "Of the weeks that ended in the last seven days." }, unused_usd: { type: "number" }, open_usd: { type: "number", description: "Left in a week that is not over." }, accounts: { type: "integer" },
      } },
    },
    reading: {
      label: "Reading of the AI tools",
      private: true,
      actions: ["read", "start", "stop"],
      schema: { type: "object", required: ["title", "state"], properties: { title: text, state: { enum: ["off", "reading", "read", "failed"] }, at: { type: "integer", description: "When the other tools were read last." }, claude_at: { type: "integer", description: "When Claude Code was." }, trouble: text } },
    },
    number: {
      label: "Number to choose by",
      private: true,
      schema: { type: "object", required: ["title", "unit"], properties: {
        title: text, note: text, unit: { enum: ["money", "share", "time", "count"] }, now: { type: "number", description: "The last 24 hours." }, before: { type: "number", description: "The seven days before them." }, of: { type: "integer", description: "How many it is made of." },
        why: { enum: ["early", "few", "price", "none", "link", "rounds"], description: "Why it can not be compared yet." }, ready_at: { type: "integer" },
      } },
    },
    change: {
      label: "Change to try",
      private: true,
      actions: ["take", "undo", "leave"], // the owner's press on the report (plugins/charts/report.tsx)
      schema: { type: "object", required: ["lever", "number", "title", "state", "offered_at"], properties: {
        lever: text, number: text, unit: text, title: text, what: text, before: { type: "number" }, now: { type: "number" }, after: { type: "number" }, why: text,
        state: { enum: ["offered", "asked", "on", "kept", "back", "undoing", "undone", "unsure", "dropped"], description: "Who carries it out writes only on, undone or dropped. Void judges it three days after on." },
        offered_at: { type: "integer" }, asked_at: { type: "integer" }, on_at: { type: "integer" }, ends_at: { type: "integer" }, ended_at: { type: "integer" },
      } },
    },
    run: {
      label: "Run",
      private: true,
      schema: {
        type: "object",
        required: ["title", "who", "state", "started_at"],
        properties: {
          title: text, who: { enum: ["agent", "copilot"] }, type: text, task: text, project: text, state: { enum: ["working", "quiet", "done", "failed"] },
          started_at: text, ended_at: text, as_of: { type: "integer", description: "In ms: since when this was true, when it was written later." }, active_ms: { type: "number" }, cost_usd: { description: "At the API's list price; null when a price is not known." },
          numbers: { type: "object" }, results: { type: "object", required: ["ready", "of"] },
          verdicts: { type: "array", description: "What the person said of it when it was finished, oldest first.", items: { type: "object", required: ["happy", "at"], properties: { happy: { type: "boolean" }, at: text } } },
        },
      },
    },
  },
  /** The owner alone decides how their agents work. */
  async act({ name, args = {}, thing, things, now, owner }) {
    if (owner && thing.kind === "plan" && name === "price") {
      const { count, month_usd } = args, forget = count === null && month_usd === null;
      if (!forget && !(Number.isInteger(count) && count >= 1 && count <= 100 && Number.isFinite(month_usd) && month_usd >= 0 && month_usd <= 100_000)) return null;
      keepDays.soon();
      return { count, month_usd };
    }
    if (owner && thing.kind === "reading" && ["start", "stop"].includes(name)) {
      // The choice is a setting like the others. Nothing is fetched before it.
      const out = await things.change("settings", { worthit: { ...things.setting("worthit"), on: name === "start" } });
      if (!out.ok) return null;
      if (name === "start") tools?.ask();
      keepDays.soon();
      return { state: name === "start" ? "reading" : "off" };
    }
    if (owner && thing.kind === "reading" && name === "read" && !["off", "reading"].includes(thing.data.state)) { tools.ask(); keepDays.soon(); return { state: "reading" }; }
    const out = owner && thing.kind === "change" ? press(thing.data, name, now) : null;
    return out && { ...out.data, ...(out.say && { say: out.say }) };
  },
  async keep(ctx) {
    const out = await keepRuns(ctx);
    await keepDays(ctx);
    return out;
  },
};
