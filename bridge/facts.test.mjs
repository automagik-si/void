/** What a card names, and how it is said: the springs that come with Void, the rule about who works, typed words that grow old, and what the copilot hears of it, once. No test asks anybody outside. `bun bridge/facts.test.mjs` */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { factFrom, named } from "../web/app/src/fact.ts";
import { NAME } from "../web/app/src/lease.ts";
import { createFacts, idleOf } from "../plugins/facts/facts.mjs";
import { told as computerTold } from "../springs/computer.mjs";
import { question, reaches, readAnswer, toldPull, toldRelease } from "../springs/github.mjs";
import { asksFor, told as pageTold } from "../springs/page.mjs";
import { told as terminalTold } from "../springs/terminal.mjs";
import { viewFor } from "./guest-view.mjs";
import { ask, createPages, isPublic, says, Unknown, wordsIn } from "./page.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createRiver } from "./river.mjs";
import { serve, wayTo } from "./spring-door.mjs";
import { createSprings } from "./springs.mjs";
import { createThings } from "./things.mjs";

const T0 = Date.parse("2026-01-05T10:00:30Z"), MIN = 60_000, HOUR = 60 * MIN, iso = (ms) => new Date(ms).toISOString();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-facts-")), settle = () => Bun.sleep(5);
const check = (conclusion, { name = "tests", startedAt = "2026-01-05T09:00:00Z" } = {}) => ({ __typename: "CheckRun", name, status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, startedAt, checkSuite: { workflowRun: { workflow: { name: "CI" } } } });
const change = ({ checks = [check("SUCCESS")], ...more } = {}) => ({ title: "Paint the door", state: "OPEN", isDraft: false, mergeStateStatus: "CLEAN", reviewDecision: null, mergedAt: null, closedAt: null, commits: { nodes: [{ commit: { statusCheckRollup: checks && { contexts: { nodes: checks } } } }] }, ...more });
/** What a source throws are its words for a person. */
const of = (run) => { try { return run(); } catch (why) { if (typeof why !== "string") throw why; return { state: "unknown", words: why }; } };

/** A river with a clock of its own, and what is outside made up: `w.is[name]` is a value, or a text why it is not known. */
function outside() {
  const w = { time: T0, is: {}, opened: [] }, open = new Map();
  w.river = createRiver({ now: () => ({ wall: w.time, mono: w.time }), quiet: 1 });
  const say = (name) => { const v = w.is[name], to = open.get(name); if (to) typeof v === "object" ? to.tell(v, { for: 5 * MIN }) : to.lost(v ?? "Nobody answers"); };
  for (const first of ["github", "page", "computer", "terminal"]) w.river.own(first, { open(ask, to) { const name = ask ? `${first}/${ask}` : first; w.opened.push(name); open.set(name, to); say(name); return () => open.delete(name); } });
  w.tick = (ms = 0) => { w.time += ms; for (const name of [...open.keys()]) say(name); };
  return w;
}

try {
  // ---- GitHub: how a change stands, in words anybody can read ----
  {
    for (const [more, state, words] of [
      [{}, "ready", "Ready, all checks passed"],
      [{ isDraft: true }, "draft", "Still being written"],
      [{ checks: [check("SUCCESS"), check(null, { name: "build" })] }, "checking", "The checks are running"],
      [{ checks: [check("SUCCESS"), check("FAILURE", { name: "build" })] }, "failing", "A check failed"],
      [{ checks: [check("FAILURE"), check("SUCCESS", { startedAt: "2026-01-05T09:30:00Z" })] }, "ready", "Ready, all checks passed"], // it ran again
      [{ checks: [{ __typename: "StatusContext", context: "ci", state: "PENDING" }] }, "checking", "The checks are running"],
      [{ checks: null }, "open", "Open, no checks ran"],
      [{ mergeStateStatus: "DIRTY" }, "held", "It no longer fits the newest version"],
      [{ reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED" }, "held", "All checks passed, somebody has to look at it"],
      [{ mergeStateStatus: "UNKNOWN" }, "held", "All checks passed, but it cannot go in yet"],
      [{ state: "MERGED", mergedAt: "2026-01-04T08:00:00Z" }, "merged", "Merged into the project"],
      [{ state: "CLOSED", closedAt: "2026-01-04T08:00:00Z" }, "closed", "Closed, and not taken in"],
    ]) {
      const got = toldPull(change(more));
      assert.deepEqual([got.state, got.words, got.title], [state, words, "Paint the door"]);
      if (state === "merged") assert.equal(got.when, "2026-01-04T08:00:00Z");
    }
    assert.match(question(["garden/shed#12", "garden/shed"]), /^\{rateLimit\{limit remaining resetAt\} q0:repository\(owner:"garden",name:"shed"\)\{it:pullRequest\(number:12\)\{.+\}\} q1:repository\(owner:"garden",name:"shed"\)\{releases\(/);

    // The whole spring, with a `gh` that is made up: one question for all that is looked at, and nothing an agent writes becomes an option or a part of the question.
    const bin = path.join(root, "bin"), log = path.join(root, "gh.log");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "answer.json"), JSON.stringify({ data: { q0: { it: change() }, q1: { releases: { nodes: [] } }, q2: { it: null } } }));
    fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\ncat "${bin}/answer.json"\n`, { mode: 0o755 });
    const river = createRiver(), ROOT = path.resolve(import.meta.dir, "..");
    const springs = createSprings({ river, stateDir: root, start: () => ({ dir: bin, child: spawn(process.execPath, [path.join(ROOT, "bridge/spring-run.mjs")], { env: { PATH: `${bin}:/usr/bin:/bin` } }) }) });
    const bad = ["github/--web/x/pull/1", "github/a/b/c/pull/1", "github/a/../pull/1", "github/a/b/pull/1; ls", "github/a/b/pull/0", 'github/a/b"){x}/pull/1', "github/a/b?x=1/release", "github/api/../user", "github/api/repos/../user", "github/api/repos/garden?x=/../../user", "github/api/--method=POST", "github"].filter(river.isName);
    const got = await river.read(["github/garden/shed/pull/12", "github/Garden/Shed/pull/12", "github/garden/shed/release", "github/garden/shed/pull/9", ...bad], 5000);
    assert.deepEqual([got["github/garden/shed/pull/12"].value.state, got["github/Garden/Shed/pull/12"].value.state, got["github/garden/shed/release"].value.words, got["github/garden/shed/pull/9"].why], ["ready", "ready", "Nothing was released yet", "GitHub has nothing there, or does not show it to this Void"]);
    for (const n of bad) assert.equal(got[n].known, false, n);
    const asked = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(asked.length, 1, asked.join("\n"));
    assert.ok(asked[0].startsWith("api graphql -f query={rateLimit{limit remaining resetAt} q0:") && !asked[0].includes("mutation"));
    springs.close(); river.close();
  }

  // ---- What goes wrong every day is said on the card. It is no trouble of the program, so none of it lands with what went wrong inside ----
  {
    const bin = path.join(root, "bad"), dir = path.join(root, "bad-code"); fs.mkdirSync(bin); fs.mkdirSync(dir);
    for (const p of ["gh", "hc"]) fs.writeFileSync(path.join(bin, p), "#!/bin/sh\n[ \"$1\" = events ] && echo '{\"seq\":1,\"terminals\":[]}'\necho 'gh: Not Found (HTTP 404)' >&2\necho '{\"message\":\"a secret answer\"}'\nexit 1\n", { mode: 0o755 });
    const ROOT = path.resolve(import.meta.dir, ".."), shipped = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "springs/springs.json"), "utf8")));
    for (const [id, ...asks] of [["github", "a/b/pull/1", "a/b/release", "api/repos/a/b", "nonsense"], ["page", "https://made.example/", "nonsense"], ["computer", "", "attic"], ["terminal", "", "t7", "attic/t7"]]) {
      shipped.splice(shipped.indexOf(id), 1);
      const child = spawn(process.execPath, [path.join(ROOT, "bridge/spring-run.mjs")], { env: { PATH: `${bin}:/usr/bin:/bin`, HTTPS_PROXY: "http://127.0.0.1:1", HOME: root } }), answered = new Set(), told = new Set(); let bad = "", out = "";
      child.stderr.on("data", (d) => { bad += d; }); child.stdout.on("data", (d) => { out += d; for (const l of out.split("\n").slice(0, -1)) { const m = JSON.parse(l); if (m.live && !told.has(m.k)) { told.add(m.k); child.stdin.write(`${JSON.stringify({ n: m.n, k: m.k, value: {} })}\n`); } if (typeof m.lost === "string" || "value" in m) answered.add(m.n); if (m.trouble || m.bad) bad += l; } });
      const dirOf = path.join(ROOT, "springs"); child.stdin.write(`${JSON.stringify({ id: `${id}-tried`, dir, code: fs.readFileSync(path.join(dirOf, `${id}.mjs`), "utf8").replaceAll('"../', `"${ROOT}/`), secrets: {} })}\n${asks.map((ask, n) => JSON.stringify({ open: n + 1, ask })).join("\n")}\n`);
      for (const end = Date.now() + 12_000; answered.size < asks.length && Date.now() < end;) await Bun.sleep(20);
      child.kill("SIGKILL"); assert.deepEqual([id, answered.size, bad], [id, asks.length, ""]);
    }
    assert.deepEqual(shipped, [], "every spring that comes with Void was tried");
  }

  // ---- What is one question each: a few at a time, seldom when there are many, and never the last of what GitHub answers ----
  {
    const bin = path.join(root, "one"), log = path.join(root, "one.log"), left = path.join(bin, "left"), reset = Math.ceil(Date.now() / 1000) + 1800;
    fs.mkdirSync(bin); fs.writeFileSync(left, "4900");
    // It writes when it begins and when it ends, so that one sees how many were asked at a time.
    fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "+ $*" >> "${log}"\nsleep 0.02\nprintf 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Limit: 5000\\r\\nX-Ratelimit-Remaining: %s\\r\\nX-Ratelimit-Reset: ${reset}\\r\\n\\r\\n{"name":"shed"}' "$(cat "${left}")"\necho "-" >> "${log}"\n`, { mode: 0o755 });
    const river = createRiver({ quiet: 20 }), ROOT = path.resolve(import.meta.dir, "..");
    const springs = createSprings({ river, stateDir: root, start: () => ({ dir: bin, child: spawn(process.execPath, [path.join(ROOT, "bridge/spring-run.mjs")], { env: { PATH: `${bin}:/usr/bin:/bin` } }) }) });
    const names = Array.from({ length: 210 }, (_, i) => `github/api/repos/garden/shed${i}`), said = new Map(), off = names.map((n) => river.hold(n, (s) => said.set(n, s)));
    const asked = () => fs.readFileSync(log, "utf8").trim().split("\n");
    for (const end = Date.now() + 20_000; said.size < 210 && Date.now() < end;) await Bun.sleep(20);
    const known = names.filter((n) => river.peek(n).known), rest = names.filter((n) => !river.peek(n).known);
    assert.deepEqual([known.length, rest.length, river.peek(rest[0]).why], [200, 10, "Void asks GitHub for at most 200 such things at once"]);
    let now = 0, most = 0; for (const l of asked()) { now += l[0] === "+" ? 1 : -1; most = Math.max(most, now); } assert.ok(most <= 2, `${most} at a time`);
    assert.ok(river.left(known.at(-1)) > 2 * 400_000, "200 of them are asked every eight minutes, 1,500 an hour, and count until then");
    // Little is left of this hour: nobody is asked any more, and the names say so.
    for (let i = 0; i < 20; i++) off[names.indexOf(known[i])]();
    for (const end = Date.now() + 5000; !rest.every((n) => river.peek(n).known) && Date.now() < end;) await Bun.sleep(20);
    assert.ok(rest.every((n) => river.peek(n).known), "where there is room again, the others are asked");
    off.forEach((end) => end()); fs.writeFileSync(left, "990"); await Bun.sleep(100);
    const [a, b] = ["github/api/a", "github/api/b"]; await river.read([a], 5000);
    const n = asked().length, got = await river.read([b, "github/garden/shed/pull/1"], 5000);
    for (const name of [b, "github/garden/shed/pull/1"]) assert.match(got[name].why, /^Most of what GitHub answers in an hour is used up, so Void asks again in (29|30|31) minutes$/);
    assert.equal(asked().length, n, "and it did not ask");
    assert.deepEqual([readAnswer("HTTP/2.0 404 Not Found\nX-Ratelimit-Limit: 60\n\n{}").status, readAnswer("").value], [404, undefined]);
    springs.close(); river.close();
  }

  // ---- A release: the newest, or whether one version is out ----
  {
    let nodes = [];
    const out = (version) => toldRelease(nodes, version);
    assert.deepEqual([out().state, out().words], ["waiting", "Nothing was released yet"]);
    nodes = [{ tagName: "v1.5.0-rc.1", isPrerelease: true, publishedAt: "2026-01-04T08:00:00Z" }, { tagName: "v1.4.2", publishedAt: "2026-01-03T08:00:00Z" }, { tagName: "v2.0.0", isDraft: true, publishedAt: null }];
    assert.deepEqual([out().words, out().when, out().version], ["Version 1.4.2, released", "2026-01-03T08:00:00Z", "1.4.2"]);
    assert.deepEqual([out("1.5.0").state, out("1.5.0").words], ["waiting", "Not released yet. The newest is 1.4.2"]);
    assert.deepEqual([out("1.5.0-rc.1").state, out("1.4.1").state], ["released", "released"]);
    assert.deepEqual([out("1.4.2").when, out("1.4.1").when], ["2026-01-03T08:00:00Z", undefined], "a later one says that it is out, but not since when");
    nodes = [{ tagName: "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3", publishedAt: "2026-01-04T08:00:00Z" }];
    assert.equal(out().words, "Released", "never the mark of a commit");
    for (const [tag, want, is] of [["v1.10.0", "1.9", true], ["1.4", "1.4.0", true], ["v1.3.9", "1.4", false], ["web-v2.0.0", "1.0.0", false], ["web-v2.0.0", "web-v1.9.0", true], ["v1.5.0-rc.1", "1.4.0", false], ["4.20260105.2", "4.20260105.1", true], ["nightly", "nightly", true], ["nightly", "1.0", false]]) assert.equal(reaches(tag, want), is, `${tag} for ${want}`);
  }

  // ---- A page: whether it answers, and what stands in it ----
  {
    let page = { status: 200, text: "<p>Hello</p>", whole: true };
    const turn = (more) => { page = { status: 200, whole: true, ...more }; }, at = (more = {}) => of(() => pageTold(page, more));
    assert.deepEqual([at().words, at({ has: "hello" }).words, at({ has: "Goodbye" }).words], ["It answers", "As it should be", "It does not say “Goodbye”"]);
    turn({ text: '<title>Docs</title><p>Read <a href="https://old-docs.example/x">the <b>man</b>ual</a></p><!-- new-docs.example --><script>let secret = 1</script>' });
    assert.deepEqual([at({ lacks: "old-docs.example" }).words, at({ lacks: "new-docs.example" }).state, at({ has: "The Manual" }).state, at({ lacks: "secret" }).state, at({ lacks: "Docs" }).state], ["It still says “old-docs.example”", "answers", "answers", "answers", "wrong"], "what a reader sees, its title too, and every address in it");
    turn({ text: '<title>Docs</title><div id="app"></div><script src="/a.js"></script><noscript>Turn it on</noscript>' });
    assert.deepEqual([at({ lacks: "old" }).state, at().state], ["unknown", "answers"], "a page that only a browser can write is not read");
    turn({ text: "<p>first part", whole: false });
    assert.deepEqual([at({ lacks: "old" }).state, at({ has: "first" }).state], ["unknown", "answers"], "nor what was cut off");
    for (const [is, state] of [[{ status: 404 }, "down"], [{ status: 502 }, "down"], [{ status: 0 }, "down"], [{ status: 403 }, "unknown"], [{ text: null }, "answers"]]) { turn(is); assert.equal(at().state, state, JSON.stringify(is)); }
    assert.deepEqual(wordsIn("a<b >c</b>d <P>e&amp;f &#x41; <").seen, "acd e&f a <");
    const began = performance.now();
    for (const mean of ["<script".repeat(140_000), "<!--".repeat(250_000), "<a ".repeat(330_000), "&#".repeat(500_000), "İ<b>x</b>".repeat(90_000)]) says({ text: mean, whole: true }, "x y");
    assert.ok(performance.now() - began < 2000, "whatever somebody writes there, reading it holds nobody up");
  }

  // ---- A page is only read on the open internet, whatever name or redirect leads elsewhere ----
  {
    for (const a of ["8.8.8.8", "2606:4700::1111"]) assert.ok(isPublic(a), a);
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "100.101.102.103", "169.254.169.254", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "::ffff:10.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1", "ff02::1", "made.example", ""]) assert.ok(!isPublic(a), a);
    const names = { "made.example": ["93.184.216.34"], "inside.example": ["10.0.0.5"], "both.example": ["93.184.216.34", "192.168.0.2"], "six.example": ["2606:4700::1111"], "mine.example": ["93.184.216.99"], localhost: ["127.0.0.1"], attic: ["100.101.102.103"] };
    const rules = { net: true, closed: [7777], own: () => ["127.0.0.1/8", "::1/128", "fe80::5/64", "192.168.0.7", "100.101.102.103/32", "93.184.216.99", "93.185.0.9/24", "2606:4700:0:9::99/128", "fd7a:115c:a1e0::9/128"], resolve: async (name) => { if (!names[name]) throw Object.assign(new Error("no"), { code: name === "offline.example" ? "EAI_AGAIN" : "ENOTFOUND" }); return names[name].map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); } };
    const way = (at, more) => { const { hostname, port } = new URL(`http://${at}`); return wayTo(hostname, Number(port || 80), { ...rules, ...more }).then((a) => a.address, (e) => e.code); };
    assert.deepEqual([await way("made.example"), await way("six.example"), await way("nobody.example"), await way("offline.example")], ["93.184.216.34", "2606:4700::1111", "ENOTFOUND", "EAI_AGAIN"]);
    for (const at of ["127.0.0.1", "localhost", "2130706433", "0x7f.1", "[::1]", "[::ffff:127.0.0.1]", "169.254.169.254", "inside.example", "both.example", "attic", "mine.example", "[2606:4700:0:9::99]",
      "[2606:4700:0:9:1:2:3:4]", "93.185.0.50"]) assert.equal(await way(at), "PRIVATE", at); // the last two stand in a network of this computer
    assert.deepEqual([await way("[2606:4700:0:a::1]"), await way("93.185.1.50"), await way("[fd7a:115c:a1e0::5]:80", { net: ["[fd7a:115c:a1e0::5]:80"] })], ["2606:4700:0:a::1", "93.185.1.50", "fd7a:115c:a1e0::5"]);
    // Computers as they really are. The internet is open from each, and what is its own or stands next to it is not, however the address is written.
    const lo = ["127.0.0.1/8", "::1/128"], open = ["1.1.1.1", "140.82.121.4", "2606:4700:4700::1111"], url = (a) => (a.includes(":") ? `[${a}]` : a);
    for (const [what, its, next] of [
      ["only itself", [], []],
      ["at home", ["192.168.0.7/24", "fe80::5/64"], ["192.168.0.1", "fe80::1"]],
      ["at home, with public addresses of the newer kind", ["192.168.0.7/24", "2a02:8108:1:2::7/64", "2a02:8108:1:2::9/128", "fe80::5/64"], ["192.168.0.1", "2a02:8108:1:2::1", "2a02:8108:1:2:aaaa::1"]],
      ["a rented one", ["93.185.0.9/24", "2a02:8108:5::9/48"], ["93.185.0.50", "2a02:8108:5::50"]],
      ["in a tailnet", ["192.168.0.7/24", "100.101.102.103/32", "100.101.102.103/10", "fd7a:115c:a1e0::9/128", "fd7a:115c:a1e0::9/48"], ["100.64.0.1", "fd7a:115c:a1e0::5"]],
      ["behind a VPN that calls everything its network", ["192.168.0.7/24", "10.8.0.2/0", "93.185.0.9/0", "2a02:8108:7::2/0", "fd00:8::2/0"], ["192.168.0.1", "10.8.0.1"]],
      ["nearly everything", ["93.185.0.9/1", "10.8.0.2/7", "2a02:8108:7::2/3", "2a02:8108:7::3/31"], ["10.8.0.1"]],
      ["written in the newer form", ["::ffff:93.185.0.9/96", "::ffff:5db9:a/120"], ["93.185.0.9", "93.185.0.10"]],
      ["next to where the older kind is written in the newer", ["::5/64"], []],
      ["with no size said", ["93.185.0.9", "2a02:8108:7::2"], ["2a02:8108:7::50"]],
    ]) {
      const own = () => [...lo, ...its], there = (a, more) => way(url(a), { own, ...more });
      assert.deepEqual([what, ...await Promise.all(open.map((a) => there(a)))], [what, ...open]);
      const mine = own().map((c) => c.split("/")[0]), four = [...mine, ...next].filter((a) => !a.includes(":"));
      for (const a of [...mine, ...next, "127.0.0.2", "::ffff:127.0.0.1", ...four.map((a) => `::ffff:${a}`)]) assert.equal(await there(a), "PRIVATE", `${what}: ${a}`);
      for (const a of mine) assert.equal(await way(`${url(a)}:7777`, { own, net: [`${url(a)}:7777`] }), "PRIVATE", `${what}: Void itself at ${a}`);
    }
    // And this very computer, with the networks it has now. Nothing goes out: an address is only judged.
    {
      const real = Object.values(os.networkInterfaces()).flat().map((a) => a.address);
      for (const a of open.filter((a) => !real.includes(a))) assert.equal((await wayTo(a, 443)).address, a, `${a} from here`);
      for (const a of real) assert.equal(await wayTo(a, 443).then(() => "open", (e) => e.code), "PRIVATE", "its own address");
    }
    // What a spring names may be here, and nothing else; but never Void, by whatever name, nor what stands before it in the tailnet.
    const only = { net: ["localhost:3000", "inside.example:80", "localhost:7777", "192.168.0.7:7777", "0.0.0.0:7777", "attic:443", "[::ffff:127.0.0.1]:7777"] };
    assert.deepEqual([await way("localhost:3000", only), await way("inside.example", only), await way("localhost:3001", only), await way("made.example", only)], ["127.0.0.1", "10.0.0.5", "NOT_NAMED", "NOT_NAMED"]);
    for (const at of ["localhost:7777", "192.168.0.7:7777", "0.0.0.0:7777", "attic:443", "[::ffff:127.0.0.1]:7777"]) assert.equal(await way(at, only), "PRIVATE", at);

    // The reader itself, and what it does with redirects. Each is another request, so the door looks at each.
    const asked = [];
    let answers = {};
    const read = createPages({ request: async (url) => { asked.push(url.href); return answers[url.href] ?? { status: 200, type: "text/html; charset=utf-8", body: Buffer.from("<p>hi</p>"), whole: true }; } });
    assert.deepEqual([await read("https://made.example/a"), asked], [{ status: 200, text: "<p>hi</p>", whole: true }, ["https://made.example/a"]]);
    asked.length = 0;
    for (const url of ["https://me:pass@made.example/", "file:///etc/passwd", "ftp://made.example/", "javascript:1", "no address"]) await assert.rejects(read(url), Unknown, url);
    assert.deepEqual(asked, [], "nobody there was asked");
    for (const to of ["file:///etc/passwd", "https://me:pass@made.example/"]) { answers = { "https://made.example/go": { status: 302, location: to } }; await assert.rejects(read("https://made.example/go"), Unknown, `a redirect to ${to}`); }
    answers = { "https://made.example/go": { status: 301, location: "/there" } };
    assert.equal((await read("https://made.example/go")).status, 200);
    answers = { "https://made.example/round": { status: 302, location: "/round" } };
    asked.length = 0;
    assert.deepEqual([(await read("https://made.example/round")).status, asked.length], [0, 6]);
    answers = { "https://made.example/pic": { status: 200, type: "image/png", body: Buffer.from("x"), whole: true } };
    assert.equal((await read("https://made.example/pic")).text, null);

    // The real request through a real door, against a server of this test: nothing of the owner's goes along, and it takes no more than it may.
    const got = [], server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
      got.push(Object.fromEntries(req.headers));
      if (req.url.endsWith("/slow")) await Bun.sleep(3000);
      if (req.url.endsWith("/away")) return new Response(null, { status: 302, headers: { location: "http://localhost:7777/" } });
      return req.url.endsWith("/big") ? new Response(new ReadableStream({ type: "bytes", async pull(c) { c.enqueue(new Uint8Array(200_000).fill(97)); } }), { headers: { "content-type": "text/plain" } }) : new Response("plain words", { headers: { "content-type": "text/plain" } });
    } });
    let here = { ...rules, net: [`made.example:${server.port}`], resolve: async () => [{ address: "127.0.0.1", family: 4 }] };
    const door = net.createServer({ allowHalfOpen: true }, (c) => serve(c, here)); await new Promise((r) => door.listen(0, "127.0.0.1", r));
    const by = `http://127.0.0.1:${door.address().port}`, real = (p, left = 2000) => ask(new URL(`http://made.example:${server.port}${p}`), left, by);
    assert.deepEqual([(await real("/")).body.toString(), got[0].host, got[0].cookie, got[0].authorization, got[0].referer, Object.keys(got[0]).filter((k) => k.startsWith("proxy"))], ["plain words", `made.example:${server.port}`, undefined, undefined, undefined, []]);
    const big = await real("/big");
    assert.deepEqual([big.body.length, big.whole], [1024 * 1024, false]);
    const began = performance.now();
    assert.deepEqual([(await real("/slow", 150)).status, performance.now() - began < 1500], [0, true]);
    await assert.rejects(createPages({ request: (u, left) => ask(u, left, by) })(`http://made.example:${server.port}/away`).then((p) => { if (!p.status) throw new Unknown("not named"); }), Unknown, "a redirect to this computer");
    server.stop(true);
    assert.equal((await real("/")).status, 0);
    here = rules; // the open internet, as the names above stand
    for (const at of ["http://", "https://"]) {
      for (const url of ["localhost:7777/", "inside.example/", "attic/"]) await assert.rejects(ask(new URL(at + url), 2000, by), /only pages of the open internet/, at + url);
      await assert.rejects(ask(new URL(`${at}offline.example/`), 2000, by), /no way to the internet/, "our own line is not that page's fault");
      assert.equal((await ask(new URL(`${at}nobody.example/`), 2000, by)).status, 0, "a name that nobody has");
    }
    await assert.rejects(ask(new URL("http://made.example/"), 2000, ""), Unknown, "and without a door it reads nothing");
    door.close();
  }

  // ---- Computers, terminals and other cards ----
  {
    const away = T0 - 22 * HOUR, machines = [{ id: "m", name: "attic", state: "connected" }, { id: "n", name: "cellar", state: "unreachable", since_ms: away }], c = (name) => of(() => computerTold(machines, name));
    assert.deepEqual([c("attic"), c("cellar"), c("roof").state, c("").words], [{ state: "online", words: "Online", tone: "good" }, { state: "offline", words: "Offline", tone: "bad", since: iso(away) }, "unknown", "1 of 2 online"]);
    const rows = [{ address: "t7", name: "Paint", status: { state: "working" }, status_ms: T0 - HOUR }, { address: "t5", name: "Rest", status: { state: "done" } }, { address: "t1", name: "Ears", status: { state: "done" }, records: { a: { state: "working" } }, status_ms: T0 - HOUR }], waits = { t1: "open" };
    const t = (address) => terminalTold(rows, address, waits);
    assert.deepEqual([t("t7").words, t("t7").title, t("t5").state, t("t6").state, t("t6").also, t("t1").words], ["At work", "Paint", "resting", "closed", ["resting"], "Not at work, it only listens"]);

    // Cards from before the river name the same things in another way, and say them as they did.
    for (const [old, name, label] of [
      [{ kind: "change", repo: "garden/shed", number: 12 }, "github/garden/shed/pull/12", "Change 12 in shed"], [{ kind: "release", repo: "garden/shed" }, "github/garden/shed/release", "shed"], [{ kind: "release", repo: "garden/shed", version: "1.4" }, "github/garden/shed/release/1.4", "shed"],
      [{ kind: "page", url: "https://made.example/", lacks: 'old "docs"' }, 'page/https://made.example/ lacks "old ”docs”"', "made.example"], [{ kind: "computer", name: "attic", label: "Your laptop" }, "computer/attic", "Your laptop"], [{ kind: "terminal", name: "t7" }, "terminal/t7", undefined], [{ kind: "task", id: "move" }, "card/move", undefined],
    ]) assert.deepEqual([named(old).name, named(old).label], [name, label]);
    // Whatever stood on such a card goes on, also what no name may have in it.
    for (const old of [{ kind: "page", url: "https://made.example/a b?x={1}", has: 'Hello {name}, 100%7B "you"\nthere' }, { kind: "page", url: `https://made.example/${"a".repeat(900)}`, has: "h".repeat(200), lacks: "l".repeat(200) }]) assert.match(named(old).name, NAME, old.url.slice(0, 40));
    {
      const { name } = named({ kind: "page", url: "https://made.example/", has: 'Hello {name}, 100%7B\n"you"', lacks: "a}b" }), wants = asksFor(name.slice(5));
      assert.deepEqual(wants, { url: "https://made.example/", want: { has: "Hello {name}, 100%7B ”you”", lacks: "a}b" } });
      assert.equal(pageTold({ status: 200, whole: true, text: '<p>Hello {name}, 100%7B "you"</p>' }, wants.want).state, "answers");
    }
    for (const f of [{ kind: "toString" }, { kind: "__proto__" }, {}, null, "x"]) assert.equal(named(f), null);
    const at = Date.parse("2026-01-05T10:00:30Z"), known = (value) => ({ known: true, value, at });
    assert.deepEqual(factFrom(named({ name: "github/garden/shed/pull/12" }), known(toldPull(change()))), { label: "Paint the door", state: "ready", words: "Ready, all checks passed", tone: "good", at: "2026-01-05T10:00:00.000Z" });
    assert.deepEqual(factFrom({ name: "disk/root", part: "free", label: "Room" }, known({ free: "12 GB", words: "x" })).words, "12 GB");
    assert.deepEqual(factFrom({ name: "a/b" }, { known: false, why: "GitHub did not answer", at }), { label: "b", state: "unknown", words: "Not known: GitHub did not answer", at: "2026-01-05T10:00:00.000Z" });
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
    const boot = () => createFacts({ stateDir: dir, now: () => w.time, river: w.river, thing: (id) => tasks.find((x) => x.id === id) ?? null, tell: (text) => { if (took) said.push(text); return took; }, busy: () => busy, hears: (id) => heard.includes(id) });
    let facts = boot();
    const turn = (more) => facts.live({ things: (kind) => tasks.map((x) => ({ kind: "task", ...x })).filter((x) => x.kind === kind), agents, terminals, ...more });
    const see = async (ms = 0) => { w.tick(ms); turn(); await settle(); return turn(); };
    const task = (id, data) => ({ id, kind: "task", data: { title: `Card ${id}`, ...data } });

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
    w.is["github/a/b/pull/1"] = "GitHub did not answer";
    out = await see();
    assert.deepEqual([out.up.waits.met, out.up.waits.state, out.up.waits.words, said], [false, "unknown", "Not known: GitHub did not answer", []]);
    w.is["github/a/b/pull/1"] = toldPull(change({ state: "MERGED", mergedAt: iso(T0) }));
    out = await see(10 * MIN);
    assert.equal(out.up.waits.met, true);
    assert.ok(!said[0].includes("[") && said.splice(0).length === 1, "a name can not look like somebody else's words");
    for (const waits_for of [{ kind: "change", repo: "a/b", number: 1, is: "online" }, { kind: "page", is: "toString" }, { kind: "nothing", is: "done" }, { name: "github/a/b/pull/1" }]) { tasks = [task("wrong", { state: "waiting", waits_for })]; out = await see(MIN); assert.deepEqual([out.wrong.waits.met, out.wrong.waits.state], [false, waits_for.is === "online" ? "merged" : "unknown"]); }
    // A lead that only listens: said once in days, though it wakes for a moment again and again, and Void begins anew. What waits for it can go on.
    const ears = (stands, state = "done") => [{ id: "t7", title: "Ears", state, ...(stands && { stands, since: w.time }) }], wants = { kind: "terminal", name: "t7", is: "resting" };
    const hears = (list) => { const [t] = list, [state] = t.state === "working" ? ["working"] : [{ listens: "resting", background: "background", unsaid: "unsaid" }[t.stands]]; w.is["terminal/t7"] = { state, words: state }; };
    agents = []; said.length = 0;
    tasks = [task("lead", { state: "now", agent: "t7" })]; terminals = ears("listens"); await see(); await see(MIN);
    assert.deepEqual([said.length, /“Card lead” \(lead\), its agent has only listened since /.test(said.splice(0)[0])], [1, true]);
    for (let i = 0; i < 200; i++) { terminals = ears(null, "working"); await see(10_000); terminals = ears(i % 50 ? "listens" : "background"); if (!(i % 50)) facts = boot(); await see(1000); terminals = ears("listens"); await see(10 * MIN); }
    assert.deepEqual([said, (await see()).lead.idle.word], [[], "Nobody is on it"]);
    tasks = [task("after", { state: "waiting", waits_for: wants })];
    for (const [now, met] of [[ears(null, "working"), false], [ears("background"), false], [ears("unsaid", "idle"), false], [ears("listens"), true]]) { terminals = now; hears(now); assert.equal((await see()).after.waits.met, met, JSON.stringify(now)); }
    assert.equal(said.splice(0).length, 1, "nothing came true while nobody could tell");
    // A finished card that was read is not looked at any more.
    tasks = [task("read", { state: "done", done_at: iso(T0), verdicts: [{ happy: true, at: iso(T0) }], facts: [{ kind: "page", url: "https://made.example/" }] })];
    w.opened.length = 0;
    assert.deepEqual([await see(), w.opened], [{}, []]);

    // Its facts wake nobody: they are read when somebody looks, or when the copilot is about to read them.
    tasks = [task("new", { state: "next", facts: [{ name: "github/a/b/release", label: "Boats" }] })];
    w.is["github/a/b/release"] = { state: "released", words: "Version 1.4.2, released", version: "1.4.2" };
    assert.deepEqual([(await see()).new.facts[0].words, w.opened], ["Being looked up", []]);
    await facts.look({ things: () => tasks });
    assert.deepEqual([turn().new.facts[0].words, w.opened], ["Version 1.4.2, released", ["github/a/b/release"]]);

    // Typed words that grow old. A note says how things are; other words are old only when they repeat what is no longer so. Said once.
    const release = (v) => { w.is["github/a/b/release"] = { state: "released", words: `Version ${v}, released`, version: v }; }, facts1 = [{ name: "github/a/b/release", label: "Boats" }];
    const stop = w.river.hold("github/a/b/release");
    tasks = [task("ship", { state: "next", title: "Boats", problem: "People still have 1.4.2, which sinks", note: "All is quiet", facts: facts1 }), task("alive", { state: "next", note: "Now {github/a/b/release}", facts: facts1 }), task("calm", { state: "next", problem: "Boats sink", facts: facts1 })];
    out = await see();
    assert.deepEqual([out.ship.typed, said.length], [undefined, 0]);
    w.is["github/a/b/release"] = "GitHub did not answer"; assert.equal((await see()).ship.typed, undefined, "that nobody knows is no news about the words");
    release("1.5.0"); out = await see();
    assert.deepEqual(out.ship.typed.map((x) => [x.field, x.label, x.says]), [["problem", "Boats", "1.4.2"], ["note", "Boats", undefined]]);
    assert.deepEqual([out.alive.typed, out.calm.typed], [undefined, undefined], "a live name follows by itself, and words that say nothing of it stay");
    assert.deepEqual(said, [], "who works on it may just write it anew"); await see(MIN);
    assert.deepEqual(said.splice(0), ["Words that were typed on cards are older than what they speak of: the problem of “Card ship” (ship), which says “1.4.2”; the note of “Card ship” (ship), since “Boats” changed. Write them anew, or put the live name into them, as {name}, so that they stay true.".replaceAll("Card ship", "Boats")]);
    facts = boot(); out = await see();
    assert.deepEqual([out.ship.typed.length, said], [2, []], "never twice, nor after a new start, but the card goes on saying it");
    tasks[0].data.note = "1.5.0 is out"; tasks[0].data.problem = "None"; assert.equal((await see()).ship.typed, undefined, "written anew");
    stop();

    // `card/<id>`: another card, a computer's world that does not answer, and never a program.
    tasks = [task("move", { title: "Server move", state: "now", agent: "a9", results: [{ text: "a", state: "checked" }, { text: "b", state: "open" }] }), task("over", { state: "done" }), { id: "lamp", kind: "lamp", data: { title: "Lamp", watts: 7, face: "x" } }, { id: "spy", kind: "spring", data: { code: "secret" } }];
    const card = async (id) => { const [, s] = [await see(), (await w.river.read([`card/${id}`], 100))[`card/${id}`]]; return s; };
    agents = [{ id: "a9", title: "x", state: "working" }];
    assert.deepEqual([(await card("move")).value.words, (await card("over")).value.state, (await card("nope")).value.state, (await card("lamp")).value, (await card("spy")).value.state], ["Being worked on, 1 of 2 ready", "done", "gone", { title: "Lamp", watts: 7 }, "gone"]);
    const end = w.river.hold("card/move");
    agents = []; await see(MIN); await see(MIN); assert.equal(w.river.peek("card/move").value.words, "Nobody is on it, 1 of 2 ready");
    turn({ world: false }); assert.deepEqual([w.river.peek("card/move").known, w.river.peek("card/move").why], [false, "Void's own world does not answer"]);
    end();
    assert.equal(fs.statSync(path.join(dir, "facts.json")).mode & 0o777, 0o600);
  }

  // ---- With the others: one card has what two plugins know of it, and what is known without asking is asked for by nobody ----
  {
    const at = path.join(root, "host"), things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: (...e) => heard(...e) }); let heard = () => {};
    const host = await createPluginHost({ pluginsDir: path.resolve(import.meta.dir, "..", "plugins"), stateDir: at });
    assert.equal(host.list().find((p) => p.id === "facts").enabled, true);
    let reads = 0, terminals = [{ id: "t7", title: "Paint", state: "done", since: T0 }];
    const river = createRiver();
    host.get("facts").connect({ river, thing: (id) => things.get(id), stateDir: at, tell: () => true, busy: () => false, hears: () => false, on: () => host.isEnabled("facts") });
    await host.bring({ things, terminals: async () => { reads++; return null; }, known: () => terminals });
    await things.put({ id: "fence", kind: "task", data: { title: "Fence", state: "now", agent: "t7", facts: [{ kind: "task", id: "fence" }] } });
    const live = async () => { await host.refresh(); return (await things.tool("thing_get", { id: "fence" }, "copilot")).live; };
    const now = await live();
    assert.deepEqual([now.agents[0].title, now.idle.why, now.facts[0].words, reads], ["Paint", "Its agent has not worked", "Nobody is on it", 0]);
    terminals = [{ id: "t7", title: "Paint", state: "working" }];
    assert.deepEqual([(await live()).idle, (await live()).agents[0].state], [undefined, "working"], "also while nobody looks");
    // Sums of money are the owner's alone, by whatever way a page or an agent hears of a card: before words are made of them, and of its agents, too.
    {
      const events = []; heard = (evt, others) => events.push([evt, others]);
      const ADMIN = { role: "admin", id: "x" }, OWNER = { role: "owner", id: "ada" }, sum = { words: "3 sold", cost_usd: 98765, price: { unit: "money", now: 54321, value: 54321, words: "$54321" } }, SUM = /98765|54321/;
      river.own("shop", { open(ask, { tell }) { tell(sum, { for: Infinity }); } });
      await things.put({ id: "deal", kind: "task", data: { title: "Deal", state: "waiting", facts: [{ name: "shop", part: "cost_usd" }, { name: "shop", part: "price" }, { name: "shop" }], waits_for: { name: "shop", part: "cost_usd", is: "1", until: "is low" } } });
      await host.refresh(); await host.refresh(); things.setLive("fence", { agents: [{ id: "a", cost_usd: 98765 }] });
      const get = async (human) => (await (await things.handleHttp(new Request("http://v/"), new URL("http://v/api/things"), { human })).json()).live, whole = await get(OWNER), theirs = await get(ADMIN);
      assert.deepEqual([whole.deal.facts.map((f) => f.words), whole.deal.waits.words, whole.deal.others], [["98765", "$54321", "3 sold"], "98765", undefined]);
      assert.deepEqual([theirs.deal.facts.map((f) => f.words), theirs.deal.waits.words, theirs.deal.waits.met, theirs.deal.others], [["(private)", "(private)", "3 sold"], "(private)", false, undefined]);
      assert.doesNotMatch(JSON.stringify(theirs), SUM);
      const lives = (human) => events.map(([evt, others]) => viewFor(human, "x", evt, others)).filter((e) => e?.live); assert.match(JSON.stringify(lives(OWNER)), /98765.*54321/); assert.ok(lives(ADMIN).length && !JSON.stringify(lives(OWNER)).includes('"others"'));
      for (const human of [ADMIN, { role: "collaborator" }, { role: "visitor", may: "edit" }]) assert.doesNotMatch(JSON.stringify(lives(human)), SUM, human.role);
      assert.doesNotMatch(JSON.stringify(viewFor({ role: "collaborator" }, "y", { type: "things", changed: [], removed: [], live: { deal: { ...theirs.deal, doing: "Paints" } } })), /sold|facts|waits/, "what a card names is only for who manages this Void");
      for (const [by, has] of [["copilot", true], [null, false]]) assert.equal(SUM.test(JSON.stringify([await things.tool("thing_get", { id: "deal" }, by), await things.tool("thing_get", { kind: "task" }, by), await things.tool("thing_get", { id: "work" }, by)])), has);
      await things.put({ id: "jar", kind: "jar", data: { title: "Jar", cost_usd: 98765 } });
      for (const [by, has] of [["copilot", true], [null, false]]) for (const ask of [{ id: "jar" }, { kind: "jar" }]) { const got = JSON.stringify(await things.tool("thing_get", ask, by)); assert.match(got, /Jar/); assert.equal(SUM.test(got), has, `${by} ${JSON.stringify(ask)}`); }
      await things.remove("jar");
      assert.deepEqual([await river.fill("{shop | cost_usd} {shop | price} {shop}", ADMIN), (await river.fill("{shop | cost_usd}", OWNER)).text], [{ text: "(private) (private) 3 sold", left_out: ["shop"] }, "98765"]);
      heard = () => {}; await things.remove("deal"); await host.refresh();
    }
    host.toggle({ id: "facts", enabled: false });
    assert.deepEqual([(await live()).facts, (await live()).agents.length], [undefined, 1], "turned off, the rest stays");
    // What the card may say is written down, so an agent hears of a mistake when it makes it.
    const { properties } = things.kind("task").schema;
    assert.deepEqual([properties.facts.items.additionalProperties, properties.waits_for.required], [false, ["is"]]);
  }
  console.log("facts.test.mjs: passed");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
