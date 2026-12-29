/** Which background commands run, and which only listen: with real processes and a real line to a server. `bun bridge/still-runs.test.mjs` */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stillRun } from "./still-runs.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-still-runs-")), tasks = path.join(dir, "tasks"), alive = [];
fs.mkdirSync(tasks);
const file = (id) => path.join(tasks, `${id}.output`);
/** As Claude Code starts a command in the background: a shell that writes into its file. */
function begins(id, command, ...args) {
  const out = fs.openSync(file(id), "a"), child = spawn("bash", ["-c", command, "bash", ...args], { stdio: ["ignore", out, out], detached: true });
  fs.closeSync(out);
  alive.push(child);
  return child;
}
async function until(what, is) { for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(10)) if (await is()) return; assert.fail(`not in time: ${what}`); }
const over = (child, signal) => new Promise((done) => { child.once("exit", done); process.kill(-child.pid, signal); });
const runs = async (ids, more) => Object.fromEntries([...(await stillRun(ids, more))].map(([id, { listens }]) => [id, listens ? "listens" : "runs"]).sort());
// It holds each line until it is told otherwise, as op wait does.
const lines = new Set(), answers = [];
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, async fetch(req, srv) { const { port } = srv.requestIP(req); lines.add(port); await new Promise((go) => answers.push(go)); lines.delete(port); return new Response("over"); } });
try {
  const paints = begins("b1", "sleep 60 | cat"), short = begins("b2", "echo done");
  await new Promise((done) => (short.exitCode === null ? short.once("exit", done) : done()));
  const reader = spawn("tail", ["-f", file("b2")], { stdio: "ignore", detached: true });
  alive.push(reader);
  await until("the reader", () => fs.readdirSync(`/proc/${reader.pid}/fd`).some((fd) => { try { return fs.readlinkSync(`/proc/${reader.pid}/fd/${fd}`) === file("b2"); } catch { return false; } }));
  assert.deepEqual(await runs(["b1", "b2", "b9"]), { b1: "runs" }, "one ended and is only read, and one never was");
  assert.deepEqual(await runs(["b2"]), {}, "nobody asked for the other");
  // The shell is gone, and what it started still writes
  const leaves = begins("b3", "sleep 60 & exit 0");
  await new Promise((done) => (leaves.exitCode === null ? leaves.once("exit", done) : done()));
  assert.deepEqual(await runs(["b3"]), { b3: "runs" });
  await over(paints, "SIGKILL");
  assert.deepEqual(await runs(["b1"]), {}, "killed");

  // One holds a line to this server, deep inside, with its words going elsewhere; another one's line goes to another server
  const ears = begins("e1", 'while x=$(curl -fsS "$1" 2>/dev/null); do :; done', server.url.href), other = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: () => new Promise(() => {}) });
  begins("e2", 'echo "$(curl -fsS "$1")"', other.url.href);
  await until("the line", () => lines.size === 1);
  const now = () => ({ lines: [...lines], to: server.port });
  assert.deepEqual(await runs(["e1", "e2"], now()), { e1: "listens", e2: "runs" });
  assert.deepEqual(await runs(["e1"], { lines: [], to: server.port }), { e1: "runs" }, "no line is held, so nothing is known of a listening");
  assert.deepEqual(await runs(["e1"], { ...now(), to: other.port }), { e1: "runs" }, "a line to somebody else");
  answers.shift()();
  await until("the next line", () => answers.length === 1 && lines.size === 1);
  assert.deepEqual(await runs(["e1"], now()), { e1: "listens" }, "and again");
  await over(ears, "SIGKILL");
  assert.deepEqual(await runs(["e1"], now()), {});
  other.stop(true);

  assert.equal(await stillRun(["b3"], { proc: path.join(dir, "none") }), null, "a computer that does not say it");
  console.log("still-runs.test.mjs: all passed");
} finally {
  for (const c of alive) try { process.kill(-c.pid, "SIGKILL"); } catch {}
  server.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
