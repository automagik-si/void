/**
 * The river (docs/RIVER.md). First the promise, run and not argued: whatever breaks, an old value stops looking true by itself. Then who looks and who
 * may, springs handed in while Void runs, their limits, and NATS. `bun bridge/river.test.mjs`; NATS needs a server: VOID_TEST_NATS=/path/nats-server
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { LOOKING, seen } from "../web/app/src/lease.ts";
import { createRiver } from "./river.mjs";
import { createRiverTool } from "./river-tool.mjs";
import { held } from "./spring-box.mjs";
import { createSprings } from "./springs.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-river-")), OWNER = { id: "ada", role: "owner" }, ADMIN = { id: "bo", role: "admin" }, GUEST = { id: "cy", role: "observer" }, VISITOR = { id: "di", role: "visitor", may: "edit" };
const until = async (what, why, ms = 8000) => { const end = Date.now() + ms; for (;;) { const got = await what(); if (got) return got; assert.ok(Date.now() < end, `it did not come: ${why}`); await Bun.sleep(10); } };

/** A river with clocks of its own. `wall` and `mono` go on by hand. */
function made(more = {}) {
  const t = { wall: Date.parse("2026-01-05T10:00:00Z"), mono: 1000 }, river = createRiver({ now: () => ({ ...t }), gather: 0, quiet: 20, look: 5, ...more });
  return { t, river, later: (ms) => { t.wall += ms; t.mono += ms; } };
}
/** A source in this process, by hand. */
const byHand = (more) => { const s = { opened: [], closed: [], to: new Map(), open(ask, to) { s.opened.push(ask); s.to.set(ask, to); return () => { s.closed.push(ask); }; }, ...more }; return s; };
/** The other end of the line: a page with clocks of its own, that keeps what it was told as web/app/src/river.ts does. */
function page(river, id, human, names) {
  const p = { names, told: [], t: { wall: 5_000_000, mono: 7 }, kept: new Map(), up: true };
  p.take = (now) => { for (const [n, m] of Object.entries(now)) { const at = m.age === undefined ? undefined : p.t.wall - m.age; p.kept.set(n, m.why !== undefined ? { why: m.why, at, from: { ...p.t }, lease: null } : { value: "value" in m ? m.value : p.kept.get(n).value, at, from: { ...p.t }, lease: m.left }); } };
  p.look = (names) => { const out = river.watch(id, human, names, (e) => { if (!p.up) return false; p.told.push(e); p.take(e.now); }); if (out.ok) p.take(out.now); return out; };
  p.sees = (n) => seen(p.kept.get(n), p.t);
  p.look(names);
  return p;
}

try {
  // ---- The failure list. In each case nobody tells the page anything any more, or not what it should. ----
  {
    const { t, river, later } = made(), s = byHand();
    river.own("a", s);
    const p = page(river, "one", OWNER, ["a/x"]), both = (ms) => { later(ms); p.t.wall += ms; p.t.mono += ms; };
    assert.deepEqual(p.sees("a/x"), { known: false, why: LOOKING, at: undefined }, "nothing is said before it is read");
    const tell = async (v, how) => { s.to.get("x").tell(v, how); await until(() => p.sees("a/x").value === v, `the page hears ${v}`); };

    // A spring that is dead, and nobody noticed: its lease ends, here and on the page.
    await tell(54, { for: 60_000 });
    both(59_000); assert.equal(p.sees("a/x").value, 54);
    both(1000);
    assert.deepEqual([p.sees("a/x").known, p.sees("a/x").at, river.peek("a/x").known], [false, p.t.wall - 60_000, false], "not known, and since when");
    // One that says that it lost its source.
    await tell(55); s.to.get("x").lost("The sensor is gone"); await until(() => !p.sees("a/x").known, "lost");
    assert.equal(p.sees("a/x").why, "The sensor is gone");
    // The line to the page is cut: Void goes on, the page hears nothing, and stops by itself.
    await tell(56, { for: 30_000 }); p.up = false;
    s.to.get("x").tell(57, { for: 30_000 }); await Bun.sleep(5);
    both(30_000);
    assert.equal(p.sees("a/x").known, false);
    p.up = true; p.look(["a/x"]); s.to.get("x").tell(58, { for: Infinity }); await until(() => p.sees("a/x").value === 58, "it comes back");
    // The laptop with the page sleeps for a night: its clock of the day ran, the other did not. Also what would be true for good is asked anew.
    p.t.wall += 8 * 3600_000; p.t.mono += 200;
    assert.equal(p.sees("a/x").known, false);
    p.look(["a/x"]); assert.equal(p.sees("a/x").value, 58);
    // Somebody moves the page's clock, back and ahead.
    for (const by of [-3600_000, 3600_000]) { p.t.wall += by; assert.equal(p.sees("a/x").known, false, `moved by ${by}`); p.look(["a/x"]); assert.equal(p.sees("a/x").value, 58); }
    // The computer of Void sleeps, or its clock is moved: all is read anew, and until then nothing is known.
    for (const by of [8 * 3600_000, -3600_000]) {
      const n = s.opened.length, old = s.to.get("x");
      t.wall += by; t.mono += 100;
      assert.equal(river.peek("a/x").known, false, "at once, also before anybody noticed");
      await until(() => s.opened.length > n, "asked anew");
      await until(() => !p.sees("a/x").known, "the page hears it");
      old.tell(1); assert.equal(river.peek("a/x").known, false, "what was asked before the sleep is not heard any more");
      await tell(58);
    }
    // A value that was read long ago is as old as it is, whenever it arrives.
    s.to.get("x").tell(60, { for: 60_000, at: t.wall - 59_000 }); assert.equal(river.peek("a/x").value, 60); later(1000); assert.equal(river.peek("a/x").known, false);
    s.to.get("x").tell(61, { for: 60_000, at: t.wall + 3600_000 }); later(60_000); assert.equal(river.peek("a/x").known, false, "nor does it last longer because it says it comes from tomorrow");
    // For good is only what says so. What is no time is a mistake, and never counts.
    for (const bad of [NaN, "x", "60000", null, 0, -5]) { s.to.get("x").tell(62, { for: bad }); assert.deepEqual([river.peek("a/x").known, river.peek("a/x").why], [false, "What reads it did not say for how long it counts"], `for ${bad}`); }
    s.to.get("x").tell(62, { for: 60_000, at: NaN }); assert.equal(river.peek("a/x").why, "What reads it did not say when that was");
    s.to.get("x").tell(62); assert.equal(river.peek("a/x").value, 62); later(60_000); assert.equal(river.peek("a/x").known, false, "nothing said is a minute");
    river.close();
  }

  // ---- What is made of others never outlives them, and is as private as they are ----
  {
    const { river, later } = made(), a = byHand({ everybody: true }), b = byHand();
    river.own("a", a); river.own("b", b);
    river.own("sum", { everybody: true, open(ask, { tell, live }) { const got = {}, say = () => { if ("a" in got && "b" in got) tell(got.a + got.b, { for: Infinity }); }; live("a", (v) => { got.a = v; say(); }); live("b", (v) => { got.b = v; say(); }); } });
    const release = river.hold("sum"), sum = () => river.peek("sum");
    a.to.get("").tell(1, { for: 10_000 }); b.to.get("").tell(2, { for: 60_000 });
    assert.equal(sum().value, 3);
    later(9000); b.to.get("").tell(5, { for: 60_000 }); assert.equal(sum().value, 6);
    later(1000); assert.equal(sum().known, false, "one of the two is too old");
    a.to.get("").tell(1); assert.equal(sum().value, 6);
    b.to.get("").lost("It is off"); assert.deepEqual([sum().known, sum().why], [false, "It is off"]);
    assert.deepEqual([river.isOpen("a"), river.isOpen("b"), river.isOpen("sum")], [true, false, false], "made of something private");
    // Who reads a name once and stops to listen has read it: it stays private, and ends with it. Also when nobody looks any more, and also at second hand.
    let hear; river.own("sly", { everybody: true, open(ask, { tell, live }) { const stop = live("b", (v) => { hear = () => tell(`it was ${v}`, { for: Infinity }); }); b.to.get("").tell(4, { for: 30_000 }); stop(); hear(); } });
    river.own("far", { everybody: true, open(ask, { tell, live }) { live("sly", (v) => tell(v, { for: Infinity })); } });
    const sly = river.hold("sly"), far = river.hold("far");
    assert.deepEqual([river.peek("sly").value, river.isOpen("sly"), river.peek("far").value, river.isOpen("far")], ["it was 4", false, "it was 4", false]);
    const guest = page(river, "guest", GUEST, ["sly", "far"]); assert.deepEqual([guest.sees("sly").why, guest.sees("far").why], ["That is private", "That is private"]);
    assert.ok(river.left("sly") <= 30_000 && river.left("far") <= 30_000, "and it has the end of what it was made of");
    river.leave("guest"); sly(); far(); await Bun.sleep(60);
    assert.deepEqual([river.peek("far").known, river.isOpen("far"), river.isOpen("sly")], [true, false, false], "nobody looks: the value is kept, and so is where it came from");
    later(30_000); assert.equal(river.peek("sly").known, false);
    river.own("many", { open(ask, { live }) { for (let i = 0; i < 200; i++) live(`a/${i}`, () => {}); } }); river.hold("many"); assert.equal(river.peek("many").why, "It reads too many other names");
    river.own("self", { open(ask, { live }) { live("self/a", () => {}); } }); river.hold("self/a"); assert.equal(river.peek("self/a").why, "It asks for itself");
    release(); river.close();
  }

  // ---- One reader for all who look, and none when nobody does ----
  {
    const { river } = made(), s = byHand(), open = byHand({ everybody: true });
    river.own("a", s); river.own("b", open);
    const p = page(river, "one", OWNER, ["a/x", "a/y"]), q = page(river, "two", ADMIN, ["a/x"]);
    assert.deepEqual(s.opened, ["x", "y"], "asked once each");
    s.to.get("x").tell({ words: "3 boats", cost_usd: 4 }); s.to.get("y").tell(1);
    await until(() => q.told.length, "the other page");
    assert.deepEqual([p.sees("a/x").value, q.sees("a/x").value], [{ words: "3 boats", cost_usd: 4 }, { words: "3 boats" }], "money is the owner's alone");
    assert.ok(!JSON.stringify(q.told).includes("a/y"), "each page only its own names");
    const later1 = createRiver(); later1.own("a", { open(ask, to) { to.tell(9); } }); const again = page(later1, "one", OWNER, ["a/x"]); assert.notEqual(later1.watch("one", OWNER, ["a/x"], () => {}).now["a/x"].v, p.told.at(-1).now["a/x"].v, "the first value of a new Void is called as none of the one before"); void again; later1.close();
    const told = p.told.length, number = p.told.at(-1).now["a/x"].v; s.to.get("x").tell({ words: "3 boats", cost_usd: 4 }); await until(() => p.told.length > told, "told again");
    assert.ok(number && p.told.at(-1).now["a/x"].v === number, "it says which value it renews");
    assert.deepEqual(["value" in p.told.at(-1).now["a/x"], p.sees("a/x").value.words], [false, "3 boats"], "the same value goes over the line once");
    river.leave("two"); p.look([]);
    await until(() => s.closed.length === 2, "it rests a moment later");
    p.look(["a/x"]); assert.deepEqual([p.sees("a/x").value.words, s.opened.length], ["3 boats", 3], "what still counts is there at once, and it is asked anew");
    // Who may not read a name gets nothing of it, and wakes nobody.
    s.opened.length = 0;
    for (const [id, who] of [["g", GUEST], ["v", VISITOR], ["n", null]]) { const g = page(river, id, who, ["a/secret", "b/z"]); assert.deepEqual([g.sees("a/secret").why, g.sees("b/z").why], ["That is private", LOOKING]); }
    assert.deepEqual([s.opened, open.opened], [[], ["z"]]);
    open.to.get("z").tell(7); await Bun.sleep(5); assert.equal(page(river, "g", GUEST, ["b/z"]).sees("b/z").value, 7);
    for (const bad of [null, "a", [1], ["A/x"], ["a\nb"], Array(401).fill("a")]) assert.equal(river.watch("one", OWNER, bad, () => {}).ok, false, JSON.stringify(bad)?.slice(0, 40));
    assert.equal((await river.read(["none/x"], 50))["none/x"].why, "Nothing here reads “none”");
    // Words that leave Void take the values of that moment, and other braces stay what they are.
    s.to.get("x").tell({ words: "4 boats", n: 4 }); s.to.get("y")?.lost("Gone");
    p.look(["a/x"]);
    assert.deepEqual(await river.fill("{a/x} left, {a/x | n} in all, {name} and { x: 1 }", OWNER), { text: "4 boats left, 4 in all, {name} and { x: 1 }", left_out: [] });
    // To others only what is for everybody, and no sums of money. `mix` is known to be private only after it was read.
    river.own("mix", { everybody: true, open(ask, { tell, live }) { live("a/x", (v) => tell(v.words)); } });
    p.look(["a/x", "b/sum"]); open.to.get("sum").tell({ words: "3 sold", cost_usd: 12 });
    assert.deepEqual(await river.fill("{a/x}, {mix}, {b/sum}, {b/sum | cost_usd}, {name}", null), { text: "(private), (private), 3 sold, (private), {name}", left_out: ["a/x", "mix", "b/sum"] });
    assert.deepEqual(await river.fill("{b/sum | cost_usd}", OWNER), { text: "12", left_out: [] });
    // A sum is all that stands beside `unit: "money"`, whatever its author called it.
    open.to.get("sum").tell({ words: "3 sold", price: { unit: "money", value: 777, words: "777", now: 777 } }); assert.deepEqual(await river.fill("{b/sum | price}, {b/sum | price.value}, {b/sum}", null), { text: "(private), (private), 3 sold", left_out: ["b/sum"] });
    assert.deepEqual([river.seenBy("b/sum", ADMIN).value, river.seenBy("b/sum", OWNER).value.price.value], [{ words: "3 sold", price: { unit: "money" } }, 777]);
    open.to.get("sum").tell({ words: "3 sold", cost_usd: 12 });
    const tool = createRiverTool({ river, springs: { trouble: () => ({ why: "inside" }), list: () => [] } });
    river.own("mix2", { everybody: true, open(ask, { tell, live }) { live("a/x", (v) => tell(v.words)); } });
    assert.deepEqual(Object.values((await tool.tool({ names: ["a/x", "mix2", "b/sum"], wait: 50 }, false)).now).map((x) => x.unknown ?? x.value), ["That is private", "That is private", { words: "3 sold" }]);
    river.close();
  }

  // ---- Springs, each a process of its own. Here without what holds them, so that this runs anywhere ----
  const loose = (dir) => ({ id }) => { const at = fs.mkdtempSync(path.join(dir, `${id}-`)); return { dir: at, child: spawn(process.execPath, [path.join(import.meta.dir, "spring-run.mjs")], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH } }) }; };
  {
    const dir = path.join(root, "springs"), file = path.join(root, "log.txt");
    fs.mkdirSync(dir); fs.writeFileSync(file, "one\n");
    let things = [];
    const river = createRiver({ quiet: 50, gather: 0 }), springs = createSprings({ river, things: () => things, stateDir: root, shipped: dir, start: loose(dir), pauses: 100, idle: 100, beat: 50, silence: 700 });
    const put = (id, code, more) => { things = [...things.filter((t) => t.id !== id), { id, data: { code, ...more } }]; springs.sync(); };
    const is = (name, what, why) => until(() => { const s = river.peek(name); return what(s) && s; }, why ?? name);

    // It is asked for before it is there. Then an agent writes it, and Void knows nothing of files.
    const release = river.hold("lines/last");
    assert.equal(river.peek("lines/last").why, "Nothing here reads “lines”");
    put("lines", `import fs from "node:fs";
      const last = () => fs.readFileSync(${JSON.stringify(file)}, "utf8").trim().split("\\n").at(-1);
      export default function ({ ask, tell }: { ask: string; tell: (v: unknown, how?: object) => void }) {
        const w = fs.watch(${JSON.stringify(path.dirname(file))}, () => tell(last(), { for: 60_000 }));
        tell(last(), { for: 60_000 });
        return () => w.close();
      }`);
    await is("lines/last", (s) => s.value === "one", "a new source, with no change of Void");
    fs.appendFileSync(file, "two\n"); await is("lines/last", (s) => s.value === "two", "told, not asked");
    // It is written anew while somebody looks.
    put("lines", `export default ({ tell }) => { tell("new") }`); await is("lines/last", (s) => s.value === "new", "the new one");
    // It falls: at once nothing is known, and it comes back.
    const [pid] = springs.pids(); process.kill(pid, "SIGKILL");
    await is("lines/last", (s) => !s.known && s.why === "What reads it stopped" && s.at, "a dead spring is seen at once");
    await is("lines/last", (s) => s.value === "new", "it starts again");
    assert.notEqual(springs.pids()[0], pid);
    // It hangs, and is ended.
    put("lines", `export default ({ tell }) => { tell("before"); setTimeout(() => { for (;;); }, 150); }`);
    await is("lines/last", (s) => s.value === "before"); await is("lines/last", (s) => s.why === "What reads it stopped", "one that hangs");
    assert.match(springs.trouble("lines").why, /did not answer any more/);
    // What does not work says so, to the person in plain words and to who wrote it in full.
    for (const [code, why, trouble] of [["export default (", "The program that reads it does not work", /./], ["export const a = 1", "The program that reads it does not work", /export default function/], [`export default () => { throw new Error("no such thing") }`, "It could not be read", /no such thing/],
      [`export default () => { throw "The sensor is off" }`, "The sensor is off", null], [`export default ({ every }) => every(50, async () => { throw "It is asleep" })`, "It is asleep", null], [`export default ({ tell }) => tell("x".repeat(70_000))`, "It is too long to be shown", null]]) {
      put("lines", code); await is("lines/last", (s) => s.why === why, `${code.slice(0, 50)} says ${why}`);
      if (trouble) assert.match(springs.trouble("lines").why, trouble); else assert.equal(springs.trouble("lines"), null);
    }
    // One that says no time, or nonsense, for how long: it never counts for good.
    for (const wrong of ["NaN", '"soon"', "null", "undefined * 1000", "-1", "0"]) { put("lines", `export default ({ tell }) => tell(1, { for: ${wrong} })`); await is("lines/last", (s) => s.why === "What reads it did not say for how long it counts", wrong); }
    put("lines", `export default ({ tell }) => tell(1, { for: 9000, at: "yesterday" })`); await is("lines/last", (s) => s.why === "What reads it did not say when that was");
    put("lines", `export default ({ tell }) => tell(7, { for: Infinity })`); await is("lines/last", (s) => s.value === 7); assert.equal(river.left("lines/last"), Infinity);
    // One that prints without end, or a line without end, is ended after a measured amount, and its name says why.
    for (const [how, why] of [[`console.log("x".repeat(100_000))`, "What reads it said more than Void takes"], [`process.stdout.write("{}\\n".repeat(30_000))`, "What reads it said more than Void takes"], [`process.stdout.write("x".repeat(100_000))`, "What reads it said more at once than Void takes"]]) {
      put("lines", `export default ({ tell }) => { tell("before"); setTimeout(() => { for (;;) ${how}; }, 100); }`);
      const began = process.cpuUsage(); await is("lines/last", (s) => s.why === why, `${how} says ${why}`);
      assert.match(springs.trouble("lines").why, new RegExp(why)); const { user } = process.cpuUsage(began); assert.ok(user < 1_500_000, `it took Void ${user / 1000} ms`);
    }
    // One that falls again and again is started less and less.
    put("lines", `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(path.join(root, "starts"))}, "x"); process.exit(1);`);
    await Bun.sleep(1500);
    const starts = fs.readFileSync(path.join(root, "starts"), "utf8").length; assert.ok(starts >= 3 && starts <= 6, `started ${starts} times in 1.5 s`);
    // A value lost and told again as it was is known again, and one told often goes out seldom.
    put("lines", `export default ({ tell, lost }) => { tell(1); setTimeout(() => lost("Gone"), 200); setTimeout(() => tell(1), 400); }`);
    await is("lines/last", (s) => s.why === "Gone"); await is("lines/last", (s) => s.value === 1, "back");
    // Computed from others, in code; and it follows them.
    put("half", `export default ({ ask, tell, live }) => live("lines/" + ask, (v) => tell({ words: v / 2 + " boats", state: "half" }, { for: Infinity }))`);
    const half = river.hold("half/last"); await is("half/last", (s) => s.value?.words === "0.5 boats");
    // Nobody looks: it rests, and its process ends. What waits keeps it awake.
    half(); await Bun.sleep(400); assert.equal(springs.list().find((s) => s.id === "half").runs, false); assert.equal(springs.list().find((s) => s.id === "lines").runs, true);

    // One process serves all names of a spring, so what one of them read may stand under any other. A guest gets none of it, nor what is made of it, as long as it runs; nor what it told then, also afterwards.
    {
      river.own("vault", { open(ask, { tell }) { tell("the owner's word", { for: 60_000 }); } });
      put("two", `let kept = "nothing"; export default ({ ask, tell, live, every }) => ask === "in" ? live("vault/a", (v) => { kept = v; tell("read"); }) : every(200, () => tell(kept, { for: 60_000 }))`, { for: "everybody" });
      put("third", `export default ({ tell, live }) => live("two/out", (v) => tell(v))`, { for: "everybody" });
      const g = page(river, "guest", GUEST, ["two/out", "third"]); await until(() => g.sees("two/out").value === "nothing" && g.sees("third").known, "a guest reads what is for everybody");
      const stop = river.hold("two/in"); await is("two/out", (s) => s.value === "the owner's word");
      await until(() => g.sees("two/out").why === "That is private" && g.sees("third").why === "That is private", "and nothing more once it holds something private");
      assert.ok(!JSON.stringify([g.told, page(river, "guest2", GUEST, ["two/out", "third"]).look(["two/out", "third"])]).includes("the owner's word"));
      stop(); await Bun.sleep(300); assert.equal(river.isOpen("two/out"), false, "also when the name that read it is closed");
      river.leave("guest"); river.leave("guest2"); const [out] = [river.hold("two/out")]; await is("two/out", (s) => s.known); out(); await until(() => !springs.list().find((s) => s.id === "two").runs, "its process ends");
      assert.deepEqual([river.peek("two/out").value, river.isOpen("two/out")], ["the owner's word", false], "the value that is kept from it");
      put("two", `export default ({ tell }) => tell("new")`, { for: "everybody" }); const now = river.hold("two/out"); await is("two/out", (s) => s.value === "new"); assert.equal(river.isOpen("two/out"), true, "a new process knows nothing of it"); now();
    }
    // One that fails while it is loaded is begun again, as one that falls: what it needs may be there a moment later.
    {
      const flag = path.join(root, "there"); put("slow", `import fs from "node:fs"; if (!fs.existsSync(${JSON.stringify(flag)})) throw new Error("not there yet"); export default ({ tell }) => tell("there")`);
      const off = river.hold("slow"); await is("slow", (s) => s.why === "The program that reads it does not work"); assert.match(springs.trouble("slow").why, /not there yet/);
      const more = river.hold("slow/b"); await is("slow/b", (s) => s.why === "The program that reads it does not work", "a name that comes meanwhile hears it, too");
      fs.writeFileSync(flag, ""); await is("slow", (s) => s.value === "there", "and it comes back by itself"); assert.equal(springs.trouble("slow"), null); off(); more();
    }

    // Keys: only those it names; and none is ever shown.
    fs.writeFileSync(path.join(root, "spring-secrets.env"), "BOAT_KEY=very-secret-9\nOTHER=not-for-you\n");
    const key = river.hold("key");
    put("key", `export default ({ tell }) => tell(1)`, { secrets: ["NOT_THERE"] }); await is("key", (s) => s.why === "Its key NOT_THERE is not there yet");
    put("key", `export default ({ tell, secrets }) => tell({ names: Object.keys(secrets), long: secrets.BOAT_KEY.length, env: JSON.stringify(process.env).includes("very-secret") })`, { secrets: ["BOAT_KEY"] });
    assert.deepEqual((await is("key", (s) => s.known)).value, { names: ["BOAT_KEY"], long: 13, env: false });
    for (const code of [`export default ({ tell, secrets }) => tell("key " + secrets.BOAT_KEY)`, `export default ({ secrets }) => { throw new Error(secrets.BOAT_KEY) }`, `export default ({ secrets }) => { console.log(secrets.BOAT_KEY); process.exit(1) }`]) {
      put("key", code, { secrets: ["BOAT_KEY"] }); await is("key", (s) => !s.known && s.why !== LOOKING); await until(() => springs.trouble("key"), "it is said"); assert.ok(!JSON.stringify([river.list(), springs.list()]).includes("very-secret"), code);
    }
    put("key", "export default ({ tell }) => tell(1)", { off: true }); await is("key", (s) => s.why === "Nothing here reads “key”"); assert.deepEqual([springs.get("key"), springs.has("key"), springs.has("none")], [null, true, false]);
    release(); key(); springs.close(); river.close();
  }

  // ---- What holds them, for real, where this computer has it ----
  let holds = true;
  const RUN = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`;
  try { execFileSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "bwrap", "--ro-bind", "/", "/", "--unshare-net", "true"], { stdio: "ignore", timeout: 10_000 }); } catch { holds = false; }
  {
    const state = path.join(root, "state"), way = path.join(root, "way"), box = (more, own = true) => held({ id: "a", own, ...more }, { stateDir: state });
    fs.mkdirSync(path.join(state, "kernel"), { recursive: true }); fs.symlinkSync(state, way);
    fs.mkdirSync(path.join(root, "plain/deep"), { recursive: true });
    for (const [n, to] of [["run", "/run"], ["x", "/tmp/.X11-unix"], ["later", path.join(RUN, "none-so-far")], ["twice", path.join(root, "later")], ["round", path.join(root, "round")], ["home", os.homedir()]]) fs.symlinkSync(to, path.join(root, n));
    assert.ok(box({ sees: [path.join(root, "plain")] }).args.includes(path.join(root, "plain")));
    // Not the home folder nor what holds it, nothing of Void's own, by whatever way: also when Void's own folder is given to it as a link.
    for (const sees of ["~", "/", "~/", path.dirname(os.homedir()), state, `${state}/kernel`, way, `${way}/kernel`, path.join(root, "home"), "relative", "~root/x", ""]) for (const own of [true, false]) assert.throws(() => box({ sees: [sees] }, own), undefined, `${sees} ${own}`);
    for (const p of [state, `${state}/kernel`, way]) assert.throws(() => held({ id: "a", sees: [p] }, { stateDir: way }), undefined, `${p}, when the state folder is a link`);
    // Nor any way to another program, nor keys and sign-ins, however it is written.
    for (const sees of ["$RUN/bus", "$RUN/systemd", "$RUN/herdr-core", "$RUN/none", `${RUN}/bus`, `${RUN}/../${path.basename(RUN)}/bus`, "/run", "/run/docker.sock", "/var/run/docker.sock", "/var/run", "/var", "/tmp", "/tmp/.X11-unix", "/tmp/.X11-unix/X0", "/var/lib/incus", "/proc/self/root", "/proc/1", "/dev/shm", path.join(root, "run"), path.join(root, "run/docker.sock"), path.join(root, "x"),
      "~/.config/void", "~/.ssh", "~/.gnupg", "~/.claude", "~/.config/gh/hosts.yml", "~/.config", "~/./.ssh/../.ssh", "~/.none", path.join(root, "home/.ssh"), path.join(root, "home/.none"), path.join(root, "later"), path.join(root, "twice")]) assert.throws(() => box({ sees: [sees] }), /may not see/, sees);
    assert.ok(!box({ sees: [path.join(root, "round")] }).args.includes(path.join(root, "round")), "a link to itself leads nowhere");
    // A folder with a socket in it, however deep.
    const s = net.createServer().listen(path.join(root, "plain/deep/s")); await new Promise((r) => s.once("listening", r));
    for (const p of ["plain", "plain/deep/s"]) assert.throws(() => box({ sees: [path.join(root, p)] }), /has a way to another program in it/, p);
    s.close();
    for (const net of ["yes", {}, ["localhost"], [3], ["a b:1"]]) assert.throws(() => box({ net }), /`net` is true, or a list/, JSON.stringify(net));
    assert.deepEqual(["github", "page", "terminal", "computer"].map((id) => Boolean(JSON.parse(fs.readFileSync(path.join(import.meta.dir, "../springs/springs.json"), "utf8"))[id].net)), [true, true, false, false]);
  }
  if (!holds) console.log("river.test.mjs: no bwrap and systemd here, so what holds a spring was not tried");
  else {
    const at = path.join(root, "seen"); fs.mkdirSync(at); fs.writeFileSync(path.join(at, "a.txt"), "there");
    let things = [];
    const river = createRiver(), springs = createSprings({ river, things: () => things, stateDir: path.join(root, "state"), pauses: 200 });
    const put = (id, code, more) => { things = [...things.filter((t) => t.id !== id), { id, data: { code, ...more } }]; springs.sync(); };
    put("box", `import fs from "node:fs"; import os from "node:os"; import { execFileSync } from "node:child_process";
      const no = (f) => { try { return f(); } catch (e) { return e.code ?? "no"; } };
      export default ({ tell }) => tell({ home: fs.readdirSync(os.homedir()), other: no(() => fs.readFileSync(${JSON.stringify(path.join(root, "log.txt"))}, "utf8")), seen: fs.readFileSync(${JSON.stringify(path.join(at, "a.txt"))}, "utf8"),
        write: no(() => fs.writeFileSync(${JSON.stringify(path.join(at, "b.txt"))}, "x")), env: Object.keys(process.env).sort(), others: fs.readdirSync("/proc").filter((d) => /^\\d+$/.test(d)).length, clean: no(() => execFileSync("true") && "ok") })`, { sees: [at] });
    const { value } = (await river.read(["box"], 15_000)).box;
    assert.ok(value.home.every((d) => !d.startsWith(".ssh") && !d.startsWith(".config")), value.home.join());
    assert.deepEqual([value.other, value.seen, value.write, value.others < 10, value.clean], ["ENOENT", "there", "EROFS", true, "ok"]);
    assert.ok(!value.env.some((k) => /TOKEN|SECRET|VOID/.test(k)), value.env.join());
    // It takes all the memory it can get: it is ended, and Void is not.
    put("fat", `const all = []; export default ({ tell }) => { setInterval(() => { all.push(Buffer.alloc(16 * 1024 * 1024, 1)); tell(all.length * 16); }, 110); }`);
    let had = 0; const fat = river.hold("fat", (s) => { if (s.known) had = Math.max(had, s.value); }); await until(() => river.peek("fat").why === "What reads it stopped", "ended at its limit", 20_000);
    assert.ok(had >= 64 && had <= 256, `it had ${had} MB`);
    fat();
    // Its scope says how many processes and how much of a processor it gets, and it gets no more.
    put("many", `import { spawn } from "node:child_process"; import fs from "node:fs";
      export default ({ tell }) => { let n = 0, no = 0; for (let i = 0; i < 150; i++) try { spawn("sleep", ["60"]).on("error", () => no++).on("spawn", () => n++); } catch { no++; }
        setTimeout(() => tell({ no, cpu: 0 }), 500); }`);
    const many = (await river.read(["many"], 15_000)).many; assert.ok(many.value?.no >= 20, `it began 150 programs: ${JSON.stringify(many)}`);
    put("hot", `import { Worker } from "node:worker_threads"; for (let i = 0; i < 4; i++) new Worker("let x = 0; for (;;) x++;", { eval: true });
      const from = performance.now(), used = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
      export default ({ every, tell }) => every(200, () => { const t = performance.now(); if (t > 3000) tell(used() / t); })`);
    let hot; const cook = river.hold("hot", (s) => { if (s.known) hot = s.value; }); await until(() => hot, "how much of a processor it had", 25_000); cook();
    assert.ok(hot < 1.35, `four that count as fast as they can had ${hot} processors`);

    // What it sees is the very folder that was looked at, whatever takes its place before it begins.
    {
      const there = path.join(root, "swap"), secret = path.join(root, "secret"); for (const [d, words] of [[there, "looked at"], [secret, "a key"]]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, "a"), words); }
      const b = held({ id: "swap", own: true, sees: [there] }, { stateDir: path.join(root, "state") }); fs.renameSync(there, `${there}-old`); fs.symlinkSync(secret, there);
      const child = spawn(b.command, b.args, { stdio: ["pipe", "pipe", "inherit", ...b.fds] }); b.close(); let out = ""; child.stdout.on("data", (d) => { out += d; });
      child.stdin.write(`${JSON.stringify({ id: "swap", dir: b.dir, code: `import fs from "node:fs"; export default ({ tell }) => tell(fs.readFileSync(${JSON.stringify(path.join(there, "a"))}, "utf8"))`, secrets: {} })}\n{"open":1,"ask":""}\n`);
      await until(() => /"value"|"trouble"/.test(out), "what it read", 15_000); child.stdin.end(); assert.match(out, /"value":"looked at"/, out);
    }
    // A Void that is gone, however it went, leaves nothing behind: no program, however busy, and no door.
    const marks = (state) => held({ id: "a" }, { stateDir: state }).args.find((a) => a.startsWith("--unit=")).slice(7).replace(/-a-[a-z0-9]+$/, ""), units = (mark) => execFileSync("systemctl", ["--user", "list-units", "--type=scope", "--plain", "--no-legend", `${mark}-*`], { encoding: "utf8" }).trim(), doors = (mark) => fs.readdirSync(RUN).filter((n) => n.startsWith(mark));
    for (const [n, signal] of ["SIGTERM", "SIGKILL"].entries()) {
      const state = path.join(root, `gone${n}`), mark = marks(state); fs.mkdirSync(state);
      const loop = (net) => ({ code: `export default ({ tell }) => { tell("busy"); setTimeout(() => { for (;;); }, 300); }`, ...(net && { net }) });
      const its = spawn(process.execPath, ["-e", `const { createRiver } = await import("${import.meta.dir}/river.mjs"), { createSprings } = await import("${import.meta.dir}/springs.mjs"); const river = createRiver(); createSprings({ river, stateDir: ${JSON.stringify(state)}, things: () => ${JSON.stringify([{ id: "door", data: loop(true) }, { id: "none", data: loop() }])} }); let n = 0; for (const x of ["door", "none"]) river.hold(x, (s) => { if (s.value === "busy" && ++n === 2) console.log("both"); }); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
      await new Promise((r) => its.stdout.once("data", r)); assert.deepEqual([units(mark).split("\n").length, doors(mark).length], [2, 1]); await Bun.sleep(500);
      its.kill(signal); await until(() => !units(mark) && !doors(mark).length, `nothing stays after ${signal}`, 6000);
    }
    // And what one left all the same goes when the next begins, by its exact name: of no other Void, and nothing else that is called alike.
    {
      const state = path.join(root, "left"), mark = marks(state), far = marks(path.join(root, "far")), names = [`${mark}-old-abcd1234`, `${mark}-old-abcd1234-x.y`, `${far}-old-abcd1234`]; fs.mkdirSync(state);
      const left = names.map((n) => { fs.writeFileSync(path.join(RUN, `${n}.sock`), ""); return spawn("systemd-run", ["--user", "--scope", "--quiet", "--collect", `--unit=${n}`, "sleep", "60"], { stdio: "ignore" }); });
      await until(() => units(mark).split("\n").length === 2 && units(far), "they run"); createSprings({ river: createRiver(), stateDir: state }).close();
      await until(() => !units(mark).includes(`${names[0]}.scope`) && !doors(mark).includes(`${names[0]}.sock`), "it is ended"); assert.ok(left[1].exitCode === null && left[2].exitCode === null && units(far)); assert.deepEqual([doors(mark), doors(far)], [[`${names[1]}.sock`], [`${names[2]}.sock`]]);
      for (const c of left) c.kill(); for (const n of names) fs.rmSync(path.join(RUN, `${n}.sock`), { force: true });
    }

    // Its network is its own. This computer is not there: no port, no socket without a file, no other program's.
    const heard = [], web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) { heard.push(new URL(req.url).pathname); return new Response("inside"); } }), bridge = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch() { heard.push("Void"); return new Response("Void"); } });
    const bare = spawn("python3", ["-c", `import socket,time; s=socket.socket(socket.AF_UNIX); s.bind("\\0${path.basename(root)}"); s.listen(); print("ready", flush=True); time.sleep(60)`], { stdio: ["ignore", "pipe", "ignore"] }); await new Promise((r) => bare.stdout.once("data", r));
    const web1 = `127.0.0.1:${web.port}`, reach = `import { execFileSync } from "node:child_process"; import fs from "node:fs"; import net from "node:net";
      const get = async (url, how) => { try { const r = await fetch(url, how); return r.headers.get("x-void-door") ?? await r.text(); } catch (e) { return e.code ?? "no"; } }, own = { proxy: "" };
      const dial = (to) => new Promise((done) => { const c = net.connect(to, () => { c.destroy(); done("reached"); }).on("error", (e) => done(e.code)); });
      const bare = () => { try { return execFileSync("python3", ["-c", 'import socket; s=socket.socket(socket.AF_UNIX); s.connect("\\\\0${path.basename(root)}"); print("reached")'], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return "no"; } };
      export default async ({ tell }) => tell({ web: await get("http://${web1}/a"), port: await dial({ host: "127.0.0.1", port: ${web.port} }), void: await get("http://127.0.0.1:${bridge.port}/mcp"), bare: bare(), bus: await dial({ path: "${process.env.XDG_RUNTIME_DIR}/bus" }), cards: fs.readdirSync("/sys/class/net").length && fs.readFileSync("/proc/net/dev", "utf8").split("\\n").slice(2).filter(Boolean).map((l) => l.trim().split(":")[0]) })`;
    const closed = [bridge.port], more = createSprings({ river, things: () => [{ id: "alone", data: { code: reach } }, { id: "out", data: { code: reach, net: true } }, { id: "named", data: { code: reach, net: [web1, `127.0.0.1:${bridge.port}`] } }], stateDir: path.join(root, "state"), closed });
    const got = await river.read(["alone", "out", "named"], 20_000), none = { port: "ECONNREFUSED", bare: "no", bus: "ENOENT", cards: ["lo"] };
    assert.ok(!["inside", "Void"].includes(got.alone.value?.web), JSON.stringify(got.alone));
    assert.deepEqual([got.alone.value, got.out.value, got.named.value], [{ ...none, web: got.alone.value.web, void: got.alone.value.void }, { ...none, web: "PRIVATE", void: "PRIVATE" }, { ...none, web: "inside", void: "PRIVATE" }]);
    assert.deepEqual(heard, ["/a"], "only what was named was reached");
    assert.deepEqual(more.list().filter((x) => x.own).map((x) => x.net), [undefined, [web1, `127.0.0.1:${bridge.port}`], true]);
    // And the internet is there: through the real door and the networks this computer really has. Only where a public address ends is changed, and that is here.
    const door = path.join(root, "door.mjs");
    fs.writeFileSync(door, `import net from "node:net"; import { hold } from "${import.meta.dir}/spring-door.mjs";
      await hold(process.argv.slice(2), { resolve: async (name) => [{ address: name === "six.example" ? "2606:4700:4700::1111" : name === "home.example" ? "192.168.0.1" : "140.82.121.4" }], connect: ({ host }) => net.connect({ host: "127.0.0.1", port: { "140.82.121.4": ${web.port}, "2606:4700:4700::1111": ${web.port} }[host] ?? ${bridge.port} }) });`);
    const wide = createSprings({ river, door, stateDir: path.join(root, "state"), closed, things: () => [{ id: "far", data: { net: true, code: `import net from "node:net"; const get = async (url) => { const r = await fetch(url); return r.headers.get("x-void-door") ?? await r.text(); };
      const tunnel = () => new Promise((done) => { const c = net.connect({ host: "127.0.0.1", port: 3128 }, () => c.write("CONNECT code.example:443 HTTP/1.1\\r\\n\\r\\n")); c.once("data", (d) => { done(String(d).split("\\r")[0]); c.destroy(); }).once("error", (e) => done(e.code)); });
      export default async ({ tell }) => tell([await get("http://code.example/far"), await get("http://six.example/six"), await get("http://home.example/"), await tunnel()])` } }] });
    const far = (await river.read(["far"], 20_000)).far; assert.deepEqual(far.value, ["inside", "inside", "PRIVATE", "HTTP/1.1 200 OK"], JSON.stringify(far));
    assert.deepEqual(heard, ["/a", "/far", "/six"], "it was reached, and nobody next to this computer"); wide.close();
    more.close(); springs.close(); river.close(); web.stop(true); bridge.stop(true); bare.kill();
    await until(() => !execFileSync("systemctl", ["--user", "list-units", "--plain", "--no-legend", `${marks(path.join(root, "state"))}-*`], { encoding: "utf8" }).trim(), "nothing of them stays");
    await until(() => !fs.readdirSync(process.env.XDG_RUNTIME_DIR).some((n) => n.startsWith(marks(path.join(root, "state")))), "nor of their doors");
  }
  console.log("river.test.mjs: passed");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
