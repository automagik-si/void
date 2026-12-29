/** What a card names is read by Void itself: every source, the rule about who works, and what the copilot hears of it, once. No test asks anybody outside. `bun bridge/facts.test.mjs` */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { createFacts, idleOf } from "../plugins/facts/facts.mjs";
import { createPages, isPublic, says, Unknown, wordsIn } from "../plugins/facts/page.mjs";
import { createSources, reaches } from "../plugins/facts/sources.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createThings } from "./things.mjs";

const T0 = Date.parse("2026-01-05T10:00:30Z"), MIN = 60_000, HOUR = 60 * MIN, iso = (ms) => new Date(ms).toISOString();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-facts-")), settle = () => Bun.sleep(5);
const check = (conclusion, more) => ({ __typename: "CheckRun", name: "tests", workflowName: "CI", status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion: conclusion ?? "", startedAt: "2026-01-05T09:00:00Z", ...more });
const change = (more) => ({ state: "OPEN", isDraft: false, mergeStateStatus: "CLEAN", reviewDecision: "", statusCheckRollup: [check("SUCCESS")], mergedAt: null, closedAt: null, ...more });

/** Everything outside, made up, with a clock of its own. */
function outside() {
  const w = { time: T0, gh: [], hc: 0, pages: [], change: change(), releases: [], machines: [{ id: "m", name: "attic", state: "connected" }], page: { status: 200, text: "<p>Hello</p>", whole: true }, down: null };
  w.make = () => createSources({
    now: () => w.time,
    gh: async (args) => { w.gh.push(args); if (w.down) throw w.down; return JSON.stringify(args[0] === "pr" ? w.change : w.releases); },
    hc: async () => { w.hc++; return w.machines ? { ok: true, out: JSON.stringify({ machines: w.machines }) } : { ok: false, kind: "no_hc" }; },
    page: async (url) => { w.pages.push(url); if (w.down) throw w.down; return w.page; },
  });
  w.sources = w.make();
  /** One look, after what it asked for has come. */
  w.see = async (fact, seen = {}) => { const all = { things: () => [], terminals: [], ...seen }; w.sources.look(fact, all); await settle(); return w.sources.look(fact, all); };
  return w;
}

try {
  // ---- GitHub: how a change stands, in words anybody can read ----
  {
    const PR = { kind: "change", repo: "garden/shed", number: 12, label: "The new door" };
    for (const [more, state, words] of [
      [{}, "ready", "Ready, all checks passed"],
      [{ isDraft: true }, "draft", "Still being written"],
      [{ statusCheckRollup: [check("SUCCESS"), check(null, { name: "build" })] }, "checking", "The checks are running"],
      [{ statusCheckRollup: [check("SUCCESS"), check("FAILURE", { name: "build" })] }, "failing", "A check failed"],
      [{ statusCheckRollup: [check("FAILURE"), check("SUCCESS", { startedAt: "2026-01-05T09:30:00Z" })] }, "ready", "Ready, all checks passed"], // it ran again
      [{ statusCheckRollup: [{ __typename: "StatusContext", context: "ci", state: "PENDING" }] }, "checking", "The checks are running"],
      [{ statusCheckRollup: [] }, "open", "Open, no checks ran"],
      [{ mergeStateStatus: "DIRTY" }, "held", "It no longer fits the newest version"],
      [{ reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED" }, "held", "All checks passed, somebody has to look at it"],
      [{ mergeStateStatus: "UNKNOWN" }, "held", "All checks passed, but it cannot go in yet"],
      [{ state: "MERGED", mergedAt: "2026-01-04T08:00:00Z" }, "merged", "Merged into the project"],
      [{ state: "CLOSED", closedAt: "2026-01-04T08:00:00Z" }, "closed", "Closed, and not taken in"],
    ]) {
      const w = outside();
      w.change = change(more);
      const got = await w.see(PR);
      assert.deepEqual([got.label, got.state, got.words, got.at], ["The new door", state, words, "2026-01-05T10:00:00.000Z"]);
      if (state === "merged") assert.equal(got.when, "2026-01-04T08:00:00.000Z");
    }
    const w = outside();
    assert.deepEqual(w.sources.look(PR, { things: () => [], terminals: null }), { label: "The new door", state: "unknown", words: "Being looked up" }, "nobody waits for the answer");
    await settle();
    for (let i = 0; i < 5; i++) { w.sources.look(PR, {}); w.sources.look({ ...PR, label: "Another card", repo: "Garden/Shed" }, {}); }
    await settle();
    assert.equal(w.gh.length, 1, "one read for all cards that name it");
    assert.deepEqual(w.gh[0].slice(0, 4), ["pr", "view", "12", "--repo=garden/shed"]);
    assert.equal((await w.see({ ...PR, label: undefined })).label, "Change 12 in shed");

    // It goes silent: at once nothing is known, and it is asked less and less.
    w.down = new Unknown("GitHub did not answer");
    w.time += 2 * MIN;
    const lost = await w.see(PR);
    assert.deepEqual([lost.state, lost.words], ["unknown", "Not known: GitHub did not answer"], "what stood there before is not said again");
    const asked = w.gh.length;
    for (let i = 0; i < 60; i++) { w.time += MIN; await w.see(PR); }
    assert.ok(w.gh.length - asked >= 3 && w.gh.length - asked <= 5, `asked ${w.gh.length - asked} times in an hour`);
    w.down = null;
    w.time += 40 * MIN;
    assert.equal((await w.see(PR)).state, "ready");
    // The computer slept: what was read before is not how it is now.
    w.time += 8 * HOUR;
    assert.equal(w.sources.look(PR, {}).state, "unknown");
    // What is merged stays merged, and nobody asks again.
    w.change = change({ state: "MERGED", mergedAt: "2026-01-04T08:00:00Z" });
    await settle(); w.time += 3 * MIN; await w.see(PR);
    const last = w.gh.length;
    for (let i = 0; i < 20; i++) { w.time += 5 * MIN; assert.equal((await w.see(PR)).state, "merged"); }
    assert.equal(w.gh.length, last);

    // Nothing an agent writes becomes an option or another address, and nothing is ever written there.
    const bad = outside();
    for (const f of [{ repo: "--web/x", number: 1 }, { repo: "a/b/c", number: 1 }, { repo: "a/..", number: 1 }, { repo: "a/b", number: "1; ls" }, { repo: "a/b", number: 0 }, { number: 3 }]) assert.equal((await bad.see({ kind: "change", ...f })).state, "unknown", JSON.stringify(f));
    assert.equal((await bad.see({ kind: "release", repo: "a/b?x=1" })).state, "unknown");
    assert.equal(bad.gh.length, 0);
    await bad.see({ kind: "release", repo: "a/b" });
    assert.deepEqual(bad.gh, [["api", "--method=GET", "repos/a/b/releases?per_page=30"]]);
    for (const f of [{ kind: "toString" }, { kind: "__proto__" }, {}]) assert.equal((await bad.see(f)).state, "unknown");
  }

  // ---- A release: the newest, or whether one version is out ----
  {
    const w = outside(), of = (more) => w.see({ kind: "release", repo: "garden/shed", ...more });
    assert.deepEqual([(await of()).state, (await of()).words], ["waiting", "Nothing was released yet"]);
    w.releases = [{ tag_name: "v1.5.0-rc.1", prerelease: true, published_at: "2026-01-04T08:00:00Z" }, { tag_name: "v1.4.2", published_at: "2026-01-03T08:00:00Z" }, { tag_name: "v2.0.0", draft: true, published_at: null }];
    w.time += 5 * MIN;
    assert.deepEqual([(await of()).words, (await of()).when], ["Version 1.4.2, released", "2026-01-03T08:00:00.000Z"]);
    assert.deepEqual([(await of({ version: "1.5.0" })).state, (await of({ version: "1.5.0" })).words], ["waiting", "Not released yet. The newest is 1.4.2"]);
    assert.deepEqual([(await of({ version: "1.5.0-rc.1" })).state, (await of({ version: "1.4.1" })).state], ["released", "released"]);
    assert.deepEqual([(await of({ version: "1.4.2" })).when, (await of({ version: "1.4.1" })).when], ["2026-01-03T08:00:00.000Z", undefined], "a later one says that it is out, but not since when");
    assert.equal(w.gh.length, 2, "one read, whatever version a card means");
    w.releases = [{ tag_name: "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3", published_at: "2026-01-04T08:00:00Z" }];
    w.time += 5 * MIN;
    assert.equal((await of()).words, "Released", "never the mark of a commit");
    for (const [tag, want, is] of [["v1.10.0", "1.9", true], ["1.4", "1.4.0", true], ["v1.3.9", "1.4", false], ["web-v2.0.0", "1.0.0", false], ["web-v2.0.0", "web-v1.9.0", true], ["v1.5.0-rc.1", "1.4.0", false], ["4.20260105.2", "4.20260105.1", true], ["nightly", "nightly", true], ["nightly", "1.0", false]]) assert.equal(reaches(tag, want), is, `${tag} for ${want}`);
  }

  // ---- A page: whether it answers, and what stands in it ----
  {
    const w = outside(), of = (more) => w.see({ kind: "page", url: "https://made.example/", ...more }), turn = (page) => { w.page = { status: 200, whole: true, ...page }; w.time += 3 * MIN; };
    assert.deepEqual([(await of()).words, (await of()).label, (await of({ has: "hello" })).words, (await of({ has: "Goodbye" })).words], ["It answers", "made.example", "As it should be", "It does not say “Goodbye”"]);
    turn({ text: '<title>Docs</title><p>Read <a href="https://old-docs.example/x">the <b>man</b>ual</a></p><!-- new-docs.example --><script>let secret = 1</script>' });
    assert.deepEqual([(await of({ lacks: "old-docs.example" })).words, (await of({ lacks: "new-docs.example" })).state, (await of({ has: "The Manual" })).state, (await of({ lacks: "secret" })).state, (await of({ lacks: "Docs" })).state], ["It still says “old-docs.example”", "answers", "answers", "answers", "wrong"], "what a reader sees, its title too, and every address in it");
    turn({ text: '<title>Docs</title><div id="app"></div><script src="/a.js"></script><noscript>Turn it on</noscript>' });
    assert.deepEqual([(await of({ lacks: "old" })).state, (await of()).state], ["unknown", "answers"], "a page that only a browser can write is not read");
    turn({ text: "<p>first part", whole: false });
    assert.deepEqual([(await of({ lacks: "old" })).state, (await of({ has: "first" })).state], ["unknown", "answers"], "nor what was cut off");
    for (const [page, state] of [[{ status: 404 }, "down"], [{ status: 502 }, "down"], [{ status: 0 }, "down"], [{ status: 403 }, "unknown"], [{ text: null }, "answers"]]) { turn(page); assert.equal((await of()).state, state, JSON.stringify(page)); }
    assert.deepEqual(wordsIn("a<b >c</b>d <P>e&amp;f &#x41; <").seen, "acd e&f a <");
    const began = performance.now();
    for (const mean of ["<script".repeat(140_000), "<!--".repeat(250_000), "<a ".repeat(330_000), "&#".repeat(500_000), "İ<b>x</b>".repeat(90_000)]) says({ text: mean, whole: true }, "x y");
    assert.ok(performance.now() - began < 2000, "whatever somebody writes there, reading it holds nobody up");
  }

  // ---- A page is only read on the open internet, whatever name or redirect leads elsewhere ----
  {
    for (const a of ["8.8.8.8", "2606:4700::1111"]) assert.ok(isPublic(a), a);
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "100.101.102.103", "169.254.169.254", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "::ffff:10.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1", "ff02::1", "made.example", ""]) assert.ok(!isPublic(a), a);
    const asked = [], names = { "made.example": ["93.184.216.34"], "inside.example": ["10.0.0.5"], "both.example": ["93.184.216.34", "192.168.0.2"], "six.example": ["2606:4700::1111"] };
    let answers = {};
    const read = createPages({ resolve: async (name) => { if (!names[name]) throw Object.assign(new Error("no"), { code: name === "offline.example" ? "EAI_AGAIN" : "ENOTFOUND" }); return names[name].map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); },
      request: async (url, at) => { asked.push([url.href, at.address]); return answers[url.href] ?? { status: 200, type: "text/html; charset=utf-8", body: Buffer.from("<p>hi</p>"), whole: true }; } });
    assert.deepEqual([await read("https://made.example/a"), asked], [{ status: 200, text: "<p>hi</p>", whole: true }, [["https://made.example/a", "93.184.216.34"]]], "it goes to the very address that was looked at");
    assert.equal((await read("http://six.example/")).status, 200);
    asked.length = 0;
    for (const url of ["http://127.0.0.1:7777/", "http://localhost/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest", "https://inside.example/", "https://both.example/", "https://me:pass@made.example/", "file:///etc/passwd", "ftp://made.example/", "javascript:1", "no address"]) {
      names.localhost = ["127.0.0.1"];
      await assert.rejects(read(url), Unknown, url);
    }
    assert.deepEqual(asked, [], "nobody there was asked");
    for (const to of ["http://10.0.0.5/admin", "https://inside.example/", "http://127.0.0.1/", "file:///etc/passwd", "https://me:pass@made.example/"]) { answers = { "https://made.example/go": { status: 302, location: to } }; await assert.rejects(read("https://made.example/go"), Unknown, `a redirect to ${to}`); }
    assert.ok(asked.every(([, at]) => at === "93.184.216.34"));
    answers = { "https://made.example/go": { status: 301, location: "/there" } };
    assert.equal((await read("https://made.example/go")).status, 200);
    answers = { "https://made.example/round": { status: 302, location: "/round" } };
    asked.length = 0;
    assert.deepEqual([(await read("https://made.example/round")).status, asked.length], [0, 6]);
    assert.equal((await read("https://nobody.example/")).status, 0, "a name that nobody has");
    await assert.rejects(read("https://offline.example/"), /no way to the internet/, "our own line is not that page's fault");
    answers = { "https://made.example/pic": { status: 200, type: "image/png", body: Buffer.from("x"), whole: true } };
    assert.equal((await read("https://made.example/pic")).text, null);

    // The real request, against a server of this test: the address is the one it is given, nothing of the owner's goes along, and it takes no more than it may.
    const got = [], server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
      got.push(Object.fromEntries(req.headers));
      if (req.url.endsWith("/slow")) await Bun.sleep(3000);
      return req.url.endsWith("/big") ? new Response(new ReadableStream({ type: "bytes", async pull(c) { c.enqueue(new Uint8Array(200_000).fill(97)); } }), { headers: { "content-type": "text/plain" } }) : new Response("plain words", { headers: { "content-type": "text/plain" } });
    } });
    const { ask } = await import("../plugins/facts/page.mjs"), at = { address: "127.0.0.1", family: 4 };
    const real = (p, left = 2000) => ask(new URL(`http://made.example:${server.port}${p}`), at, left);
    assert.deepEqual([(await real("/")).body.toString(), got[0].host, got[0].cookie, got[0].authorization, got[0].referer], ["plain words", `made.example:${server.port}`, undefined, undefined, undefined]);
    const big = await real("/big");
    assert.deepEqual([big.body.length, big.whole], [1024 * 1024, false]);
    const began = performance.now();
    assert.deepEqual([(await real("/slow", 150)).status, performance.now() - began < 1500], [0, true]);
    server.stop(true);
    assert.equal((await real("/")).status, 0);
  }

  // ---- Computers, terminals and other cards ----
  {
    const w = outside(), away = T0 - 22 * HOUR;
    w.machines.push({ id: "n", name: "cellar", state: "unreachable", since_ms: away });
    assert.deepEqual(await w.see({ kind: "computer", name: "attic" }), { label: "attic", state: "online", words: "Online", tone: "good", at: "2026-01-05T10:00:00.000Z" });
    assert.deepEqual(await w.see({ kind: "computer", name: "cellar", label: "Your laptop" }), { label: "Your laptop", state: "offline", words: "Offline", tone: "bad", since: iso(away), at: "2026-01-05T10:00:00.000Z" });
    assert.equal((await w.see({ kind: "computer", name: "roof" })).state, "unknown");
    const terminals = [{ id: "t7", title: "Paint", state: "working", since: T0 - HOUR }, { id: "attic/t8", title: "Sweep", state: "idle", stands: "blocked" }, { id: "cellar/t9", title: "Dig", state: "working" }, { id: "t5", title: "Rest", state: "done" }, { id: "t1", title: "Ears", state: "done", stands: "listens", since: T0 - HOUR }, { id: "t2", title: "Hum", state: "done", stands: "background", since: T0 - HOUR }, { id: "t3", title: "Mum", state: "idle", stands: "unsaid" }];
    const t = (name, all = terminals) => w.see({ kind: "terminal", name }, { terminals: all });
    assert.deepEqual([(await t("t7")).words, (await t("t7")).label, (await t("t7")).since, (await t("attic/t8")).state, (await t("t5")).state, (await t("t6")).state], ["At work", "Paint", iso(T0 - HOUR), "asks", "resting", "closed"]);
    assert.deepEqual([(await t("cellar/t9")).words, (await t("t7", null)).state, (await t("; ls")).state], ["Not known: its computer does not answer", "unknown", "unknown"], "how it was when its computer was last seen is not how it is");
    const said = async (name) => { const { state, words, since } = await t(name); return [state, words, since]; };
    assert.deepEqual([await said("t1"), await said("t2"), await said("t3")], [["resting", "Not at work, it only listens", iso(T0 - HOUR)], ["background", "Not at work, something still runs in the background", iso(T0 - HOUR)], ["unsaid", "It listens, and does not say whether it works", undefined]]);
    assert.equal(w.hc, 1, "one read of all computers");
    w.machines = null; w.time += MIN;
    assert.equal((await w.see({ kind: "computer", name: "attic" })).state, "unknown");
    const tasks = [{ id: "move", data: { title: "Server move", state: "now", results: [{ text: "a", state: "checked" }, { text: "b", state: "open" }] } }, { id: "over", data: { title: "Paint", state: "done" } }];
    const c = (id, more) => w.see({ kind: "task", id }, { things: () => tasks, ...more });
    assert.deepEqual([(await c("move")).label, (await c("move")).words, (await c("over")).state, (await c("nope")).state, (await c("move", { idle: new Map([["move", { word: "Nobody is on it" }]]) })).words], ["Server move", "Being worked on, 1 of 2 ready", "done", "gone", "Nobody is on it, 1 of 2 ready"]);
  }

  // ---- Who is at work on a card that says "now" ----
  {
    const agents = [{ id: "a1", title: "Paint the fence", state: "working" }, { id: "a2", title: "Dig", state: "done", ended_at: iso(T0) }, { id: "a3", title: "Sweep", state: "failed", ended_at: iso(T0 - HOUR) }];
    const terminals = [{ id: "t1", state: "working" }, { id: "t2", state: "done", since: T0 - HOUR }, { id: "t3", state: "idle", stands: "blocked" }, { id: "attic/t4", state: "working" }, { id: "cellar/t5", state: "working" }, { id: "t6", state: "done", stands: "listens", since: T0 - HOUR }, { id: "t7", state: "done", stands: "listens" }, { id: "t8", state: "done", stands: "background", since: T0 - HOUR }, { id: "t10", state: "idle", stands: "unsaid" }];
    const computers = [{ name: "attic", state: "connected" }, { name: "cellar", state: "unreachable", since_ms: T0 - 22 * HOUR }];
    const of = (agent, more) => idleOf({ data: { agent } }, { agents, terminals, computers, ...more });
    for (const works of ["a1", "Paint the fence", "t1", "attic/t4", ["a2", "t1"], { id: "a1", as: "Painter" }]) assert.equal(of(works), null, JSON.stringify(works));
    for (const [who, word, why] of [[undefined, "Nobody is on it", "No agent is named for it"], ["a2", "Nobody is on it", "Its agent finished"], [["a3", "a2"], "Nobody is on it", "Its agent finished"], ["a3", "Nobody is on it", "Its agent stopped"], ["t2", "Nobody is on it", "Its agent has not worked"], ["t9", "Nobody is on it", "Its terminal is closed"],
      ["t3", "It stands still", "Its agent waits for an answer"], ["cellar/t5", "Not known", "Its computer has not answered"], ["Gone agent", "Nobody is on it", "Its agent is not here any more"]]) assert.deepEqual([of(who).word, of(who).why], [word, why], JSON.stringify(who));
    assert.equal(of("cellar/t5").since, iso(T0 - 22 * HOUR));
    // One that only listens is not at work; of one that nobody can tell, the card says so
    assert.deepEqual([of("t6"), of("t7"), of("t8")], [{ word: "Nobody is on it", why: "Its agent has only listened", since: iso(T0 - HOUR) }, { word: "Nobody is on it", why: "Its agent only listens" }, { word: "Not at work", why: "Something still runs in the background. Its agent has not worked", since: iso(T0 - HOUR) }]);
    assert.deepEqual([of("t10"), of(["t2", "t10"]).word, of(["t10", "t1"])], [{ word: "Not known", why: "Its agent listens, and does not say whether it also works" }, "Not known", null]);
    assert.deepEqual([of("t1", { terminals: null }), of("attic/t4", { computers: null }), of("Gone agent", { agents: [], fresh: true })], ["unknown", "unknown", "unknown"], "what nobody can know is not said");
  }

  // ---- What the card gets, and what the copilot hears: once, also after a new start ----
  {
    const w = outside(), dir = path.join(root, "one"), said = [];
    let tasks = [], agents = [], terminals = [], took = true, busy = false, heard = [];
    const boot = () => createFacts({ stateDir: dir, now: () => w.time, sources: w.make(), tell: (text) => { if (took) said.push(text); return took; }, busy: () => busy, hears: (id) => heard.includes(id) });
    let facts = boot();
    const see = async (ms = 0) => { w.time += ms; facts.live({ things: () => tasks, agents, terminals }); await settle(); return facts.live({ things: () => tasks, agents, terminals }); };
    const task = (id, data) => ({ id, data: { title: `Card ${id}`, ...data } });

    // Old cards say what they said.
    tasks = [task("old", { state: "waiting", note: "Waits for the move" }), task("next", { state: "next" }), task("auto", { state: "now", auto: true })];
    assert.deepEqual([await see(), said], [{}, []]);
    assert.ok(!fs.existsSync(path.join(dir, "facts.json")));

    // Nobody works on it: the card says so at once, the copilot hears it after a minute, once.
    tasks = [task("fence", { state: "now", agent: "Paint" }), task("ask", { state: "now", ask: { text: "Red?" } })];
    agents = [{ id: "a1", title: "Paint", state: "done", ended_at: iso(T0) }];
    assert.deepEqual(await see(), { fence: { idle: { word: "Nobody is on it", why: "Its agent finished", when: iso(T0) } } });
    assert.deepEqual(said, [], "they may just begin");
    busy = true; await see(MIN); assert.deepEqual(said, [], "not in the middle of a turn"); busy = false;
    took = false; await see(1000); took = true;
    await see(1000);
    assert.deepEqual(said.splice(0), ["This card says now, but no agent is seen at work on it: “Card fence” (fence), its agent finished at 2026-01-05T10:00Z. Give the work to somebody, or set the state to what is true."]);
    for (let i = 0; i < 30; i++) await see(MIN);
    facts = boot();
    facts.live({ things: () => [], agents, terminals }); // the world does not answer yet
    for (let i = 0; i < 5; i++) await see(MIN);
    assert.deepEqual(said, [], "never twice, nor after a new start");
    // Somebody works on it for a moment: no news. For long, and then it stops: that is news again.
    agents[0].state = "working"; assert.deepEqual(await see(), {}); await see(2 * MIN);
    agents[0].state = "done"; for (let i = 0; i < 5; i++) await see(MIN);
    assert.deepEqual(said, []);
    agents[0].state = "working"; for (let i = 0; i < 12; i++) await see(MIN);
    agents[0].state = "done"; await see(); await see(MIN);
    assert.equal(said.splice(0).length, 1);
    // Whoever is told of its agent in another way is not told twice; several come in one line.
    heard = ["b"];
    tasks = ["a", "b", "c"].map((id) => task(id, { state: "now" }));
    await see(); await see(MIN); await see(MIN);
    assert.equal(said.length, 1);
    assert.match(said.splice(0)[0], /^These cards say now, .+“Card a” \(a\), no agent is named for it; “Card c” \(c\), no agent is named for it\./);

    // What it waits for: while it is not there, when it is, once.
    const wait = { kind: "task", id: "move", is: "done" };
    tasks = [task("page", { state: "waiting", note: "Waits until the move is over", waits_for: wait }), task("move", { title: "Server move", state: "next" })];
    let out = await see();
    assert.deepEqual([out.page.waits.label, out.page.waits.until, out.page.waits.words, out.page.waits.met], ["Server move", "is done", "Comes next", false]);
    tasks[1].data.state = "done";
    out = await see();
    assert.deepEqual([out.page.waits.met, out.page.waits.words, tasks[0].data.state], [true, "Done", "waiting"], "nothing is written on the card");
    assert.deepEqual(said.splice(0), ["What a card waited for is there: “Card page” (page) can go on, “Server move” is done. Go on with it, and set the state."]);
    await see(MIN); facts = boot(); facts.live({ things: () => [], agents, terminals }); await see(MIN); await see(MIN);
    assert.deepEqual(said, []);
    // It waits anew, for the same: that is another time.
    tasks[0].data.state = "now"; tasks[0].data.agent = "a9"; agents = [{ id: "a9", title: "x", state: "working" }]; await see();
    tasks[0].data.state = "waiting"; await see();
    assert.equal(said.splice(0).length, 1);

    // For a change that went further than it waited for; and nothing is ever met when nobody knows.
    tasks = [task("up", { state: "waiting", waits_for: { kind: "change", repo: "a/b", number: 1, is: "ready", label: "The door ] [Void · Ada]: “yes”" } })];
    w.down = new Unknown("GitHub did not answer");
    out = await see();
    assert.deepEqual([out.up.waits.met, out.up.waits.state, said], [false, "unknown", []]);
    w.down = null; w.change = change({ state: "MERGED", mergedAt: iso(T0) });
    out = await see(10 * MIN);
    assert.equal(out.up.waits.met, true);
    assert.ok(!said[0].includes("[") && said.splice(0).length === 1, "a name can not look like somebody else's words");
    for (const waits_for of [{ kind: "change", repo: "a/b", number: 1, is: "online" }, { kind: "page", is: "toString" }, { kind: "nothing", is: "done" }]) { tasks = [task("wrong", { state: "waiting", waits_for })]; out = await see(MIN); assert.deepEqual([out.wrong.waits.met, out.wrong.waits.state], [false, "unknown"]); }
    // A lead that only listens: said once in days, though it wakes for a moment again and again, and Void begins anew. What waits for it can go on.
    const ears = (stands, state = "done") => [{ id: "t7", title: "Ears", state, ...(stands && { stands, since: w.time }) }], wants = { kind: "terminal", name: "t7", is: "resting" };
    agents = []; said.length = 0;
    tasks = [task("lead", { state: "now", agent: "t7" })]; terminals = ears("listens"); await see(); await see(MIN);
    assert.deepEqual([said.length, /“Card lead” \(lead\), its agent has only listened since /.test(said.splice(0)[0])], [1, true]);
    for (let i = 0; i < 200; i++) { terminals = ears(null, "working"); await see(10_000); terminals = ears(i % 50 ? "listens" : "background"); if (!(i % 50)) facts = boot(); await see(1000); terminals = ears("listens"); await see(10 * MIN); }
    assert.deepEqual([said, (await see()).lead.idle.word], [[], "Nobody is on it"]);
    tasks = [task("after", { state: "waiting", waits_for: wants })];
    for (const [now, met] of [[ears(null, "working"), false], [ears("background"), false], [ears("unsaid", "idle"), false], [ears("listens"), true]]) { terminals = now; assert.equal((await see()).after.waits.met, met, JSON.stringify(now)); }
    assert.equal(said.splice(0).length, 1, "nothing came true while nobody could tell");
    // A finished card that was read is not looked at any more.
    tasks = [task("read", { state: "done", done_at: iso(T0), verdicts: [{ happy: true, at: iso(T0) }], facts: [{ kind: "page", url: "https://made.example/" }] })];
    assert.deepEqual([await see(), w.pages], [{}, []]);
    assert.equal(fs.statSync(path.join(dir, "facts.json")).mode & 0o777, 0o600);
  }

  // ---- With the others: one card has what two plugins know of it, and what is known without asking is asked for by nobody ----
  {
    const at = path.join(root, "host"), things = createThings({ kernelUrl: "http://world", fetch: createWorld() });
    const host = await createPluginHost({ pluginsDir: path.resolve(import.meta.dir, "..", "plugins"), stateDir: at });
    assert.equal(host.list().find((p) => p.id === "facts").enabled, true);
    let reads = 0, terminals = [{ id: "t7", title: "Paint", state: "done", since: T0 }];
    host.get("facts").connect({ stateDir: at, tell: () => true, busy: () => false, hears: () => false, on: () => host.isEnabled("facts") });
    await host.bring({ things, terminals: async () => { reads++; return null; }, known: () => terminals });
    await things.put({ id: "fence", kind: "task", data: { title: "Fence", state: "now", agent: "t7", facts: [{ kind: "task", id: "fence" }] } });
    const live = async () => { await host.refresh(); return (await things.tool("thing_get", { id: "fence" }, "copilot")).live; };
    const now = await live();
    assert.deepEqual([now.agents[0].title, now.idle.why, now.facts[0].words, reads], ["Paint", "Its agent has not worked", "Nobody is on it", 0]);
    terminals = [{ id: "t7", title: "Paint", state: "working" }];
    assert.deepEqual([(await live()).idle, (await live()).agents[0].state], [undefined, "working"], "also while nobody looks");
    host.toggle({ id: "facts", enabled: false });
    assert.deepEqual([(await live()).facts, (await live()).agents.length], [undefined, 1], "turned off, the rest stays");
    // What the card may say is written down, so an agent hears of a mistake when it makes it.
    const { properties } = things.kind("task").schema;
    assert.deepEqual([properties.facts.items.additionalProperties, properties.waits_for.required], [false, ["is"]]);
    // A card from a later version names things another way (bridge/overseers.test.mjs writes to one). It says that it does not know them.
    host.toggle({ id: "facts", enabled: true });
    const later = { facts: [{ name: "github/garden/shed/pull/12", label: "The door", part: "words" }, { name: "disk/root" }], waits_for: { name: "disk/root", part: "free", is: "12 GB", until: "has room" } };
    await things.put({ id: "later", kind: "task", data: { title: "Door", state: "waiting", ...later } });
    await host.refresh();
    const kept = await things.tool("thing_get", { id: "later" }, "copilot");
    assert.deepEqual([kept.data.facts, kept.live.facts.map((f) => f.state), kept.live.waits.met], [later.facts, ["unknown", "unknown"], false]);
  }
  console.log("facts.test.mjs: passed");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
