/**
 * Where Void reads the real things a card names, and how a person would say what it found. A source is asked in the background, once for
 * all cards that name the same thing; a card gets what was read last, with the time, and never something older than it may be. When
 * a source gives nothing, nothing is known: what stood there before is not said again.
 *
 *   kind       fact                                      how it can stand
 *   change     { repo: "owner/name", number }            draft, checking, failing, held, open, ready, merged, closed
 *   release    { repo: "owner/name", version? }          released, waiting
 *   page       { url, has?, lacks? }                     answers, wrong, down
 *   computer   { name } as `hc` calls it                 online, offline
 *   terminal   { name } its `hc` address                 working, resting, asks, error, closed, background, unsaid (it listens, and may work)
 *   task       { id }                                    done, now, waiting, you, next, later, gone
 */
import { execFile } from "node:child_process";
import os from "node:os";
import { askHc } from "../../bridge/computers.mjs";
import { isDone } from "../../web/app/src/queue.ts";
import { createPages, says, Unknown } from "./page.mjs";

const SECOND = 1000, MIN = 60 * SECOND;
const AT_ONCE = 4; // reads at the same time
const REPO = /^[A-Za-z0-9][\w-]*\/(?!\.\.?$)[\w.-]+$/;
export const TERMINAL = /^(?:[\w.-]+\/)?t(?=[a-z]*\d)[0-9a-z]+$/; // an `hc` address: t9w7, mac/t11s4

// ---- GitHub, with the sign-in that `gh` has on this computer, and only to read ----
const HOME = process.env.HOME || os.homedir();
const env = { ...process.env, PATH: `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
const askGh = (args) => new Promise((done, failed) => execFile("gh", args, { env, timeout: 15 * SECOND, maxBuffer: 8 * 1024 * 1024 }, (err, out, bad) => {
  if (!err) return done(out);
  failed(new Unknown(err.code === "ENOENT" ? "GitHub is not set up on this computer" : /could not resolve to a|HTTP 404/i.test(bad) ? "GitHub has nothing there, or does not show it to this Void" : "GitHub did not answer"));
}));
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
/** Of a check that ran again only the last run counts. */
function checksOf(rollup) {
  const last = new Map();
  for (const c of rollup ?? []) {
    const key = `${c.workflowName ?? ""} ${c.name ?? c.context}`, at = c.startedAt ?? "", was = last.get(key);
    if (!was || at >= was.at) last.set(key, { at, is: c.state ? c.state : c.status === "COMPLETED" ? c.conclusion : "PENDING" });
  }
  const all = [...last.values()].map((c) => c.is), runs = all.filter((s) => ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS"].includes(s)).length, passed = all.filter((s) => PASSED.has(s)).length;
  return { all: all.length, runs, failed: all.length - runs - passed };
}
function tellChange({ state, isDraft, mergeStateStatus, reviewDecision, statusCheckRollup, mergedAt, closedAt }) {
  if (state === "MERGED") return { state: "merged", words: "Merged into the project", tone: "good", when: mergedAt };
  if (state === "CLOSED") return { state: "closed", words: "Closed, and not taken in", tone: "bad", when: closedAt };
  const checks = checksOf(statusCheckRollup);
  if (checks.failed) return { state: "failing", words: checks.failed === 1 ? "A check failed" : `${checks.failed} checks failed`, tone: "bad" };
  if (isDraft) return { state: "draft", words: "Still being written" };
  if (checks.runs) return { state: "checking", words: "The checks are running" };
  if (mergeStateStatus === "DIRTY") return { state: "held", words: "It no longer fits the newest version", tone: "wait" };
  if (reviewDecision === "CHANGES_REQUESTED") return { state: "held", words: "Somebody asked for changes", tone: "wait" };
  // Right after it was sent GitHub knows of no check yet, so this is never called ready.
  if (!checks.all) return { state: "open", words: "Open, no checks ran" };
  if (reviewDecision === "REVIEW_REQUIRED") return { state: "held", words: "All checks passed, somebody has to look at it", tone: "wait" };
  if (["CLEAN", "HAS_HOOKS"].includes(mergeStateStatus)) return { state: "ready", words: "Ready, all checks passed", tone: "good" };
  return { state: "held", words: "All checks passed, but it cannot go in yet", tone: "wait" };
}

/** "v1.4.2-rc.1" as { name: "", numbers: [1, 4, 2], rest: "-rc.1" }. `name` stands before, where one project has several releases. */
function versionOf(tag) {
  const [, before, numbers, rest] = /^(.*?)(\d+(?:\.\d+)+|\d+$)((?:[-+].*|[a-z]\w*)?)$/i.exec(String(tag ?? "").trim()) ?? [];
  return numbers === undefined ? null : { name: before.replace(/v$/i, "").replace(/[-_@/ ]+$/, "").toLowerCase(), numbers: numbers.split(".").map(Number), rest };
}
/** Whether `tag` is that version or a later one. One for testing counts only for itself. */
export function reaches(tag, wanted, testing = false) {
  const a = versionOf(tag), b = versionOf(wanted);
  if (!a || !b || a.name !== b.name) return tag === wanted;
  const trial = testing || (a.rest && !a.rest.startsWith("+"));
  for (let i = 0; i < Math.max(a.numbers.length, b.numbers.length); i++) {
    const x = a.numbers[i] ?? 0, y = b.numbers[i] ?? 0;
    if (x !== y) return x > y && !trial;
  }
  return a.rest === b.rest || !trial;
}
const called = (tag) => (/^[0-9a-f]{7,40}$/i.test(tag) && /[a-f]/i.test(tag) ? "" : String(tag).replace(/^v(?=\d)/i, "")); // never the mark of a commit
function tellRelease(all, { version }) {
  const out = all.filter((r) => !r.draft && r.published_at).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  const newest = out.find((r) => !r.prerelease) ?? out[0], named = newest && called(newest.tag_name) && `${called(newest.tag_name)}${newest.prerelease ? " for testing" : ""}`;
  if (version === undefined) return newest ? { state: "released", words: named ? `Version ${named}, released` : "Released", tone: "good", when: newest.published_at } : { state: "waiting", words: "Nothing was released yet" };
  // One that is out for long may not be among those that were read: then a later one says that it is out, but not since when.
  const its = out.find((r) => reaches(r.tag_name, version, r.prerelease)), itself = out.find((r) => reaches(r.tag_name, version, r.prerelease) && reaches(version, r.tag_name));
  return its ? { state: "released", words: "Released", tone: "good", when: itself?.published_at } : { state: "waiting", words: `Not released yet${named ? `. The newest is ${named}` : ""}` };
}

function tellPage(page, { has, lacks }) {
  const { status } = page;
  if ([401, 403, 429].includes(status)) throw new Unknown("the page does not let Void read it");
  if (status === 404 || status === 410) return { state: "down", words: "There is no such page", tone: "bad" };
  if (!status) return { state: "down", words: "It does not answer", tone: "bad" };
  if (status >= 300) return { state: "down", words: "It answers with an error", tone: "bad" };
  const there = has === undefined ? true : says(page, has), gone = lacks === undefined ? false : says(page, lacks);
  if (gone === true) return { state: "wrong", words: `It still says “${lacks}”`, tone: "wait" };
  if (there === false) return { state: "wrong", words: `It does not say “${has}”`, tone: "wait" };
  if (there === null || gone === null) throw new Unknown("the page answers, but Void cannot read its words");
  return { state: "answers", words: has === undefined && lacks === undefined ? "It answers" : "As it should be", tone: "good" };
}

const TASK = { you: "Waits for you", now: "Being worked on", waiting: "Waiting", next: "Comes next", later: "Comes later" };
function tellTask(task, idle) {
  if (!task) return { state: "gone", words: "This card is not here any more" };
  const { data } = task, all = (Array.isArray(data.results) ? data.results : []).filter((r) => r?.text), there = all.filter((r) => r.state === "shown" || r.state === "checked").length;
  if (isDone(data)) return { state: "done", words: "Done", tone: "good" };
  return { state: data.state, words: `${idle?.word ?? TASK[data.state] ?? "Not done yet"}${all.length ? `, ${there} of ${all.length} ready` : ""}` };
}
const SAYS = { working: ["working", "At work", "good"], blocked: ["asks", "Waiting for an answer", "wait"], error: ["error", "Stopped with an error", "bad"],
  // How the bridge tells a listening from work: bridge/at-work.mjs. Only the first is known to be no work.
  listens: ["resting", "Not at work, it only listens"], background: ["background", "Not at work, something still runs in the background"], unsaid: ["unsaid", "It listens, and does not say whether it works"] };

/** The computer a terminal is on, or null for this one. */
export const computerOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

/**
 * What each kind may be waited for: `is`, and how a person says it after its name. `by`: how it can stand for that to be so. One that went
 * further on the same way has been there too.
 */
export const WAITS = {
  change: { ready: ["is ready", "ready", "merged"], merged: ["is merged", "merged"], closed: ["is closed", "closed", "merged"] },
  release: { released: ["is released", "released"] },
  page: { answers: ["is as it should be", "answers"] },
  computer: { online: ["is online", "online"], offline: ["is offline", "offline"] },
  terminal: { working: ["is at work", "working"], resting: ["is no longer at work", "resting", "closed"], closed: ["is closed", "closed"] },
  task: { done: ["is done", "done"] },
};

export function createSources({ gh = askGh, hc = askHc, page = createPages(), now = Date.now } = {}) {
  const readings = new Map(); // key -> { raw | why, at, due, fails, reading, wanted }
  const line = [];
  let running = 0;
  function next() {
    while (running < AT_ONCE && line.length) {
      running++;
      void line.shift()().finally(() => { running--; next(); });
    }
  }
  /** What was read of it last, or null while nothing was. `every(raw)`: ms until it is read again; Infinity: it stays so. */
  function reading(key, read, every) {
    const one = readings.get(key) ?? readings.set(key, { due: 0, fails: 0 }).get(key), t = now();
    one.wanted = t;
    if (!one.reading && t >= one.due) {
      one.reading = true;
      line.push(async () => {
        let got;
        try { got = { raw: await read() }; } catch (err) { got = { why: err instanceof Unknown ? err.message : "it could not be read" }; if (!(err instanceof Unknown)) console.error(`[facts] ${err.message}`); }
        const at = now(), fails = got.why ? one.fails + 1 : 0;
        Object.assign(one, { raw: got.raw, why: got.why, at, fails, reading: false, due: at + every(got.raw) * 2 ** Math.min(fails, 4) }); // one that gives nothing is asked less and less
      });
      next();
    }
    // Nobody looked for long, as while the computer slept: that is not how it is now.
    return one.at === undefined || t > one.due + MIN ? null : one;
  }
  const github = (what) => { if (!REPO.test(what.repo ?? "")) throw new Unknown("the card does not say which project on GitHub"); return what.repo; };
  const KINDS = {
    change(f) {
      const repo = github(f), n = f.number;
      if (!Number.isInteger(n) || n < 1) throw new Unknown("the card does not say which change");
      const fields = "state,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup,mergedAt,closedAt";
      return [reading(`change ${repo.toLowerCase()}#${n}`, async () => JSON.parse(await gh(["pr", "view", String(n), `--repo=${repo}`, `--json=${fields}`])), (raw) => (raw?.state === "MERGED" ? Infinity : raw?.state === "CLOSED" ? 10 * MIN : raw && checksOf(raw.statusCheckRollup).runs ? MIN : 2 * MIN)), tellChange];
    },
    release(f) {
      const repo = github(f);
      return [reading(`release ${repo.toLowerCase()}`, async () => JSON.parse(await gh(["api", "--method=GET", `repos/${repo}/releases?per_page=30`])), () => 5 * MIN), tellRelease];
    },
    page(f) {
      if (typeof f.url !== "string") throw new Unknown("the card does not say which page");
      return [reading(`page ${f.url}`, () => page(f.url), () => 3 * MIN), tellPage];
    },
    computer(f) {
      const all = computers();
      return [all, () => {
        const m = all.raw.find((c) => c.name === f.name);
        if (!m) throw new Unknown("this Void has no computer with that name");
        return m.state === "connected" ? { state: "online", words: "Online", tone: "good" } : { state: "offline", words: "Offline", tone: "bad", since: m.since_ms };
      }];
    },
    terminal(f, { terminals }) {
      if (!TERMINAL.test(f.name ?? "")) throw new Unknown("the card does not say which terminal");
      if (!terminals) throw new Unknown("the terminals do not answer");
      const on = computerOf(f.name), all = on ? computers() : null, t = terminals.find((x) => x.id === f.name);
      return [on ? all : { raw: true, at: now() }, () => {
        // What is known of one on a computer that is away is how it was there last.
        if (on && all.raw.find((c) => c.name === on)?.state !== "connected") throw new Unknown("its computer does not answer");
        const [state, words, tone] = !t ? ["closed", "Closed"] : SAYS[t.stands ?? t.state] ?? ["resting", "Not at work"];
        return { state, words, tone, since: t?.since };
      }];
    },
    task: (f, { things, idle }) => [{ raw: true, at: now() }, () => tellTask(things("task").find((t) => t.id === f.id), idle?.get(f.id))],
  };
  /** The other computers `hc` knows, as a reading of [{ name, state, since_ms }]. */
  const computers = () => reading("computers", async () => {
    const out = await hc(["machine", "ls", "--json"]);
    const all = out.ok && JSON.parse(out.out).machines;
    if (!Array.isArray(all)) throw new Unknown("the other computers cannot be asked now");
    return all;
  }, () => 20 * SECOND);

  function nameOf(f, { things, terminals }) {
    const own = typeof f.label === "string" && f.label.trim(), of = (text) => (typeof text === "string" && text.trim() ? text.trim() : null);
    return own || (f.kind === "change" ? `Change ${f.number ?? ""} in ${of(f.repo)?.split("/")[1] ?? "GitHub"}` : f.kind === "release" ? of(f.repo)?.split("/")[1] : f.kind === "page" ? URL.parse(f.url)?.hostname
      : f.kind === "terminal" ? of(terminals?.find((t) => t.id === f.name)?.title) ?? "A terminal" : f.kind === "task" ? of(things("task").find((t) => t.id === f.id)?.data.title) ?? "A card" : of(f.name)) || "Something";
  }
  const minute = (ms) => new Date(Math.floor(ms / MIN) * MIN).toISOString(); // so that a page is told once a minute that it was read, not each time
  const date = (at) => (at && Number.isFinite(new Date(at).getTime()) ? new Date(at).toISOString() : undefined);
  return {
    computers,
    /** One fact as it is now: { label, state, words, tone?, since?, when?, at? }. `state` is "unknown" when nobody can say. Never throws, and never waits. */
    look(fact, seen) {
      const label = nameOf(fact, seen);
      let at;
      try {
        if (!Object.hasOwn(KINDS, fact.kind)) throw new Unknown("the card does not say what it is");
        const [got, tell] = KINDS[fact.kind](fact, seen);
        if (!got) return { label, state: "unknown", words: "Being looked up" };
        at = minute(got.at);
        if (got.why) throw new Unknown(got.why);
        const { state, words, tone, since, when } = tell(got.raw, fact);
        return { label, state, words, ...(tone && { tone }), ...(date(since) && { since: date(since) }), ...(date(when) && { when: date(when) }), at };
      } catch (err) {
        if (!(err instanceof Unknown)) console.error(`[facts] ${err.message}`);
        return { label, state: "unknown", words: `Not known: ${err instanceof Unknown ? err.message : "it could not be read"}`, ...(at && { at }) };
      }
    },
    /** What no card named for a while is forgotten. */
    tidy() { for (const [key, one] of readings) if (!one.reading && now() - one.wanted > 10 * MIN) readings.delete(key); },
  };
}
