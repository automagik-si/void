/**
 * One Firecracker microVM per purpose. The agent's programs, its copy of the code and its disk are inside;
 * the machine has no network card. The only ways through are two channels that end in this folder's sockets:
 * the host asks the inside (vm/guest.mjs), and the inside reaches its model through purpose-net.mjs's proxy.
 *
 *   bun purpose-vm.mjs run DIR …  boots DIR's machine and shows its agent on this terminal, until the agent ends
 *
 * It needs no root: only /dev/kvm. Firecracker itself runs in a bubblewrap jail with nothing but its own files.
 */

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createProxy } from "./purpose-net.mjs";

const BOOT = "console=ttyS0 quiet loglevel=3 reboot=k panic=-1 i8042.noaux i8042.nomux i8042.dumbkbd root=/dev/vda ro rootfstype=squashfs init=/init";

const sh = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 120_000 }, (err, _out, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve()));
});

/** The files every machine starts from. Null when this computer cannot run one. */
export function machineFiles(dir) {
  const files = { firecracker: path.join(dir, "firecracker"), kernel: path.join(dir, "vmlinux"), base: path.join(dir, "base.sqfs") };
  try {
    for (const f of Object.values(files)) fs.accessSync(f, fs.constants.R_OK);
    fs.accessSync("/dev/kvm", fs.constants.R_OK | fs.constants.W_OK);
  } catch { return null; }
  return files;
}

// A read-only disk made from `from` ([source, name inside]), kept until a source changes.
const making = new Map();
function pack(dir, name, from) {
  const key = createHash("sha256").update(JSON.stringify(from.map(([f, to, stamp]) => {
    const s = fs.statSync(f);
    return [f, to, stamp || [s.size, s.mtimeMs]];
  }))).digest("hex").slice(0, 16);
  const file = path.join(dir, `${name}-${key}.sqfs`);
  // Used now. What no purpose used for longer than one can last is left from an older version.
  try { fs.utimesSync(file, new Date(), new Date()); return Promise.resolve(file); } catch {}
  for (const f of fs.readdirSync(dir).filter((f) => f.startsWith(`${name}-`) && f.endsWith(".sqfs")).map((f) => path.join(dir, f))) {
    if (Date.now() - fs.statSync(f).mtimeMs > 48 * 3600_000) fs.rmSync(f);
  }
  if (!making.has(file)) {
    making.set(file, (async () => {
      const tree = fs.mkdtempSync(path.join(dir, `${name}-`));
      try {
        fs.chmodSync(tree, 0o755); // inside, another user reads it
        for (const [f, to] of from) {
          fs.mkdirSync(path.dirname(path.join(tree, to)), { recursive: true });
          await sh("cp", ["-rL", "--reflink=auto", "--", f, path.join(tree, to)]);
        }
        await sh("mksquashfs", [tree, `${tree}.new`, "-all-root", "-comp", "lz4", "-noappend", "-quiet", "-no-progress"]);
        fs.renameSync(`${tree}.new`, file);
      } finally { fs.rmSync(tree, { recursive: true, force: true }); }
      return file;
    })().finally(() => making.delete(file)));
  }
  return making.get(file);
}

// A program is a file, or { root, bin }: a folder and the program in it. A folder's own date does not tell a new version.
function program(name, at) {
  if (typeof at === "string") return [at, name];
  const s = fs.statSync(at.bin);
  return [at.root, name, [at.bin, s.size, s.mtimeMs, s.ctimeMs]];
}

/** The disk with one agent's program and the inside half of this file. */
export const toolsDisk = (dir, { bun, ...agent }) =>
  pack(dir, "tools", [[bun, "bun"], ...Object.entries(agent).map(([name, at]) => program(name, at)), ...["vm/init", "vm/guest.mjs", "copilot-hook.sh", "copilot-hide-patches.mjs", "copilot-no-tick.mjs", "codex-run.mjs"].map((f) => [path.join(import.meta.dirname, f), path.basename(f)])]);

/** The disk with the packages the repository's tests need: [folder, its place in the copy, lock file]. */
export const modulesDisk = async (dir, folders) =>
  folders.length && pack(dir, "modules", folders.map(([from, to, lock]) => [from, to, createHash("sha256").update(fs.readFileSync(lock)).digest("hex")]));

/** The agent's own disk, holding what `tree` holds. It takes room on this computer only as it fills. */
export async function agentDisk(tree, file, gb) {
  await sh("mkfs.ext4", ["-q", "-F", "-E", "root_owner=1000:1000,lazy_itable_init=1,nodiscard", "-J", "size=16", "-d", tree, file, `${gb}G`]);
}

// ---- One machine ----
// DIR/machine.json: { agent, files, disks: [paths], cpus, mb, program: { argv, env }, log: { from, to } }

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

function boot(dir, { proxy = false } = {}) {
  const m = readJson(path.join(dir, "machine.json"));
  const sock = path.join(dir, "v.sock");
  for (const f of [sock, `${sock}_1080`]) fs.rmSync(f, { force: true });
  fs.writeFileSync(path.join(dir, "fc.json"), JSON.stringify({
    "boot-source": { kernel_image_path: m.files.kernel, boot_args: BOOT },
    drives: [m.files.base, ...m.disks].map((p, i) => ({ drive_id: `d${i}`, path_on_host: p, is_root_device: i === 0, is_read_only: i !== 2 })),
    "machine-config": { vcpu_count: m.cpus, mem_size_mib: m.mb },
    vsock: { guest_cid: 3, uds_path: sock },
  }));
  const [tools, own, ...more] = m.disks;
  const out = fs.openSync(path.join(dir, "console.log"), "w", 0o600);
  const child = spawn("bwrap", [
    "--die-with-parent", "--unshare-all", "--new-session", "--clearenv", "--cap-drop", "ALL",
    "--dev", "/dev", "--dev-bind", "/dev/kvm", "/dev/kvm", "--tmpfs", "/tmp",
    ...[m.files.firecracker, m.files.kernel, m.files.base, tools, ...more].flatMap((f) => ["--ro-bind", f, f]),
    "--bind", dir, dir, "--bind", own, own, "--ro-bind", path.join(dir, "machine.json"), path.join(dir, "machine.json"),
    "--", m.files.firecracker, "--no-api", "--config-file", path.join(dir, "fc.json"),
  ], { stdio: ["ignore", out, out] });
  fs.closeSync(out);
  const server = proxy ? createProxy({ agent: m.agent }).listen(`${sock}_1080`) : null;
  const ended = new Promise((resolve) => { child.on("error", resolve); child.on("exit", resolve); });
  return { m, ended, stop() { server?.close(); child.kill("SIGKILL"); return ended; } };
}

/** One request to a machine's inside. Resolves with the open connection once the inside has it. */
export function dial(dir, ask, { wait = 0 } = {}) {
  const until = Date.now() + wait;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const c = net.connect(path.join(dir, "v.sock"));
      let head = "";
      const again = (err) => { c.destroy(); if (Date.now() < until) setTimeout(attempt, 40); else reject(err || new Error("the machine does not answer")); };
      c.once("error", again).once("close", again);
      c.on("connect", () => c.write("CONNECT 52\n"));
      c.on("readable", function first() {
        for (let b; (b = c.read(1)); ) {
          if (b[0] !== 10) { head += b.toString("latin1"); continue; }
          c.off("readable", first).off("error", again).off("close", again);
          if (!head.startsWith("OK ")) return again();
          c.on("error", () => {});
          c.write(`${JSON.stringify(ask)}\n`);
          return resolve(c);
        }
      });
    };
    attempt();
  });
}

async function answer(dir, ask, opts) {
  const c = await dial(dir, ask, opts);
  const parts = [];
  for await (const d of c) parts.push(d);
  const all = Buffer.concat(parts);
  const nl = all.indexOf(10);
  if (nl === -1) throw new Error("the machine did not answer");
  return { ...JSON.parse(all.toString("utf8", 0, nl)), body: all.subarray(nl + 1) };
}

export const put = (dir, file, text) => answer(dir, { op: "put", path: file, text });

/** Has a running machine write its disk. Ending its terminal ends it at once, with whatever it had not written. */
export const save = (dir) => Promise.race([answer(dir, { op: "end" }).catch(() => {}), Bun.sleep(5000)]);

/** Starts a machine that is off, without its agent, for `use(run)`: `run(argv)` gives a program's output. */
export async function onDisk(dir, env, use) {
  const vm = boot(dir);
  try {
    const result = await use(async (argv) => {
      const r = await answer(dir, { op: "exec", argv, env }, { wait: 15_000 });
      if (r.code !== 0 || r.body.length !== r.size) throw new Error(`${argv[0]} in the machine: ${r.error || r.body.toString().trim() || r.code}`);
      return r.body;
    });
    await save(dir);
    return result;
  } finally { await vm.stop(); }
}

async function run(dir) {
  const vm = boot(dir, { proxy: true });
  const size = () => ({ cols: process.stdout.columns || 120, rows: process.stdout.rows || 40 });
  const off = () => Promise.race([save(dir), vm.ended]).then(() => vm.stop());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => off().then(() => process.exit(1)));
  try {
    const { from, to } = vm.m.log;
    const log = await dial(dir, { op: "log", path: from }, { wait: 15_000 });
    const file = fs.createWriteStream(to, { flags: "a" });
    log.pipe(file);
    const tty = await dial(dir, { op: "pty", ...vm.m.program, ...size() });
    process.stdin.setRawMode?.(true);
    process.stdin.pipe(tty);
    tty.pipe(process.stdout, { end: false });
    process.stdout.on("resize", () => dial(dir, { op: "resize", ...size() }).catch(() => {}));
    await Promise.race([new Promise((r) => tty.on("close", r)), vm.ended]);
    await Bun.sleep(120); // the log's last lines
  } finally { await off(); }
}

if (import.meta.main && process.argv[2] === "run") {
  await run(process.argv[3]).catch((err) => { console.error(`The agent's machine did not start: ${err.message}`); process.exitCode = 1; });
  process.stdin.setRawMode?.(false);
  process.exit();
}
