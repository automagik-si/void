/**
 * How good is bridge/estimate.mjs on this computer's own records? Each of the newest 30% of finished agents is
 * guessed at 10, 25, 50, 75 and 90 percent of its working time, from the agents that had ended before it began.
 * Prints totals only and writes nothing. `bun bridge/estimate-backtest.mjs [projects folder]`
 */
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GAP_CAP_MS, blank, estimate, finished, fold, kindOf, readLines, recordsIn } from "./estimate.mjs";

const projectsDir = process.argv[2] || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const POINTS = [0.1, 0.25, 0.5, 0.75, 0.9];
const HELD_OUT = 0.3;
const family = (model) => /opus|sonnet|haiku|fable/i.exec(model)?.[0].toLowerCase() || "other";
const STEPS = /"name":"(TodoWrite|TaskCreate|TaskUpdate)"|"file_path":"\/tmp\/void-steps\.md"/;
const started = performance.now();

// ---- The records ----
const agents = [];
let records = 0, withSteps = 0;
for (const { meta, log } of await recordsIn(projectsDir)) {
  try {
    const { agentType, finished: flag } = JSON.parse(await fsp.readFile(meta, "utf8"));
    const s = blank(), line = [], tools = [];
    let steps = false;
    await readLines(log, 0, (text) => {
      const before = s.tools;
      fold(s, text);
      for (let i = before; i < s.tools; i++) tools.push(s.active);
      line.push([s.active, s.last - s.first]);
      steps ||= STEPS.test(text);
    });
    records++;
    const record = { ...s, kind: kindOf(agentType), finished: flag === true, changed: (await fsp.stat(log)).mtimeMs };
    if (!finished(record, Date.now())) continue;
    agents.push({ ...record, line, marks: tools });
    if (steps) withSteps++;
  } catch {}
}
agents.sort((a, b) => a.first - b.first);
const held = agents.slice(Math.floor(agents.length * (1 - HELD_OUT)));

// ---- The ways to guess. Each gives [low, high] still to go, or its words when it gives no numbers. ----
const range = (history, type, elapsed) => {
  const g = estimate(history, { type, elapsed });
  return g?.low_ms == null ? { words: g?.words || "nothing" } : { low: g.low_ms, high: g.high_ms, words: g.words };
};
/** The narrower group, when enough of it lasted this long; else everything. */
const narrow = (past, e, like) => {
  const some = past.filter(like);
  return some.filter((r) => r.active > e).length >= 8 ? some : past;
};
const toolsAt = (r, e) => r.marks.findLastIndex((m) => m <= e) + 1;
const sorted = (past) => past.map((r) => r.active).sort((a, b) => a - b);
const quantile = (values, q) => values[Math.min(values.length - 1, Math.floor(q * values.length))];

const WAYS = {
  "THE GUESS (by kind)": ({ q, past, e }) => range(past, q.kind, e),
  "same, from the clock only": ({ q, past, clock }) => range(past, q.kind, clock),
  "all kinds together": ({ past, e }) => range(past.map((r) => ({ ...r, kind: "" })), "", e),
  "by kind and model": ({ q, past, e }) =>
    range(narrow(past, e, (r) => r.kind === q.kind && family(r.model) === family(q.model)), q.kind, e),
  "by kind and tool calls": ({ q, past, e }) => {
    const n = toolsAt(q, e) + 3;
    const alike = (r) => r.kind === q.kind && (toolsAt(r, e) + 3) / n <= 2 && n / (toolsAt(r, e) + 3) <= 2;
    return range(narrow(past, e, alike), q.kind, e);
  },
  "newest 300 only": ({ q, past, e }) => range(past.slice().sort((a, b) => b.last - a.last).slice(0, 300), q.kind, e),
  "plain median, about +-50%": ({ past, e }) => {
    const rest = Math.max(0, quantile(sorted(past), 0.5) - e);
    return { low: rest / 2, high: rest * 1.5 };
  },
  "plain spread of all": ({ past, e }) => {
    const all = sorted(past);
    return { low: Math.max(0, quantile(all, 0.1) - e), high: Math.max(0, quantile(all, 0.85) - e) };
  },
};

// ---- Asking ----
const rows = Object.fromEntries(Object.keys(WAYS).map((name) => [name, []]));
for (const q of held) {
  const past = agents.filter((r) => r.last < q.first);
  for (const p of POINTS) {
    const e = p * q.active;
    const [active, wall] = q.line.findLast(([a]) => a <= e) || [0, 0];
    // What the clock shows at that moment: every wait so far, and the current silence up to the cap.
    const clock = wall + Math.min(GAP_CAP_MS, e - active);
    const ask = { q, past, e, clock };
    for (const [name, way] of Object.entries(WAYS)) {
      rows[name].push({ p, model: family(q.model), truth: q.active - e, onClock: q.last - q.first - clock, ...way(ask) });
    }
  }
}

// ---- Totals ----
const share = (list, test) => (list.length ? `${Math.round((100 * list.filter(test).length) / list.length)}%` : "-");
const minutes = (ms) => (ms / 60_000).toFixed(ms < 600_000 ? 1 : 0);
const totals = (list, truth = "truth") => {
  const said = list.filter((r) => r.low != null);
  const widths = said.map((r) => r.high - r.low).sort((a, b) => a - b);
  // Width plus ten times the miss: one number that punishes both a lazy wide range and a wrong narrow one.
  const score = said.reduce((sum, r) => sum + r.high - r.low + 10 * Math.max(0, r.low - r[truth], r[truth] - r.high), 0) / said.length;
  return {
    "gave a range": share(list, (r) => r.low != null),
    inside: share(said, (r) => r[truth] >= r.low && r[truth] <= r.high),
    "took longer": share(said, (r) => r[truth] > r.high),
    "took less": share(said, (r) => r[truth] < r.low),
    "median width min": said.length ? minutes(quantile(widths, 0.5)) : "-",
    "score (less is better)": said.length ? minutes(score) : "-",
  };
};
const table = (title, lines) => {
  console.log(`\n${title}`);
  const names = Object.keys(Object.values(lines)[0]);
  const wide = Math.max(...Object.keys(lines).map((k) => k.length));
  console.log(["".padEnd(wide), ...names].join("  "));
  for (const [key, row] of Object.entries(lines)) {
    console.log([key.padEnd(wide), ...names.map((n) => String(row[n]).padStart(n.length))].join("  "));
  }
};

const all = sorted(agents);
const waited = agents.filter((r) => r.last - r.first > 1.2 * r.active);
console.log(`${records} records, ${agents.length} finished; guessed: the newest ${held.length}, at ${POINTS.length} points each.`);
console.log(`Working minutes: 10% ${minutes(quantile(all, 0.1))}, median ${minutes(quantile(all, 0.5))}, 80% ${minutes(quantile(all, 0.8))}, 90% ${minutes(quantile(all, 0.9))}.`);
console.log(`${share(agents, (r) => waited.includes(r))} of agents took over 1.2 times their working time on the clock (waits).`);
console.log(`Old step-counting way: ${withSteps} of ${agents.length} records have steps${withSteps ? " (not measured here)" : ", so there is nothing to measure it on"}.`);

table("Ways to guess", Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, totals(list)])));
const guess = rows["THE GUESS (by kind)"];
table("The guess, by how far the agent was", Object.fromEntries(POINTS.map((p) => [`at ${p * 100}%`, totals(guess.filter((r) => r.p === p))])));
table("The guess, by model", Object.fromEntries([...new Set(guess.map((r) => r.model))].map((m) => [`${m} (${guess.filter((r) => r.model === m).length / POINTS.length})`, totals(guess.filter((r) => r.model === m))])));
table("Held against the time on the clock, waits included", {
  "given working time": totals(guess, "onClock"),
  "given the clock only": totals(rows["same, from the clock only"], "onClock"),
});
const said = (test) => share(guess, (r) => test(r.words));
console.log(`\nWords of the guess: "Too early to say" ${said((w) => w === "Too early to say")}, "Longer than most" with a range ${said((w) => w.startsWith("Longer than most:"))}, without ${said((w) => w === "Longer than most")}.`);
console.log(`Took ${((performance.now() - started) / 1000).toFixed(1)} s.`);
