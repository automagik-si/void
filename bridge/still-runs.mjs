/**
 * Which background commands of Claude Code still run, read from /proc. Each of them writes into a file with its own name,
 * `tasks/<id>.output`: while a process holds that file open to write, the command runs, or something it started.
 *
 * One that holds an op wait of this Void open only listens, and that is no work (at-work.mjs). Void knows the port each such line comes
 * from; /proc says whose it is.
 */
import fs from "node:fs";

const { readdir, readFile, readlink, lstat } = fs.promises;
const FILE = /\/tasks\/([\w-]+)\.output(?: \(deleted\))?$/;
const portOf = (address) => parseInt(address.split(":")[1], 16);

/** `socket:[…]`, as a process names it, of each line from one of the ports `lines` to the port `to`. */
async function socketsOf(lines, to, proc) {
  const all = await Promise.all(["tcp", "tcp6"].map((f) => readFile(`${proc}/net/${f}`, "utf8").catch(() => "")));
  return new Set(all.join("\n").split("\n").map((l) => l.trim().split(/\s+/)).filter((c) => /:/.test(c[1]) && lines.includes(portOf(c[1])) && portOf(c[2]) === to).map((c) => `socket:[${c[9]}]`));
}
const parentOf = async (pid, proc) => (await readFile(`${proc}/${pid}/stat`, "utf8").catch(() => "")).split(")").at(-1).trim().split(" ")[1];

/** Those of `ids` that run now, as a Map of id -> { listens }. Null when nobody can tell on this computer. `lines`: the ports from which op wait is held open at port `to`. */
export async function stillRun(ids, { lines = [], to, proc = "/proc" } = {}) {
  if (!(await readdir(`${proc}/self/fd`).catch(() => null))) return null;
  const wanted = new Set(ids), runs = new Map(), writes = new Map(), listens = [];
  const sockets = lines.length ? await socketsOf(lines, to, proc) : new Set();
  await Promise.all((await readdir(proc)).filter((p) => /^\d+$/.test(p)).map(async (pid) => {
    for (const fd of await readdir(`${proc}/${pid}/fd`).catch(() => [])) { // somebody else's, or it just ended
      const at = `${proc}/${pid}/fd/${fd}`, file = await readlink(at).catch(() => ""), id = FILE.exec(file)?.[1];
      if (sockets.has(file)) listens.push(pid);
      if (!wanted.has(id) || !((await lstat(at).catch(() => null))?.mode & 0o200)) continue; // whoever only reads it is not the command
      writes.set(pid, id);
      runs.set(id, { listens: false });
    }
  }));
  // From whoever holds the line up to the command it belongs to.
  for (let pid of listens) {
    while (pid > 1 && !writes.has(pid)) pid = await parentOf(pid, proc);
    if (writes.has(pid)) runs.get(writes.get(pid)).listens = true;
  }
  return runs;
}
