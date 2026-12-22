// A purpose's microVM: what is inside, what cannot get out, and that work outlives the machine.
// Needs the files of scripts/vm-setup.sh and /dev/kvm; says so and passes where they are missing (the Lander's box).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentDisk, dial, machineFiles, modulesDisk, onDisk, put, save, toolsDisk } from "./purpose-vm.mjs";

const vmDir = process.env.VOID_VM_DIR || path.join(os.homedir(), ".local", "share", "void", "vm");
const files = machineFiles(vmDir);
assert.equal(machineFiles("/nonexistent"), null);
if (!files) {
  console.log(`purpose-vm.test.mjs: SKIPPED, this computer has no microVM files in ${vmDir}`);
  process.exit(0);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-vm-"));
const dir = path.join(root, "m");
const env = { HOME: "/data/home", PATH: "/opt/void:/usr/bin:/bin" };
const work = "/data/work";
let runner;
try {
  // Its own small tools disk, in its own folder: a stand-in for Claude Code is enough here.
  const claude = path.join(root, "claude");
  fs.writeFileSync(claude, "#!/bin/sh\necho size $(stty size)\nread line\necho \"got $line\"\nstty -echo\nread line\n", { mode: 0o755 });
  const packages = path.join(root, "packages");
  fs.mkdirSync(packages);
  fs.writeFileSync(path.join(packages, "pkg"), "original");
  const [tools, modules, none] = await Promise.all([
    toolsDisk(root, { bun: fs.realpathSync(process.execPath), claude }),
    modulesDisk(root, [[packages, "bridge", path.join(packages, "pkg")]]),
    modulesDisk(root, []),
  ]);
  assert.ok(!none);
  assert.equal(await toolsDisk(root, { bun: fs.realpathSync(process.execPath), claude }), tools, "made once");

  const tree = path.join(root, "tree");
  fs.mkdirSync(path.join(tree, "home"), { recursive: true });
  fs.mkdirSync(path.join(tree, "work", "bridge"), { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", path.join(tree, "work"), ...args]);
  git("init", "-q");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.fsync", "all"]]) git("config", k, v);
  fs.mkdirSync(dir);
  const disk = path.join(dir, "disk.ext4");
  await agentDisk(tree, disk, 1);
  fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({
    files, disks: [tools, disk, modules], cpus: 2, mb: 1024,
    log: { from: "/data/home/log", to: path.join(root, "log") },
    program: { argv: ["/opt/void/claude"], env: { ...env, TERM: "xterm" } },
  }));

  const all = (commands) => onDisk(dir, env, async (run) => {
    const out = [];
    for (const argv of commands) out.push(String(await run(argv)));
    return out;
  });

  // 1. Inside: another user, no network card, a system it cannot change, and no way to speak for the host
  const see = (script) => ["sh", "-c", `{ ${script}; } 2>&1; true`];
  const [who, net, system, pkg, socket, out] = await all([
    see("id -u; pwd"), see("cat /proc/net/dev"), see("echo x > /etc/x"),
    see("cat bridge/node_modules/pkg; echo x > bridge/node_modules/pkg"),
    see("socat -u OPEN:/dev/null UNIX-CONNECT:/run/void.sock"),
    see("timeout 3 curl -sS https://api.anthropic.com; ls /home /mnt /opt"),
  ]);
  assert.equal(who, `1000\n${work}\n`);
  assert.deepEqual([...net.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]).filter((n) => n !== "dummy0"), ["lo"]);
  assert.match(system, /Read-only/);
  assert.match(pkg, /^original[\s\S]*Read-only/);
  assert.match(socket, /Permission denied/);
  assert.match(out, /Could not resolve|resolve host|Resolving timed out/i);

  // 2. A command that fails is an error, and says why
  await assert.rejects(all([["ls", "/nowhere"]]), /nowhere/);

  // 3. The terminal: its size, both ways, the log as it is written, and a file put in while it runs
  runner = spawn(process.execPath, [path.join(import.meta.dirname, "purpose-vm.mjs"), "run", dir], { stdio: ["pipe", "pipe", "inherit"] });
  let shown = "";
  runner.stdout.on("data", (d) => (shown += d));
  const until = async (what, f) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(40)) if (f()) return;
    assert.fail(`${what}; shown: ${shown}`);
  };
  await until("it starts", () => shown.includes("size 40 120"));
  runner.stdin.write("hello\r");
  await until("it hears", () => shown.includes("got hello"));
  await put(dir, "/data/home/given", "new sign-in");
  const ask = async (script) => {
    const c = await dial(dir, { op: "exec", argv: ["sh", "-c", script], env });
    let all = "";
    for await (const d of c) all += d;
    return all.slice(all.indexOf("\n") + 1);
  };
  assert.equal(await ask("cat ~/given; stat -c ' %a %u' ~/given; echo line >> ~/log"), "new sign-in 600 1000\n");
  await until("the log comes out", () => fs.readFileSync(path.join(root, "log"), "utf8") === "line\n");

  // 4. Pulling the plug right after a commit keeps the commit; what was saved first is kept as well
  await ask("echo saved > saved.txt");
  await save(dir);
  const id = (await ask("echo a > a.txt && git add a.txt && git commit -qm work && git rev-parse HEAD")).trim();
  const gone = new Promise((r) => runner.on("exit", r));
  runner.kill("SIGKILL");
  await gone;
  const [head, fsck, saved] = await all([["git", "rev-parse", "HEAD"], ["git", "fsck", "--full"], ["cat", "saved.txt"]]);
  assert.equal(head.trim(), id);
  assert.equal(fsck, "");
  assert.equal(saved, "saved\n");

  console.log("purpose-vm.test.mjs: all 4 suites passed");
} finally {
  runner?.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
