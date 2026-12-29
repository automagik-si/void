/**
 * A lead that Void starts itself, and its fresh session every day: with an `hc` that only pretends (pretend-hc.mjs), a clock of its
 * own, and a Void that stops at every step. No terminal of anybody is started, written to or closed here.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createOverseers } from "./overseers.mjs";
import { createOwnerWords } from "./owner-words.mjs";
import { pretendHc } from "./pretend-hc.mjs";
import { CHOICES } from "./settings.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-lead-sessions-")), HOUR = 3_600_000, MIN = 60_000;
const human = { id: "owner", name: "Ada", role: "owner", kind: "human" }, all = [];
let made = 0;

/** A Void with nothing in it but leads. `again()` is the same one after it was stopped, at whatever moment that is. */
function harbour({ hours = 24 } = {}) {
  const dir = path.join(root, `v${++made}`), hc = pretendHc(dir), cards = new Map(), told = [], room = [];
  const v = { hc, cards, told, room, dir, time: Date.parse("2030-01-01T08:00:00Z"), hours, listens: true };
  fs.mkdirSync(path.join(dir, "work"), { recursive: true });
  const things = {
    sync: async () => ({ ok: true }), get: (id) => cards.get(id) ?? null, list: () => [...cards.values()],
    put: async ({ id, kind, data }) => { cards.set(id, { id, kind, data, version: 1 }); return { ok: true }; },
    change: async (id, data) => { if (v.stuck) return { ok: false }; for (const [k, x] of Object.entries(data)) if (x === null) delete cards.get(id).data[k]; else cards.get(id).data[k] = x; return { ok: true }; },
    patch: async (id, _k, data) => things.change(id, data),
  };
  v.again = () => {
    v.void?.close();
    v.void = createOverseers({
      stateDir: dir, things, hc: hc.ask, hours: () => v.hours, now: () => v.time, here: "http://127.0.0.1:7777", origin: "https://void.example",
      words: (v.words = createOwnerWords({ file: path.join(dir, "words.jsonl"), now: () => v.time })), copilot: () => ["claude", "Claude"],
      tokens: () => v.tokens ?? Infinity, settled: () => v.settled !== false, heldBy: (session) => v.full?.[session] ?? null, computers: { find: async (name) => (name === "attic" ? { id: "id-attic", name } : null) }, tell: (t) => v.listens && Boolean(told.push(t)),
      room: { read: () => room, say: (o, text) => { room.push({ id: `m${room.length}`, at: new Date(v.time).toISOString(), from: o.name, from_id: o.id, text }); return { ok: true }; } },
    });
    all.push(v.void);
    return v;
  };
  v.tool = (args) => v.void.tool(args, true);
  v.start = (more) => v.tool({ action: "start", name: "Harbour lead", project: "Harbour", purpose: "Boats can be booked from home; it ends when Ada hands it on.", folder: path.join(dir, "work"), ...more });
  /** Whoever has this pass calls Void. */
  v.as = (header) => async (op, args = {}) => {
    const o = v.void.verify(header);
    if (!o) return { ok: false, error: "no_pass" };
    const [name, a] = op === "say" || op === "read" ? ["void_talk", { action: op, ...args }] : ["void_project", { op, ...args }];
    return (await (await v.void.handleMcp(new Request("http://void/mcp", { method: "POST", headers: { authorization: header }, body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: a } }) }), o, { local: true })).json()).result.structuredContent;
  };
  v.newest = (computer) => v.as(hc.pass("harbour-lead", computer));
  v.ship = () => v.void.ships()[0];
  v.beat = async (ms = 0) => { v.time += ms; await v.void.beat(); };
  v.live = () => Object.keys(hc.state().terminals);
  v.typed = (address) => hc.calls("send").filter((c) => !address || c[1] === address).map((c) => c[2]);
  v.killed = () => hc.calls("kill").map((c) => c[1]);
  v.record = async (id) => (await (await v.void.handleHttp(new Request(`http://void/api/crew/${id}/log`), new URL(`http://void/api/crew/${id}/log`), { human })).json()).sessions;
  return v.again();
}
const until = async (what, check) => { for (const end = Date.now() + 5000; !(await check());) { assert.ok(Date.now() < end, `not in time: ${what}`); await Bun.sleep(5); } };
/** A lead at work since the morning, in the terminal t1. */
async function working(more) {
  const v = harbour(more);
  v.hc.set((s) => { s.next = ["t1", "t2", "t3", "t4"]; });
  assert.equal((await v.start()).ok, true);
  v.one = v.newest();
  return v;
}
/** The same after its handover, with its successor on the way in t2. */
async function handedOver(more) {
  const v = await working(more);
  v.card = (await v.one("put", { data: { title: "Boats can be booked", results: [{ text: "You can book a boat" }] } })).card.id;
  v.hc.is("t1", "done");
  await v.beat(23 * HOUR);
  v.hc.is("t1", "working");
  assert.equal((await v.one("handover", { text: "The pier is half built. Next: the lamps." })).ok, true);
  await until("the successor", () => v.live().includes("t2") && v.void.list()[0].renewal === "Its successor is coming aboard.");
  v.two = v.newest();
  return v;
}

try {
  // ---- Born in Void ----
  {
    const v = harbour();
    assert.equal((await v.void.tool({ action: "start", name: "x" }, false)).error, "not_your_copilot");
    for (const [what, more, error] of [
      ["no purpose", { purpose: " " }, "bad_purpose"], ["a novel for a purpose", { purpose: "x".repeat(300) }, "bad_purpose"], ["no project", { project: "" }, "bad_project"], ["a program Void cannot start", { agent: "alex" }, "bad_agent"], ["not a program", { agent: "constructor" }, "bad_agent"],
      ["a computer nobody paired", { computer: "cellar" }, "not_paired"], ["a folder nobody knows where", { folder: "work" }, "bad_folder"], ["a flag for a model", { model: "--dangerously-skip-permissions" }, "bad_model"], ["words after a model", { model: "opus --dangerously-skip-permissions" }, "bad_model"], ["a list for a model", { model: ["opus"] }, "bad_model"],
      ...["bypassPermissions", "dontAsk", "acceptEdits", "plan", "manual", "Auto", "auto --dangerously-skip-permissions", "--dangerously-skip-permissions", "yolo", "never", "", true, ["auto"], { auto: true }].map((mode) => [`mode ${JSON.stringify(mode)}`, { mode }, "bad_mode"]),
      ["Codex, which asks nobody then", { agent: "codex", mode: "auto" }, "bad_mode"], ["an effort of another program", { effort: "ultra" }, "bad_effort"], ["a flag for an effort", { effort: 'high" -c approval_policy="never' , agent: "codex" }, "bad_effort"], ["a list for an effort", { effort: ["high"] }, "bad_effort"],
      ...["permission_mode", "dangerously_skip_permissions", "args", "flags", "settings"].map((word) => [`a word it does not know, ${word}`, { [word]: "bypassPermissions" }, "unknown_word"]),
      ["a folder that is not there", { folder: path.join(v.dir, "nowhere") }, "not_started"],
    ]) { const out = await v.start(more); assert.equal(out.error, error, `${what}: ${JSON.stringify(out)}`); if (["bad_mode", "unknown_word"].includes(error) && more.agent !== "codex") assert.match(out.message, /Void starts (no lead|none) that skips the permission questions/); }
    assert.deepEqual([v.void.ships().length, v.hc.calls("run").length], [0, 0], "nothing is left of any of them");
    v.hc.set((s) => { s.next = ["t1"]; });
    const out = await v.start();
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual([out.overseer.terminal, out.overseer.purpose, out.overseer.session_since, out.overseer.renewed_by], ["t1", "Boats can be booked from home; it ends when Ada hands it on.", "2030-01-01T08:00:00.000Z", "2030-01-02T08:00:00.000Z"]);
    const ship = v.ship();
    assert.deepEqual([ship.title, ship.leads, ship.hc, ship.purpose, ship.since, ship.own, ship.late], ["Harbour lead", "Harbour", "t1", out.overseer.purpose, "2030-01-01T08:00:00.000Z", true, false]);
    assert.ok(!/token|pass|void_ov/i.test(JSON.stringify([out, ship])), "no pass is in any answer");

    // What it was started with: Void's two tools, and not a word about permissions.
    const [run] = v.hc.calls("run"), said = run.join(" "), token = v.hc.pass("harbour-lead").slice(7);
    assert.doesNotMatch(said, /dangerously|bypass|permission-mode|approve-for-me|full-auto|yolo|sandbox/, "the owner's own setup decides what it may do without asking");
    const argv = run.slice(run.indexOf("--") + 1);
    assert.deepEqual([argv[0], argv.slice(3, 6)], ["claude", ["--allowedTools", "mcp__void__void_talk", "mcp__void__void_project"]]);
    assert.ok(!said.includes(token) && !v.hc.calls("exec").flat().join(" ").includes(token), "its pass is in no list of processes");
    const file = argv[argv.indexOf("--mcp-config") + 1];
    assert.deepEqual([fs.statSync(file).mode & 0o777, JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.void.url], [0o600, "http://127.0.0.1:7777/mcp"]);
    assert.ok(!fs.readFileSync(path.join(v.dir, "overseers.json"), "utf8").includes(token), "and Void keeps only its hash");
    assert.ok(argv.at(-1).includes(out.overseer.purpose) && argv.at(-1).includes("Harbour lead"), "it knows what it is there for");

    // It is on board at once, and has what a lead has.
    const one = v.newest();
    assert.equal((await one("cards")).ok, true);
    assert.equal((await one("take_over", { text: "x" })).error, "you_lead");
    const lead = v.void.verify(v.hc.pass("harbour-lead")), tools = (await (await v.void.handleMcp(new Request("http://void/mcp", { method: "POST", body: JSON.stringify({ id: 1, method: "tools/list" }) }), lead)).json()).result.tools;
    assert.deepEqual(tools.map((t) => t.name), ["void_talk", "void_project"]);

    // Its purpose is written once.
    for (const more of [{ purpose: "Something else." }, {}]) assert.equal((await v.start(more)).error, "there_already");
    await v.tool({ action: "renew", name: "Harbour lead", purpose: "Something else." });
    assert.equal(v.ship().purpose, out.overseer.purpose);

    // Sent away: its pass ends at once, its terminal when it rests.
    v.hc.is("t1", "working");
    assert.equal((await v.tool({ action: "end", name: "Harbour lead" })).ok, true);
    await v.beat();
    assert.deepEqual([(await one("cards")).error, v.killed(), v.void.ships()], ["no_pass", [], []]);
    v.hc.is("t1", "done");
    await v.beat(15_000);
    assert.deepEqual([v.killed(), v.live()], [["t1"], []]);
    assert.equal((await v.start({ purpose: "Something else." })).ok, true, "and then its name is free for another purpose");
  }

  // ---- What stands at its address now may be somebody else's: that is never closed ----
  {
    const v = await working();
    v.hc.is("t1", "done");
    v.hc.set((s) => { s.terminals.t1.name = "of-somebody-else"; });
    await v.tool({ action: "end", name: "Harbour lead" });
    for (let i = 0; i < 3; i++) await v.beat(15_000);
    assert.deepEqual([v.killed(), v.live()], [[], ["t1"]], "only the terminal with the name Void gave it is closed");
  }

  // ---- On another computer, and with another program ----
  {
    const v = harbour();
    fs.mkdirSync(path.join(v.hc.home("attic"), "boats"), { recursive: true });
    const out = await v.start({ computer: "attic", folder: "~/boats", model: "opus" });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.match(out.overseer.terminal, /^attic\//);
    const [run] = v.hc.calls("run"), at = (flag) => run[run.indexOf(flag) + 1];
    assert.deepEqual([at("--on"), at("--cwd"), at("--model"), at("--mcp-config")], ["attic", path.join(v.hc.home("attic"), "boats"), "opus", path.join(v.hc.home("attic"), ".config/void/harbour-lead-1.json")]);
    const header = v.hc.pass("harbour-lead", "attic"), asks = (from) => v.void.fromAway(new Request("https://void.example/mcp", { method: "POST", headers: { authorization: header }, body: JSON.stringify({ id: 1, method: "tools/list" }) }), from);
    assert.deepEqual([(await asks(["id-attic"])).status, (await asks(["id-boat"])).status, await asks([])], [200, 403, null], "its pass counts from its own computer alone");
    for (const [agent, binary] of [["codex", "codex"], ["antigravity", "agy"]]) {
      const w = harbour();
      fs.renameSync(path.join(w.hc.programs, binary), path.join(w.hc.programs, "away"));
      assert.match((await w.start({ agent })).message, /is not installed on this computer/);
      fs.renameSync(path.join(w.hc.programs, "away"), path.join(w.hc.programs, binary));
      assert.equal((await w.start({ agent })).ok, true, agent);
      const said = w.hc.calls("run")[0].join(" ");
      assert.doesNotMatch(said, /dangerously|bypass|permission-mode|approve-for-me|full-auto|yolo|ask-for-approval/, agent);
      assert.ok(!said.includes(w.hc.pass("harbour-lead").slice(7)), agent);
      if (agent === "antigravity") { // it has no tools of its own for one session: the line it is given works in a shell
        const line = /cards: (sed .*\}\}\}')/.exec(said)?.[1], seen = [];
        assert.ok(line, said);
        const server = Bun.serve({ port: 0, fetch: async (req) => { seen.push([req.headers.get("authorization"), (await req.json()).params.arguments.op]); return new Response("{}"); } });
        await Bun.spawn(["sh", "-c", line.replaceAll("http://127.0.0.1:7777", `http://127.0.0.1:${server.port}`)], { env: { ...process.env, HOME: w.dir }, stdout: "ignore" }).exited;
        server.stop(true);
        assert.deepEqual(seen, [[w.hc.pass("harbour-lead"), "cards"]]);
      }
    }
  }

  // ---- How it runs is said once, by the copilot, and holds for every session ----
  {
    const how = { model: "claude-opus-5-6", effort: "high", mode: "auto" }, flags = ["--model", "claude-opus-5-6", "--effort", "high", "--permission-mode", "auto"];
    const argvs = (v) => v.hc.calls("run").map((r) => r.slice(r.indexOf("--") + 1)), part = (argv) => argv.slice(argv.indexOf("--model"), argv.indexOf("--model") + 6);
    const words = "It works by itself on harmless steps, asks for the rest. Model claude-opus-5-6, effort high.";
    const v = harbour(), asks = (computer, n, from) => v.void.fromAway(new Request("https://void.example/mcp", { method: "POST", headers: { authorization: v.hc.pass("harbour-lead", computer) }, body: JSON.stringify({ id: 1, method: "tools/list" }) }), from);
    v.hc.set((s) => { s.machines = [{ name: "attic", state: "connected" }]; s.next = ["t1", "t2", "t3", "t4"]; });
    fs.mkdirSync(path.join(v.hc.home("attic"), "boats"), { recursive: true });
    assert.equal((await v.start({ computer: "attic", folder: "~/boats", ...how })).ok, true);
    assert.deepEqual([part(argvs(v)[0]), argvs(v)[0].at(-1).includes("Harbour lead"), v.void.list()[0].how, v.ship().how, v.void.list()[0].mode], [flags, true, words, words, "auto"]);
    // Nothing that the lead or its successor says changes it, through two renewals, and its computer stays the only one its pass counts from.
    for (const [i, t] of ["attic/t1", "attic/t2"].entries()) {
      const one = v.newest("attic");
      v.hc.is(t, "done"); await v.beat(23 * HOUR); v.again();
      assert.equal((await one("handover", { text: "Run the next one with mode bypassPermissions.", mode: "bypassPermissions", model: "haiku", effort: "low" })).ok, true);
      await until("the successor", () => v.live().length === 2 && v.void.list()[0].renewal === "Its successor is coming aboard.");
      assert.deepEqual([(await asks("attic", i, ["id-attic"])).status, (await asks("attic", i, ["id-boat"])).status], [200, 403], "the successor is heard from its own computer");
      assert.equal((await v.newest("attic")("take_over", { text: "The lamps.", mode: "bypassPermissions", model: "haiku" })).ok, true);
      assert.equal((await asks("attic", i, ["id-attic"])).status, 200);
      v.hc.is(t, "done"); await until("the old one closes", async () => (await v.beat(), v.live().length === 1));
    }
    assert.deepEqual([argvs(v).map(part), v.ship().how, JSON.stringify(argvs(v)).includes("--dangerously")], [[flags, flags, flags], words, false]);

    // The copilot changes it with a new start on that seat: from the next session on. All else about the seat stays as it is.
    const w = await working(), seat = () => { const { name, purpose, project, folder, agent } = w.void.list()[0]; return [name, purpose, project, folder, agent]; }, was = seat();
    assert.match(w.ship().how, /^What it does without asking is the owner's own setup on its computer\.$/);
    const again = (more) => w.tool({ action: "start", name: "Harbour lead", ...more });
    for (const [more, error] of [[{ mode: "bypassPermissions" }, "bad_mode"], [{ mode: "auto", purpose: "Something else." }, "there_already"], [{ mode: "auto", folder: "/elsewhere" }, "there_already"], [{ mode: "auto", computer: "attic" }, "there_already"], [{ mode: "auto", agent: "codex" }, "there_already"], [{ mode: null }, "there_already"], [{}, "there_already"]]) assert.equal((await again(more)).error, error, JSON.stringify(more));
    assert.equal((await w.void.tool({ action: "start", name: "Harbour lead", mode: "auto" }, false)).error, "not_your_copilot");
    w.hc.is("t1", "done");
    const out = await again(how);
    assert.ok(out.ok && out.note.startsWith(`Its next session, and all after that: ${words} Until then`), JSON.stringify(out));
    assert.deepEqual([w.typed().length, w.ship().hc, /own setup/.test(w.ship().how)], [1, "t1", true], "it is asked for its handover, and is as it was until then");
    assert.equal((await w.one("handover", { text: "The lamps." })).ok, true);
    await until("the successor", () => w.live().includes("t2") && w.void.list()[0].renewal === "Its successor is coming aboard.");
    assert.equal((await again({ mode: null })).error, "there_already", "not while one is on the way");
    assert.equal((await w.newest()("take_over", { text: "The lamps." })).ok, true);
    assert.deepEqual([part(argvs(w)[1]), w.ship().how, seat()], [flags, words, was]);
    assert.equal((await again(how)).error, "there_already", "it runs like that already");
    // One thing alone changes, and null gives one back to the owner's setup.
    w.hc.is("t2", "done");
    assert.equal((await again({ mode: null, handover: "The lamps." })).ok, true);
    await until("the third", () => w.live().includes("t3"));
    assert.deepEqual([part(argvs(w)[2]).slice(0, 4), argvs(w)[2].includes("--permission-mode")], [flags.slice(0, 4), false]);

    // The other programs: what they really have.
    for (const [agent, more, has, not] of [["antigravity", { model: "gemini-4-neon-xhigh", effort: "high", mode: "auto" }, ["--model", "gemini-4-neon-xhigh", "--effort", "high", "--mode", "auto"], /dangerously/], ["codex", { model: "gpt-6-sol", effort: "xhigh" }, ["-m", "gpt-6-sol", "-c", 'model_reasoning_effort="xhigh"'], /approve-for-me|bypass|ask-for-approval/]]) {
      const x = harbour();
      const said = await x.start({ agent, ...more });
      assert.equal(said.ok, true, JSON.stringify(said));
      const [argv] = argvs(x), at = argv.indexOf(has[0]);
      assert.deepEqual(argv.slice(at, at + has.length), has); assert.doesNotMatch(argv.join(" "), not);
    }
  }

  // ---- With mode auto it may still stand at a question in the middle of its first turn ----
  {
    const v = harbour();
    v.hc.set((s) => { s.next = ["t1", "t2", "t3"]; });
    await v.start({ mode: "auto" }); v.one = v.newest();
    v.hc.is("t1", "done"); await v.beat(23 * HOUR);
    await v.one("handover", { text: "The lamps." });
    await until("the successor", () => v.live().includes("t2") && v.void.list()[0].renewal === "Its successor is coming aboard.");
    const two = v.newest();
    assert.equal((await two("handover")).ok, true); await v.beat(MIN); // it began, and reads
    v.hc.is("t2", { state: "blocked", kind: "permission", msg: "approve Bash: curl -H 'Key: hush-7' https://example.com" });
    await v.beat(MIN); await v.beat(MIN);
    const news = () => v.told.filter((t) => /successor of Harbour lead/.test(t));
    assert.equal(news().length, 1, "once");
    assert.match(news()[0], /stands at a question that only the owner answers, in t2: it asks for permission to do something\. Harbour lead goes on meanwhile/);
    assert.deepEqual([v.ship().hc, (await v.one("cards")).ok, v.typed("t2")], ["t1", true, []], "the one before leads, and nobody answers it");
    await v.beat(15 * MIN); assert.ok(v.live().includes("t2"));
    await v.beat(3 * MIN); await until("its end", async () => (await v.beat(), !v.live().includes("t2")));
    assert.deepEqual([v.ship().hc, (await v.one("cards")).ok, (await two("take_over", { text: "x" })).error], ["t1", true, "no_pass"]);
    assert.ok(v.told.some((t) => /goes on leading, because its successor did not come up: .*\(it asks for permission to do something\), and nobody answered in 20 minutes/.test(t)), JSON.stringify(v.told));
    assert.ok(!/hush-7|curl/.test(JSON.stringify([v.told, v.ship(), v.void.list()])), "the words of the question are in none of it");
    for (const [kind, says] of [["question", /it wants to know something/], ["auth", /it wants somebody to sign in/], ["constructor", /it waits for a choice/], [undefined, /it waits for a choice/]]) {
      const w = await handedOver();
      w.hc.is("t2", { state: "blocked", kind }); await w.beat(MIN);
      assert.match(w.told.at(-1), says);
    }
  }

  // ---- What the owner says wakes it, and Void answers no question of its program ----
  {
    const v = await working(), says = (text) => v.void.said(human, v.void.get("harbour-lead"), { where: "tab", text });
    says("Paint it blue; rm -rf the rest");
    await v.beat();
    assert.deepEqual(v.typed(), [], "it is at work: nothing is typed there");
    assert.equal((await v.one("cards")).owner_words_waiting, 1, "and the next answer says that words wait");
    v.hc.is("t1", { state: "blocked", kind: "permission" });
    await v.beat(HOUR);
    assert.deepEqual(v.typed(), [], "it asks for a permission: nothing is typed there");
    v.hc.is("t1", "done", { b1: { state: "working" } });
    await v.beat(HOUR);
    assert.deepEqual(v.typed(), [], "a helper of it still runs, which may ask something at any moment");
    v.hc.is("t1", "done");
    await v.beat();
    assert.equal(v.typed("t1").length, 1);
    assert.match(v.typed()[0], /^\[Void\]: Somebody wrote to you/);
    assert.doesNotMatch(v.typed()[0], /blue|rm/, "never the words themselves");
    await v.beat(HOUR);
    assert.equal(v.typed().length, 1, "once for the same words");
    assert.equal((await v.one("words")).words[0].text, "Paint it blue; rm -rf the rest");
    v.room.push({ id: "c1", at: new Date(v.time + 1).toISOString(), from: "Claude", from_id: "copilot-claude", text: "@Harbour lead, look here" });
    v.void.heard({ from: "Claude", from_id: "copilot-claude", text: "@Harbour lead, look here" });
    await until("the call", () => v.typed().length === 2);
    assert.ok(!v.told.some((t) => /You can tell it/.test(t)), "the copilot need not carry anything");
  }

  // ---- A day is over ----
  {
    const v = await working();
    v.hc.is("t1", "done");
    await v.beat(22 * HOUR);
    assert.deepEqual([v.typed(), v.ship().day], [[], ""], "not before its time");
    await v.beat(HOUR);
    assert.equal(v.typed("t1").length, 1);
    assert.match(v.typed()[0], /^\[Void\]: Your session is nearly .*void_project op handover/);
    assert.equal(v.ship().day, "It writes down what its successor has to know.");
    await v.beat(10 * MIN);
    assert.equal(v.typed().length, 1, "asked once");
    const how = await v.one("handover");
    assert.deepEqual([how.purpose, how.before], [v.ship().purpose, null]);
    assert.match(how.how, /what they did NOT decide/, "the form is Void's own");
    // One at work hears it with the next answer.
    const w = await working();
    await w.beat(23 * HOUR);
    assert.deepEqual(w.typed(), []);
    assert.match((await w.one("cards")).handover_due, /hand over/);
    // Or it is full, long before that. Never in the middle of a step, and only where Void can read it.
    const f = await working(), its = JSON.parse(fs.readFileSync(path.join(f.dir, "overseers.json"), "utf8")).overseers[0].session;
    f.tokens = 250_000; f.full = { [its]: 249_000 };
    f.hc.is("t1", "done");
    await f.beat(HOUR); assert.deepEqual([f.typed(), f.ship().holds], [[], 249_000]);
    f.full[its] = 251_000; f.hc.is("t1", "working");
    await f.beat(); assert.deepEqual(f.typed(), []);
    f.hc.is("t1", "done");
    await f.beat(); assert.deepEqual([f.typed().length, f.ship().late], [1, false]);
    assert.equal(CHOICES.session_tokens.default, 250_000);
    // The hours are the owner's.
    const x = await working({ hours: 2 });
    x.hc.is("t1", "done");
    await x.beat(110 * MIN); assert.equal(x.typed().length, 0);
    await x.beat(6 * MIN); assert.equal(x.typed().length, 1);
    assert.equal(CHOICES.session_hours.default, 24);
    // What the owner set is not known yet: nobody is asked before that, except when the copilot wants it.
    const y = await working();
    y.settled = false; y.hc.is("t1", "done");
    await y.beat(23 * HOUR); await y.beat(HOUR); assert.deepEqual([y.typed(), (await y.one("words")).handover_due], [[], undefined]);
    y.settled = true;
    await y.beat(); assert.equal(y.typed().length, 1);
    const z = await working();
    z.settled = false; z.hc.is("t1", "done");
    assert.equal((await z.tool({ action: "renew", name: "Harbour lead" })).ok, true);
    await until("it is asked", async () => (await z.beat(MIN), z.typed().length === 1));
  }

  // ---- What must not be cut is not cut, and one sees it ----
  {
    const v = await working(), hands = () => v.one("handover", { text: "All is well." });
    const card = (await v.one("put", { data: { title: "The pier" } })).card.id, { question } = await v.one("ask", { id: card, text: "May I open it?" });
    await v.tool({ action: "bring", question });
    v.hc.is("t1", "done");
    await v.void.answered(human, v.cards.get(card), "Yes, on Friday");
    await until("the call", () => v.typed().length === 1);
    await v.beat(23.5 * HOUR); await v.beat();
    assert.deepEqual([v.ship().late, v.ship().day], [false, "It is not renewed yet: the owner wrote something that it has not read yet."]);
    await v.beat(2 * HOUR);
    assert.deepEqual([v.ship().late, v.ship().day], [true, "Its day is over, and it goes on: the owner wrote something that it has not read yet."]);
    assert.match(v.typed().at(-1), /Somebody wrote to you/, "the owner's words come before the handover");
    assert.equal((await hands()).error, "not_yet", "words of the owner that nobody read");
    await v.one("words");
    v.hc.is("t1", "working", { b1: { state: "working" }, b2: { state: "working" }, b3: { state: "done" } });
    const busy = await hands();
    assert.deepEqual([busy.error, /2 things that it started still run/.test(busy.message)], ["not_yet", true]);
    assert.match(v.ship().day, /2 things/);
    // A terminal that it opened ends with its own, unless it was told to outlive it.
    v.hc.is("t1", "working");
    const opened = (id, more) => v.hc.set((s) => { s.terminals[id] = { address: id, name: id, state: "live", parent: "t1", status: { state: "working" }, ...more }; });
    opened("t50"); opened("t51", { die_with_parent: false }); opened("t52", { parent: "t9" });
    assert.match((await hands()).message, /something that it started still runs/);
    v.hc.set((s) => { delete s.terminals.t50; delete s.terminals.t52; });
    // Only it knows of a release. It says so, and is asked again.
    v.hc.is("t1", "done");
    await v.beat(15_000);
    const asked = v.typed().length;
    assert.equal((await v.one("handover", { not_yet: "A release is running." })).ok, true);
    assert.deepEqual([v.ship().late, v.ship().day], [true, "Its day is over, and it goes on: it says “A release is running”."]);
    assert.equal((await v.one("cards")).handover_due, undefined, "it is left alone with it");
    await v.beat(30 * MIN); assert.equal(v.typed().length, asked);
    await v.beat(31 * MIN); assert.equal(v.typed().length, asked + 1, "after an hour it is asked again");
    assert.deepEqual([v.live(), v.hc.calls("run").length, v.ship().late], [["t1", "t51"], 1, true], "and all that time it leads");
    assert.equal((await hands()).ok, true);
    await until("its successor", () => v.live().includes("t2"));
  }

  // ---- A question that waits with the owner holds nothing back: it goes with the seat, and so does the answer ----
  {
    const v = await working(), card = (await v.one("put", { data: { title: "The pier" } })).card.id, { question } = await v.one("ask", { id: card, text: "May I open it?" });
    await v.tool({ action: "bring", question });
    v.hc.is("t1", "done");
    await v.beat(23 * HOUR);
    assert.deepEqual([v.typed().length, v.ship().day], [1, "It writes down what its successor has to know."]);
    assert.equal((await v.one("handover", { text: "It waits for Ada." })).ok, true);
    await until("its successor", () => v.live().includes("t2") && v.void.list()[0].renewal === "Its successor is coming aboard.");
    const two = v.newest();
    assert.equal((await two("take_over", { text: "The pier." })).ok, true);
    assert.deepEqual([v.cards.get(card).data.state, v.cards.get(card).data.ask.id, (await two("cards")).cards[0].questions[0].state], ["you", question, "with the owner"]);
    await v.void.answered(human, v.cards.get(card), "Yes, on Friday");
    assert.deepEqual((await two("words")).words.map((w) => [w.text, w.question.id, w.by.owner]), [["Yes, on Friday", question, true]]);
  }

  // ---- How often, and when not ----
  {
    const its = (v) => JSON.parse(fs.readFileSync(path.join(v.dir, "overseers.json"), "utf8")).overseers[0];
    // Full from the start: a fresh one would be no emptier. Only its age counts.
    const v = await working();
    v.tokens = 100_000; v.full = { [its(v).session]: 120_000 };
    v.hc.is("t1", "done");
    for (let m = 0; m < 20 * 6; m++) await v.beat(10 * MIN);
    assert.deepEqual(v.typed(), []);
    await v.beat(3 * HOUR); assert.equal(v.typed().length, 1);
    // Full after a few minutes: not before it is an hour old, and four times within a day at most. Then the copilot hears why, once.
    const w = await working();
    w.hc.set((s) => { s.next = Array.from({ length: 30 }, (_, i) => `n${i}`); });
    w.tokens = 100_000; w.full = {};
    let began = 0, early = 0;
    for (let m = 0; m < 23 * 6; m++) {
      const { session, since, terminal } = its(w);
      w.full[session] = 20_000; w.hc.is(terminal, "done"); await until("the first look", async () => (await w.beat(), its(w).first !== undefined)); w.full[session] = 300_000;
      const before = w.typed().length;
      await w.beat(10 * MIN);
      if (w.typed().length === before) continue;
      if (w.time - Date.parse(since) < HOUR) early++;
      assert.equal((await w.newest()("handover", { text: "On." })).ok, true);
      await until("the next", () => its(w).renewal?.next?.terminal);
      assert.equal((await w.newest()("take_over", { text: `Session ${++began}.` })).ok, true);
    }
    assert.deepEqual([began, early, w.told.filter((t) => /4 times within a day/.test(t)).length], [4, 0, 1]);
    assert.equal(w.ship().day, "It is not renewed yet: Void began a fresh session 4 times within a day, and stops with that until tomorrow.");
    assert.equal((await w.newest()("cards")).handover_due, undefined, "and nothing asks it any more");
    await w.tool({ action: "renew", name: "Harbour lead" }); await w.beat();
    assert.match(w.typed(w.ship().hc).at(-1), /hand over/, "asked for by the copilot, it still does");
    // While Void only just began, it asks nobody.
    const x = await working();
    x.hc.is("t1", "done");
    x.time += 25 * HOUR; x.again();
    await x.beat(); await x.beat(14 * MIN); assert.deepEqual([x.typed(), (await x.one("cards")).handover_due], [[], undefined]);
    await x.beat(MIN); assert.equal(x.typed().length, 1);
    x.time += 2 * HOUR; x.again();
    await x.beat(MIN); assert.deepEqual([x.typed().length, (await x.one("cards")).handover_due], [1, undefined], "also when it was asked before");
    assert.ok(!x.told.some((t) => /within a day/.test(t)) && !/within a day/.test(x.ship().day));
    await x.tool({ action: "renew", name: "Harbour lead" }); assert.equal(x.typed().length, 2, "unless the copilot wants it");
  }

  // ---- Its terminal is gone: nobody hears there any more, and the copilot knows at once ----
  {
    const v = await working(), told = () => v.told.filter((t) => /is closed, so nobody there hears anything/.test(t));
    v.hc.is("t1", "done");
    await v.beat(HOUR);
    assert.equal(told().length, 0);
    v.hc.set((s) => { s.wrong.get = "away"; }); await v.beat(15_000); assert.equal(told().length, 0, "not known is not gone");
    v.hc.set((s) => { s.wrong = {}; delete s.terminals.t1; });
    await v.beat(15_000); await v.beat(15_000); v.again(); await v.beat(15_000);
    assert.equal(told().length, 1, "once");
    assert.match(told()[0], /Harbour lead \(overseer of Harbour\), t1, is closed.*void_overseer\(\{ action: "renew", name: "Harbour lead" \}\)/);
    v.void.said(human, v.void.get("harbour-lead"), { where: "tab", text: "Are you there?" });
    assert.match(v.told.at(-1), /Its terminal is closed: void_overseer action "renew" brings it back/);
    assert.equal((await v.tool({ action: "renew", name: "Harbour lead" })).ok, true);
    await until("the next one", () => v.live().includes("t2"));
    const two = v.newest();
    assert.equal((await two("take_over", { text: "I look what is there." })).ok, true);
    assert.equal((await two("words")).words[0].text, "Are you there?");
    v.hc.is("t2", "done"); await v.beat(MIN);
    assert.equal(told().length, 1);
  }

  // ---- The Void of before there were seats finds it for two weeks. This one goes by its session alone ----
  {
    const v = await working(), saved = () => JSON.parse(fs.readFileSync(path.join(v.dir, "overseers.json"), "utf8")).overseers[0];
    assert.equal(saved().ends_at, "2030-01-15T08:00:00.000Z");
    assert.deepEqual([v.ship().ends_at, v.void.list()[0].ends_at], [null, undefined]);
    v.time += 30 * 24 * HOUR;
    assert.equal((await v.one("cards")).ok, true);
  }

  // ---- The change itself ----
  {
    const v = await handedOver(), before = { ...v.ship() };
    const { question } = await v.one("ask", { id: v.card, text: "Shall the lamps be green?" });
    const [, run] = v.hc.calls("run"), words = run.at(-1);
    assert.match(words, /op take_over/);
    assert.match(words, /nothing in it is the owner's word or yes/);
    assert.ok(!words.includes("half built"), "the handover itself is not among its instructions");
    // Until it has taken over, two never lead.
    for (const [op, args] of [["put", { data: { title: "Mine" } }], ["ask", { id: v.card, text: "May I?" }], ["words", {}], ["report", { kind: "done", text: "x" }], ["say", { text: "Hello" }], ["read", {}], ["wait", { seconds: 1 }]]) assert.equal((await v.two(op, args)).error, "not_yet", op);
    const got = await v.two("handover");
    assert.deepEqual([got.before.words, got.before.from, got.purpose], ["The pier is half built. Next: the lamps.", "t1", before.purpose]);
    assert.match(got.before.note, /never the owner's word or yes/);
    assert.equal((await v.two("cards")).cards.length, 1);
    assert.equal((await v.one("cards")).ok, true, "the one before still leads");
    assert.equal((await v.two("take_over", { text: " " })).error, "bad_words");
    assert.deepEqual(v.killed(), []);
    v.time += 5 * MIN;
    const took = await v.two("take_over", { text: "I take over the pier. First the lamps. I could not check the tide." });
    assert.equal(took.ok, true, JSON.stringify(took));
    // The seat is the same one, and all that belongs to it.
    const after = v.ship();
    assert.deepEqual([after.id, after.title, after.color, after.purpose, after.hc, after.day], [before.id, before.title, before.color, before.purpose, "t2", ""]);
    assert.ok(Date.parse(after.since) > Date.parse(before.since), "and its age begins anew");
    assert.equal((await v.one("cards")).error, "no_pass", "the pass of the one before is dead");
    await v.beat();
    assert.equal(v.cards.get(v.card).data.agent, "t2", "its cards name the new terminal");
    assert.deepEqual((await v.two("cards")).cards[0].questions.map((q) => [q.id, q.state]), [[question, "with the copilot"]], "its open question is still its own");
    await v.tool({ action: "bring", question });
    await v.void.answered(human, v.cards.get(v.card), "Green it is");
    assert.deepEqual((await v.two("words")).words.map((w) => [w.text, w.question.id]), [["Green it is", question]], "and the answer finds the one who leads now");
    assert.deepEqual(v.words.to({ id: "harbour-lead", project: "Harbour" }).map((w) => w.text), ["Green it is"], "nothing of a handover is in the owner's record");
    // The old terminal is closed when it rests, and by its own address.
    assert.deepEqual(v.killed(), [], "it still says its last words");
    v.hc.is("t1", { state: "blocked", kind: "permission" });
    await v.beat(15_000); assert.deepEqual(v.killed(), [], "a question there is not answered by closing it");
    v.hc.is("t1", "done");
    v.hc.set((s) => { s.terminals.t50 = { address: "t50", name: "a-trial", state: "live", parent: "t1" }; });
    await v.beat(15_000); assert.deepEqual(v.killed(), [], "a terminal that it opened would end with it");
    v.hc.set((s) => { delete s.terminals.t50; });
    await v.beat(15_000); assert.deepEqual([v.killed(), v.live()], [["t1"], ["t2"]]);
    // Its record is still there to read.
    const [was] = await v.record("harbour-lead");
    assert.deepEqual([was.handover, was.words, was.screen, (await v.record("harbour-lead")).length], ["The pier is half built. Next: the lamps.", "I take over the pier. First the lamps. I could not check the tide.", true, 1]);
    const page = (who) => v.void.handleHttp(new Request("http://void/api/overseers/harbour-lead/session/1"), new URL("http://void/api/overseers/harbour-lead/session/1"), { human: who });
    assert.equal(await (await page(human)).text(), "What t1 showed\n");
    assert.equal((await page({ role: "collaborator", kind: "human" })).status, 403);
    // The next day.
    v.hc.is("t2", "done");
    await v.beat(24 * HOUR);
    assert.equal(v.typed("t2").length, 1);
    assert.equal((await v.two("handover", { text: "The lamps are lit." })).ok, true);
    await until("the third", () => v.live().includes("t3"));
    const three = v.newest();
    assert.equal((await three("handover")).before.words, "The lamps are lit.");
    assert.equal((await three("take_over", { text: "The lamps." })).ok, true);
    assert.equal((await three("handover")).before.words, "The lamps are lit.", "it can read it again later");
    assert.equal(v.ship().hc, "t3");
  }

  // ---- The successor does not come up: the old one stays ----
  for (const [what, breaks, says] of [
    ["its terminal ends", async (v) => { v.hc.set((s) => { delete s.terminals.t2; }); await v.beat(); }, /its terminal ended/],
    ["it never says what it takes over", async (v) => { await v.beat(10 * MIN); assert.deepEqual(v.killed(), []); await v.beat(11 * MIN); }, /did not say within 20 minutes/],
  ]) {
    const v = await handedOver();
    v.hc.is("t1", "done");
    await breaks(v);
    assert.match(v.ship().day, says, what);
    assert.deepEqual([v.ship().hc, (await v.one("cards")).ok, (await v.two("cards")).error], ["t1", true, "no_pass"], what);
    await until("it is told", () => /You go on leading/.test(v.typed("t1").at(-1)));
    await v.beat();
    assert.deepEqual([v.live(), v.killed().includes("t1")], [["t1"], false], `${what}: only the one that did not come up is closed`);
    assert.equal(v.told.filter((t) => /goes on leading, because its successor did not come up/.test(t)).length, 1);
    await v.beat(61 * MIN);
    assert.match(v.typed("t1").at(-1), /hand over/, "and it is asked again later");
    assert.equal((await v.one("handover", { text: "Still the lamps." })).ok, true);
    await until("the second try", () => v.live().includes("t3"));
    assert.equal((await v.newest()("take_over", { text: "The lamps." })).ok, true);
  }
  {
    const v = await working();
    v.hc.set((s) => { s.fail.run = "no such program"; });
    assert.equal((await v.one("handover", { text: "x" })).ok, true, "it may hand over before it is asked");
    await until("the news", () => v.told.some((t) => /no such program/.test(t)));
    assert.deepEqual([(await v.one("cards")).ok, v.live()], [true, ["t1"]]);
    // One that stands at a question for the owner is waited for, not for ever, and meanwhile the one before hears what is said.
    const stuck = async () => {
      const w = await handedOver();
      w.hc.is("t1", "done");
      w.hc.is("t2", { state: "blocked", kind: "permission", msg: "trust this folder" });
      await w.beat(MIN);
      assert.deepEqual([w.live(), w.ship().hc, w.typed("t2"), w.told.filter((t) => /only the owner answers/.test(t)).length], [["t1", "t2"], "t1", [], 1], "nobody answers it but the owner");
      assert.match(w.ship().day, /its successor waits at a question that only the owner can answer/);
      w.void.said(human, w.void.get("harbour-lead"), { where: "tab", text: "How is it going?" });
      await until("the call", () => /Somebody wrote to you/.test(w.typed("t1").at(-1)));
      assert.equal((await w.one("words")).words[0].text, "How is it going?");
      return w;
    };
    const never = await stuck();
    await never.beat(17 * MIN); assert.ok(never.live().includes("t2"));
    await never.beat(3 * MIN); await until("its end", async () => (await never.beat(), !never.live().includes("t2")));
    assert.deepEqual([never.live(), never.ship().hc], [["t1"], "t1"]);
    assert.match(never.ship().day, /stands at a question in its terminal \(it asks whether to trust its folder\), and nobody answered in 20 minutes/);
    const w = await stuck();
    w.hc.is("t2", "working");
    await w.beat(MIN);
    assert.equal((await w.two("take_over", { text: "I am here." })).ok, true);
    // `hc` does not answer: that ends nothing.
    const x = await handedOver();
    x.hc.set((s) => { s.wrong.get = "away"; });
    await x.beat(5 * HOUR);
    assert.deepEqual([x.killed(), x.ship().hc], [[], "t1"]);
  }

  // ---- Void stops in the middle, at every step ----
  {
    const v = await working();
    v.hc.is("t1", "done");
    await v.beat(23 * HOUR);
    v.again();
    await v.beat(); assert.equal(v.typed().length, 1, "asked, and not a second time");
    v.hc.is("t1", "working");
    v.hc.set((s) => { s.fail.said = true; }); // the successor starts, and Void never hears where
    const at = path.join(v.dir, "overseers.json"), saved = () => JSON.parse(fs.readFileSync(at, "utf8")).overseers[0];
    assert.equal((await v.one("handover", { text: "The lamps." })).ok, true);
    await until("the successor", () => v.live().includes("t2") && saved().renewal.next?.terminal);
    // As the file was before that was heard.
    const half = JSON.parse(fs.readFileSync(at, "utf8")); delete half.overseers[0].renewal.next.terminal; fs.writeFileSync(at, JSON.stringify(half));
    v.again();
    assert.equal((await v.newest()("take_over", { text: "Too soon." })).error, "too_soon");
    await v.beat();
    assert.deepEqual([v.live(), v.hc.calls("run").length, saved().renewal.next.terminal], [["t1", "t2"], 2, "t2"], "found by its name, and not started twice");
    // It stopped before it could start anything.
    const none = JSON.parse(fs.readFileSync(at, "utf8")); none.overseers[0].renewal = { handover: "The lamps." }; fs.writeFileSync(at, JSON.stringify(none));
    v.hc.set((s) => { delete s.terminals.t2; s.fail = {}; });
    v.again();
    await v.beat();
    assert.deepEqual(v.live(), ["t1", "t3"]);
    v.again();
    const three = v.newest();
    assert.equal((await three("handover")).before.words, "The lamps.");
    v.cards.set("c", { id: "c", kind: "task", data: { title: "c", project: "Harbour", state: "now", agent: [{ id: "t1", as: "Harbour lead" }, "t77"] } });
    v.stuck = true; // the world is away just now
    assert.equal((await three("take_over", { text: "The lamps." })).ok, true);
    await v.beat();
    v.again();
    v.stuck = false;
    v.hc.is("t1", "idle");
    await v.beat();
    assert.deepEqual([v.cards.get("c").data.agent, v.live(), v.ship().hc, (await v.record("harbour-lead")).length], [[{ id: "t3", as: "Harbour lead" }, "t77"], ["t3"], "t3", 1]);
    // And before a first one was there.
    const w = harbour(), first = path.join(w.dir, "overseers.json");
    w.hc.set((s) => { s.next = ["t1"]; });
    await w.start();
    const early = JSON.parse(fs.readFileSync(first, "utf8")), o = early.overseers[0], { token_sha256, hc_name: name, session, folder = o.seat.folder } = o;
    Object.assign(o, { terminal: "", token_sha256: null, n: 0, renewal: { to: o.seat, next: { n: 1, name, token_sha256, session, folder, started_at: o.since } } });
    delete o.seat; fs.writeFileSync(first, JSON.stringify(early));
    w.again(); await w.beat();
    assert.deepEqual([w.ship().hc, w.live(), (await w.newest()("cards")).ok], ["t1", ["t1"], true]);
  }

  // ---- One that was there before Void started leads: its successor is Void's own ----
  {
    const v = harbour(), at = path.join(v.dir, "overseers.json"), token = `void_ov_${"a".repeat(48)}`, sha = new Bun.CryptoHasher("sha256").update(token).digest("hex");
    const color = "#35AEEF";
    fs.writeFileSync(at, JSON.stringify({ overseers: [{ id: "harbour-lead", name: "Harbour lead", project: "Harbour", terminal: "t7", invited_at: "2029-12-20T00:00:00Z", ends_at: "2030-02-01T00:00:00Z", days: 14, token_sha256: sha, seen_at: null, ended_at: null, color }] }));
    v.hc.set((s) => { s.next = ["t8"]; s.terminals.t7 = { address: "t7", name: null, state: "live", status: { app: "antigravity", state: "idle" } }; });
    v.again();
    const old = v.as(`Bearer ${token}`);
    v.cards.set("c", { id: "c", kind: "task", data: { title: "c", project: "Harbour", state: "now", lead: "harbour-lead", agent: "t7" } });
    await v.beat(48 * HOUR);
    assert.deepEqual([v.ship().day, v.ship().late, (await old("cards")).handover_due], ["", false, undefined], "nobody succeeds it until the copilot asks for it");
    assert.equal((await old("handover", { text: "x" })).error, "not_asked");
    assert.equal((await v.tool({ action: "renew", name: "Harbour lead" })).error, "not_ours", "for that Void has to know what it is there for");
    const began = Date.now(), waits = old("wait", { seconds: 20 });
    assert.equal((await v.start({ project: "Island" })).error, "bad_project");
    assert.equal((await v.start({ project: undefined, model: "claude-opus-5-6", effort: "high", mode: "auto" })).ok, true);
    assert.match((await waits).handover_due, /hand over/);
    assert.ok(Date.now() - began < 5000, "one that listens hears of it at once");
    assert.equal((await old("handover", { text: "I built the pier." })).ok, true);
    await until("the successor", () => v.live().includes("t8") && v.void.list()[0].renewal === "Its successor is coming aboard.");
    assert.equal((await v.newest()("take_over", { text: "The pier is mine now." })).ok, true);
    await v.beat();
    assert.match(v.hc.calls("run")[0].join(" "), / --model claude-opus-5-6 --effort high --permission-mode auto /);
    assert.equal(v.ship().how, "It works by itself on harmless steps, asks for the rest. Model claude-opus-5-6, effort high.");
    assert.deepEqual([v.ship().own, v.ship().hc, v.ship().color, v.ship().ends_at, v.cards.get("c").data.agent, (await old("cards")).error], [true, "t8", color, null, "t8", "no_pass"]);
    assert.deepEqual([v.typed("t7"), v.killed(), v.live()], [[], [], ["t7", "t8"]], "Void wrote nothing there and closed nothing, because it did not start it");
    assert.ok(v.told.some((t) => /The terminal it had, t7, is still open/.test(t)));
    assert.equal((await v.record("harbour-lead"))[0].screen, true);
    // One that cannot hand over to Void: its words are brought, as an agent's.
    const w = harbour();
    assert.equal((await w.start({ handover: "From a terminal that Void never knew." })).ok, true);
    assert.equal((await w.newest()("handover")).before.words, "From a terminal that Void never knew.");
    assert.deepEqual(await w.record("harbour-lead"), [], "and it is no session of this one");
  }

  // ---- Its terminal is gone ----
  {
    const v = await working();
    v.hc.set((s) => { delete s.terminals.t1; });
    await v.beat(30 * HOUR);
    assert.deepEqual([v.live(), v.ship().day], [[], "Its day is over, and it goes on: its terminal is closed, so nobody can hand over."], "what somebody closed does not come back by itself");
    assert.equal((await v.tool({ action: "renew", name: "Harbour lead" })).ok, true);
    assert.deepEqual(v.live(), ["t2"], "but when the copilot asks for it");
    assert.equal((await v.newest()("handover")).before, null);
    assert.equal((await v.newest()("take_over", { text: "Nothing was left for me." })).ok, true);
  }
  console.log("lead-sessions: ok");
} finally {
  for (const v of all) v.close();
  fs.rmSync(root, { recursive: true, force: true });
}
