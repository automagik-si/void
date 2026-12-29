/**
 * GitHub, with the sign-in that `gh` has on this computer, and only to read. `github/<owner>/<project>/pull/<n>`, `…/release` and
 * `…/release/<version>` go into one question for all every 30 seconds. `github/api/<path>` is a question each: a few at a time, and the more
 * there are, the more seldom each. GitHub answers 5,000 an hour, and says how many are left: the last fifth is the person's own.
 */
import { execFile } from "node:child_process";

const EVERY = 30_000, AT_ONCE = 40, HOUR = 3_600_000;
const EACH = 60_000, AN_HOUR = 1500, AT_A_TIME = 2, MOST = 200; // of the questions that are one each
const REPO = /^([A-Za-z0-9][\w-]*)\/(?!\.\.?$)([\w.-]+)$/;
const NOTHING = "GitHub has nothing there, or does not show it to this Void";
/** Whether so few are left that Void stops; `reset` in seconds, as GitHub says it. */
const scarce = ({ limit, remaining, reset }) => (Number(remaining) <= Number(limit) / 5 && Number(reset) * 1000 > Date.now() ? Number(reset) * 1000 : 0);
const used = (until) => `Most of what GitHub answers in an hour is used up, so Void asks again in ${Math.max(1, Math.ceil((until - Date.now()) / 60_000))} minutes`;
const gh = (args) => new Promise((done, failed) => execFile("gh", args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, out, bad) => {
  let said = null;
  try { said = JSON.parse(out); } catch { /* it gave no answer */ }
  if (said && (!err || said.data)) return done(said); // of several questions one may have no answer
  failed(err?.code === "ENOENT" ? "GitHub is not set up on this computer" : /HTTP 404/.test(bad) ? NOTHING : "GitHub did not answer");
}));

// ---- What is read, in one question for all ----
const PULL = "title state isDraft mergeStateStatus reviewDecision mergedAt closedAt commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion startedAt checkSuite{workflowRun{workflow{name}}}} ... on StatusContext{context state createdAt}}}}}}}";
const RELEASES = "releases(first:30,orderBy:{field:CREATED_AT,direction:DESC}){nodes{tagName isDraft isPrerelease publishedAt}}";
/** `wants`: ["ada/harbour#12", "ada/harbour"]; without a number, its releases. */
export function question(wants) {
  return `{rateLimit{limit remaining resetAt} ${wants.map((w, i) => {
    const [repo, n] = w.split("#"), [, owner, name] = REPO.exec(repo);
    return `q${i}:repository(owner:"${owner}",name:"${name}"){${n ? `it:pullRequest(number:${Number(n)}){${PULL}}` : RELEASES}}`;
  }).join(" ")}}`;
}

const looking = new Map(); // what is wanted -> who hears it
/** How long until all is read again: a question for 40 of them costs a few of the points. */
const pace = () => Math.max(EVERY, Math.ceil(looking.size / AT_ONCE) * 6000);
let timer = null, reading = false, fails = 0, stopped = 0, news = false; // news: something is wanted that was not in the last question
async function round() {
  timer = null;
  if (reading) return;
  reading = true;
  news = false;
  const wants = [...looking.keys()];
  let bad = false;
  for (let i = 0; i < wants.length; i += AT_ONCE) {
    const some = wants.slice(i, i + AT_ONCE);
    let answer = null, why = NOTHING;
    if (stopped > Date.now()) why = used(stopped);
    else try { answer = (await gh(["api", "graphql", "-f", `query=${question(some)}`])).data; if (answer?.rateLimit) stopped = scarce({ ...answer.rateLimit, reset: Date.parse(answer.rateLimit.resetAt) / 1000 }); } catch (e) { why = e; bad = true; }
    some.forEach((w, k) => { const repo = answer?.[`q${k}`], raw = w.includes("#") ? repo?.it : repo?.releases?.nodes; for (const hear of looking.get(w) ?? []) hear(raw ?? null, why); });
  }
  reading = false;
  fails = bad ? fails + 1 : 0;
  if (looking.size) timer ??= setTimeout(round, news ? 200 : pace() * 2 ** Math.min(fails, 4));
}
function want(what, hear) {
  if (!looking.has(what)) looking.set(what, new Set());
  news = true;
  looking.get(what).add(hear);
  clearTimeout(timer);
  timer = setTimeout(round, 150); // those that come together are asked together
  return () => { looking.get(what)?.delete(hear); if (!looking.get(what)?.size) looking.delete(what); if (!looking.size) { clearTimeout(timer); timer = null; } };
}

// ---- One question each: anything else that GitHub answers ----
const paths = new Map(); // path -> { hears, due: when it is asked, busy }
let busy = 0, wakes = null;
const each = () => Math.max(EACH, (paths.size * HOUR) / AN_HOUR);
function go() {
  clearTimeout(wakes);
  while (busy < AT_A_TIME) {
    const [path, one] = [...paths].filter(([, p]) => !p.busy).sort(([, a], [, b]) => a.due - b.due)[0] ?? [];
    if (!one) return;
    if (one.due > Date.now()) { wakes = setTimeout(go, one.due - Date.now()); return; }
    busy++; one.busy = true;
    void askOne(path, one).finally(() => { busy--; one.busy = false; go(); });
  }
}
/** What `gh api --include` printed: the head of the answer, and the answer. */
export function readAnswer(out) {
  const end = /\r?\n\r?\n/.exec(out), [first, ...lines] = out.slice(0, end?.index ?? 0).split(/\r?\n/), head = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  let value;
  try { value = JSON.parse(out.slice(end.index + end[0].length)); } catch { /* it gave no answer */ }
  return { status: Number(/^HTTP\/\S+ (\d+)/.exec(first)?.[1]), value, limit: head["x-ratelimit-limit"], remaining: head["x-ratelimit-remaining"], reset: head["x-ratelimit-reset"] };
}
async function askOne(path, one) {
  const said = (how, v, more) => { for (const hear of one.hears) hear[how](v, more); }, again = (ms) => { one.due = Date.now() + ms; };
  if (stopped > Date.now()) { again(stopped - Date.now()); return said("lost", used(stopped)); }
  const { err, out } = await new Promise((done) => execFile("gh", ["api", "--include", "--method=GET", path], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => done({ err, out: String(out) })));
  const a = readAnswer(out), until = scarce(a);
  if (until && Number(a.limit) >= 1000) stopped = until; // a small limit is one of its own, as that of a search
  if (a.status === 200 && a.value !== undefined && !err) { one.fails = 0; again(until ? until - Date.now() : each()); return said("tell", a.value, { for: each() * 2 + 60_000 }); }
  one.fails = Math.min((one.fails ?? 0) + 1, 4);
  again(until ? until - Date.now() : each() * 2 ** one.fails);
  said("lost", until ? used(until) : err?.code === "ENOENT" ? "GitHub is not set up on this computer" : a.status === 404 ? NOTHING : "GitHub did not answer");
}
const queue = new Set(); // { path, to, end }: those for which there was no room
function wantOne(path, to) {
  const it = { path, to, end: null };
  let over = false;
  if (!paths.has(path) && paths.size >= MOST) { queue.add(it); to.lost(`Void asks GitHub for at most ${MOST} such things at once`); } else enter(it);
  return () => { if (over) return; over = true; queue.delete(it); it.end?.(); const [next] = queue; if (next && paths.size < MOST) { queue.delete(next); enter(next); } };
}
function enter(it) {
  if (!paths.has(it.path)) paths.set(it.path, { hears: new Set(), due: 0 });
  const one = paths.get(it.path);
  one.hears.add(it.to);
  if (!one.busy) one.due = 0;
  it.end = () => { one.hears.delete(it.to); if (!one.hears.size && paths.get(it.path) === one) paths.delete(it.path); if (!paths.size) clearTimeout(wakes); };
  go();
}

// ---- What it says ----
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]), RUNS = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS"]);
/** Of a check that ran again only the last run counts. */
function checksOf(raw) {
  const last = new Map();
  for (const c of raw.commits?.nodes?.[0]?.commit.statusCheckRollup?.contexts.nodes ?? []) {
    const key = `${c.checkSuite?.workflowRun?.workflow.name ?? ""} ${c.name ?? c.context}`, at = c.startedAt ?? c.createdAt ?? "", was = last.get(key);
    if (!was || at >= was.at) last.set(key, { at, is: c.state ? c.state : c.status === "COMPLETED" ? c.conclusion : "PENDING" });
  }
  const all = [...last.values()].map((c) => c.is), runs = all.filter((s) => RUNS.has(s)).length;
  return { all: all.length, runs, failed: all.length - runs - all.filter((s) => PASSED.has(s)).length };
}
export function toldPull(raw) {
  const { title, state, isDraft, mergeStateStatus, reviewDecision, mergedAt, closedAt } = raw, is = (state, words, tone, more) => ({ state, words, ...(tone && { tone }), title, ...more });
  if (state === "MERGED") return is("merged", "Merged into the project", "good", { when: mergedAt, also: ["ready", "closed"] });
  if (state === "CLOSED") return is("closed", "Closed, and not taken in", "bad", { when: closedAt });
  const checks = checksOf(raw);
  if (checks.failed) return is("failing", checks.failed === 1 ? "A check failed" : `${checks.failed} checks failed`, "bad");
  if (isDraft) return is("draft", "Still being written");
  if (checks.runs) return is("checking", "The checks are running");
  if (mergeStateStatus === "DIRTY") return is("held", "It no longer fits the newest version", "wait");
  if (reviewDecision === "CHANGES_REQUESTED") return is("held", "Somebody asked for changes", "wait");
  // Right after it was sent GitHub knows of no check yet, so this is never called ready.
  if (!checks.all) return is("open", "Open, no checks ran");
  if (reviewDecision === "REVIEW_REQUIRED") return is("held", "All checks passed, somebody has to look at it", "wait");
  if (["CLEAN", "HAS_HOOKS"].includes(mergeStateStatus)) return is("ready", "Ready, all checks passed", "good");
  return is("held", "All checks passed, but it cannot go in yet", "wait");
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
export function toldRelease(all, version) {
  const out = all.filter((r) => !r.isDraft && r.publishedAt).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const newest = out.find((r) => !r.isPrerelease) ?? out[0], named = newest && called(newest.tagName) && `${called(newest.tagName)}${newest.isPrerelease ? " for testing" : ""}`;
  if (version === undefined) return newest ? { state: "released", words: named ? `Version ${named}, released` : "Released", tone: "good", when: newest.publishedAt, ...(named && { version: called(newest.tagName) }) } : { state: "waiting", words: "Nothing was released yet" };
  // One that is out for long may not be among those that were read: then a later one says that it is out, but not since when.
  const its = out.find((r) => reaches(r.tagName, version, r.isPrerelease)), itself = out.find((r) => reaches(r.tagName, version, r.isPrerelease) && reaches(version, r.tagName));
  return its ? { state: "released", words: "Released", tone: "good", ...(itself && { when: itself.publishedAt }) } : { state: "waiting", words: `Not released yet${named ? `. The newest is ${named}` : ""}` };
}

export default function ({ ask, tell, lost }) {
  const path = /^api\/(\w[\w./?=&%-]*)$/.exec(ask)?.[1];
  if (path && !path.split(/[/?]/).includes("..")) return wantOne(path, { tell, lost });
  const [, repo, what, which] = /^([^/]+\/[^/]+)\/(pull|release)(?:\/(.+))?$/.exec(ask) ?? [];
  if (!repo || !REPO.test(repo) || (what === "pull" && !/^[1-9]\d{0,8}$/.test(which ?? ""))) return lost("The name does not say which change or release on GitHub");
  let stop = () => {};
  if (what === "release") stop = want(repo.toLowerCase(), (raw, why) => (raw ? tell(toldRelease(raw, which), { for: pace() * 2 + 40_000 }) : lost(why)));
  else stop = want(`${repo.toLowerCase()}#${which}`, (raw, why) => {
    if (!raw) return lost(why);
    const now = toldPull(raw);
    tell(now, { for: now.state === "merged" ? Infinity : pace() * 2 + 40_000 });
    if (now.state === "merged") stop(); // it stays so, and nobody asks again
  });
  return () => stop();
}
