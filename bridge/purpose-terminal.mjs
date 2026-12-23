/**
 * Where a purpose's agent runs: Claude Code or Codex in an `hc` terminal, inside its own microVM (purpose-vm.mjs)
 * when this computer can run one, and otherwise inside a bubblewrap jail. Only this file knows which.
 *
 * The jail holds the whole program, its file tools included, not only its shell commands:
 * it writes in its own copy (and a private /tmp), home folders, other disks and the sockets
 * under /run are not there, and its network is its own (purpose-net.mjs).
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCopilotTerminal, hookSettings } from "./copilot-terminal.mjs";
import { AGENTS, DEFAULT_AGENT, locate, ready } from "./purpose-agents.mjs";
import { agentDisk, machineFiles, modulesDisk, onDisk, put, save, toolsDisk } from "./purpose-vm.mjs";

const VM = path.join(import.meta.dirname, "purpose-vm.mjs");
const NET = path.join(import.meta.dirname, "purpose-net.mjs");
const RUNNER = path.join(import.meta.dirname, "codex-run.mjs");
const BRIDGE_FILES = [NET, ...["copilot-hook.sh", "copilot-hide-patches.mjs", "copilot-no-tick.mjs", "codex-run.mjs"].map((f) => path.join(import.meta.dirname, f))];
const HIDDEN = ["/home", "/root", "/run", "/var/lib", "/var/tmp", "/mnt", "/media", "/srv"];
// What the repository's tests need and a clone does not have.
export const MODULES = ["bridge/node_modules", "web/app/node_modules"];
const BIN = "/tmp/.void-bin"; // bun under its own name, whatever its file is called here

// Inside a microVM. The agent's disk holds its copy and its home; its programs are on a read-only one.
const IN = { copy: "/data/work", home: "/data/home", log: "/data/home/hooks.jsonl", tools: "/opt/void" };
const SIZE = { cpus: 4, mb: 4096, gb: 8 };

// Both leave a log that Void follows from outside, and a purpose is never opened again once its program is gone.
const PROGRAM = { hooks: true, takesPrompt: true, resumes: false };
const TERM_ENV = { TERM: "xterm-256color", COLORTERM: "truecolor", SHELL: "/bin/bash" };
const agentOf = (p) => AGENTS[p.agent || DEFAULT_AGENT];
const inConfig = (agent, file = "") => path.join(IN.home, agent.configName, file);

const run = (file, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024, ...opts },
    (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)));
});

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };

/**
 * bwrap's arguments. `ro` and `rw` are paths that appear inside as they are outside; `mounts` are
 * [from, to] pairs, read-only; `hide` are more folders that are not to be there.
 */
export function jailArgs({ home, copy, ro = [], rw = [], mounts = [], hide = [], env = {} }) {
  // Parents first: a folder mounted over its parent would bring its content back.
  const hidden = [...new Set([...HIDDEN, home, ...hide])].filter((d) => fs.existsSync(d)).sort();
  return [
    "--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-net",
    "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc",
    "--tmpfs", "/tmp",
    ...hidden.flatMap((d) => ["--tmpfs", d]),
    ...ro.flatMap((p) => ["--ro-bind", p, p]),
    ...[copy, ...rw].flatMap((p) => ["--bind", p, p]),
    ...mounts.flatMap(([from, to]) => ["--ro-bind", from, to]),
    // Last, so that writing outside is refused instead of going to a folder that vanishes.
    ...hidden.flatMap((d) => ["--remount-ro", d]),
    "--clearenv",
    ...Object.entries({ HOME: home, TMPDIR: "/tmp", ...env }).flatMap(([k, v]) => ["--setenv", k, v]),
    "--chdir", copy,
  ];
}

export function createPurposeHost({ env: inherited = process.env, home = os.homedir() } = {}) {
  // Started from an hc terminal, hc would sign an answer as that agent's instead of the person's.
  const { HC_TERMINAL_ID, HC_SCOPE, ...env } = inherited;
  const where = { env, home };
  const configDir = (p) => path.join(p.runDir, "config");
  const given = new Map(); // purpose id -> the sign-in its copy holds
  const vmDir = env.VOID_VM_DIR || path.join(home, ".local", "share", "void", "vm");
  // Asked of the purpose, not of the computer: one that began in a jail stays there after an update.
  const inVm = (p) => fs.existsSync(path.join(p.copy, "machine.json"));

  const need = (r) => { if (r.why) throw new Error(r.why); return r; };

  // The agent can write in this folder, so nothing in it is read or followed: a new file replaces the old.
  function giveSignIn(p, mine) {
    const file = path.join(configDir(p), agentOf(p).signInFile);
    const next = `${file}.${randomUUID()}`;
    fs.writeFileSync(next, agentOf(p).signInText(mine), { mode: 0o600, flag: "wx" });
    fs.renameSync(next, file);
    given.set(p.id, JSON.stringify(mine));
  }

  const bun = fs.realpathSync(process.execPath);

  function jail(p, { extraEnv = {}, ro = [], rw = [], mounts = [] } = {}) {
    return jailArgs({
      home, copy: p.copy, rw, hide: Object.values(AGENTS).map((a) => a.dir(where)), mounts: [...mounts, [bun, `${BIN}/bun`]],
      ro: [...ro, bun],
      env: { PATH: `${BIN}:/usr/local/bin:/usr/bin:/bin`, LANG: env.LANG || "C.UTF-8", ...extraEnv },
    });
  }

  function program(p) {
    const agent = agentOf(p);
    const { root, bin } = need(locate(agent, where)); // not its sign-in: this also picks up an agent that already runs
    const config = configDir(p);
    const args = jail(p, {
      // The run folder is read-only inside, so the agent cannot swap the log or the settings Void uses.
      ro: [root, ...BRIDGE_FILES, p.runDir],
      rw: [config, p.logPath],
      mounts: MODULES.map((m) => [path.join(p.repoRoot, m), path.join(p.copy, m)])
        .filter(([from, to]) => fs.existsSync(from) && fs.existsSync(path.dirname(to)))
        .map(([from, to]) => [fs.realpathSync(from), to]),
      extraEnv: { ...TERM_ENV, ...agent.env(config) },
    });
    return {
      ...PROGRAM,
      argv: (cfg, { prompt }) => [
        bun, NET, "out", agent.id, "bwrap", ...args, "--", bun, NET, "in",
        ...agent.argv({ bin, bun, runner: RUNNER, log: p.logPath, brief: cfg.briefPath, settings: cfg.settingsPath, model: p.model, prompt }),
      ],
    };
  }

  const vmEnv = { HOME: IN.home, PATH: `${IN.tools}:/usr/local/bin:/usr/bin:/bin`, LANG: "C.UTF-8", TMPDIR: "/tmp", TZ: Intl.DateTimeFormat().resolvedOptions().timeZone };

  // The copy moves onto the machine's own disk; what stays in its folder here is that disk.
  async function makeMachine(p, files, { found, mine }) {
    const agent = agentOf(p);
    const tree = `${p.copy}.tree`;
    const inside = (f) => path.join(tree, path.relative("/data", f));
    const [tools, modules] = await Promise.all([
      toolsDisk(vmDir, { bun, [agent.id]: found }),
      modulesDisk(vmDir, MODULES.map((m) => [path.join(p.repoRoot, m), path.dirname(m), path.join(p.repoRoot, path.dirname(m), "bun.lock")])
        .filter(([from, , lock]) => fs.existsSync(from) && fs.existsSync(lock)).map(([from, ...rest]) => [fs.realpathSync(from), ...rest])),
    ]);
    try {
      fs.mkdirSync(inside(inConfig(agent)), { recursive: true, mode: 0o700 });
      // A commit is on the disk once git says so, however the machine ends.
      await run("git", ["-C", p.copy, "config", "core.fsync", "all"]);
      fs.renameSync(p.copy, inside(IN.copy));
      fs.mkdirSync(p.copy, { mode: 0o700 });
      const brief = fs.readFileSync(p.briefPath, "utf8");
      for (const [name, text] of Object.entries({ ...agent.config(where, { copy: IN.copy, brief }), [agent.signInFile]: agent.signInText(mine) })) {
        fs.writeFileSync(inside(inConfig(agent, name)), text, { mode: 0o600 });
      }
      fs.copyFileSync(p.briefPath, inside(`${IN.home}/brief.md`));
      fs.writeFileSync(inside(`${IN.home}/settings.json`), JSON.stringify({ ...agent.settings, ...hookSettings(IN.log, `${IN.tools}/copilot-hook.sh`, `${IN.tools}/bun`) }));
      const disk = path.join(p.copy, "disk.ext4");
      await agentDisk(tree, disk, SIZE.gb);
      given.set(p.id, JSON.stringify(mine));
      fs.writeFileSync(path.join(p.copy, "machine.json"), JSON.stringify({
        agent: agent.id, files, disks: [tools, disk, ...(modules ? [modules] : [])], cpus: SIZE.cpus, mb: SIZE.mb, log: { from: IN.log, to: p.logPath },
      }), { mode: 0o600 });
    } finally { fs.rmSync(tree, { recursive: true, force: true }); }
  }

  const machineProgram = (p) => ({
    ...PROGRAM,
    argv: (cfg, { prompt }) => {
      const agent = agentOf(p);
      const { root, bin } = need(locate(agent, where));
      const file = path.join(p.copy, "machine.json");
      const proxy = "http://127.0.0.1:1080";
      fs.writeFileSync(file, JSON.stringify({
        ...readJson(file),
        program: {
          argv: agent.argv({
            bin: path.join(IN.tools, agent.id, path.relative(root, bin)), bun: `${IN.tools}/bun`, runner: `${IN.tools}/codex-run.mjs`,
            log: IN.log, brief: `${IN.home}/brief.md`, settings: `${IN.home}/settings.json`, model: p.model, prompt,
          }),
          env: { ...vmEnv, ...TERM_ENV, ...agent.env(inConfig(agent)), HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1" },
        },
      }), { mode: 0o600 });
      return [bun, VM, "run", p.copy, cfg.settingsPath]; // the last one is how Void knows its own terminal
    },
  });

  return {
    /** Why this agent cannot start here, in words for the person. Null when it can. */
    refuse: (id) => ready(AGENTS[id], where).why || null,

    /** What `git fetch` takes to bring its commits in. */
    source: (p) => (inVm(p) ? path.join(p.copy, "work.bundle") : p.copy),

    /** How many agents may run at once. Only a machine limits the memory and processor one can take. */
    max: () => (machineFiles(vmDir) ? 4 : 1),

    /** Where the agent finds its copy. */
    copy: (p) => (machineFiles(vmDir) ? IN.copy : p.copy),

    /** Once, before the first start. */
    async prepare(p) {
      const agent = agentOf(p);
      const have = need(ready(agent, where));
      const files = machineFiles(vmDir);
      if (files) return makeMachine(p, files, have);
      fs.mkdirSync(configDir(p), { recursive: true, mode: 0o700 });
      const brief = fs.existsSync(p.briefPath) ? fs.readFileSync(p.briefPath, "utf8") : "";
      for (const [name, text] of Object.entries(agent.config(where, { copy: p.copy, brief }))) fs.writeFileSync(path.join(configDir(p), name), text, { mode: 0o600 });
      giveSignIn(p, have.mine);
    },

    /** Passes on a sign-in that another session of the same program renewed. Only ever reads the person's file. */
    async signIn(p) {
      const agent = agentOf(p);
      const { mine } = agent.signIn(where);
      if (!mine || given.get(p.id) === JSON.stringify(mine)) return;
      if (inVm(p)) {
        await put(p.copy, inConfig(agent, agent.signInFile), agent.signInText(mine));
        given.set(p.id, JSON.stringify(mine));
        return;
      }
      if (fs.existsSync(configDir(p))) giveSignIn(p, mine);
    },

    terminal(p, callbacks) {
      return createCopilotTerminal({
        program: inVm(p) ? machineProgram(p) : program(p),
        single: true,
        termName: p.termName,
        purpose: p.label,
        cwd: p.copy,
        spaceSlug: "ship",
        briefPath: p.briefPath,
        settingsPath: path.join(p.runDir, "settings.json"),
        settings: agentOf(p).settings,
        logPath: p.logPath,
        logOffset: p.logOffset,
        env,
      }, callbacks);
    },

    /** Before the end: what the agent wrote must be on its disk. */
    async save(p) { if (inVm(p)) await save(p.copy); },

    async kill(p) {
      await run("hc", ["kill", p.termName, "--json"], { env }).catch(() => {});
      await run("hc", ["rm", p.termName, "--json"], { env }).catch(() => {});
    },

    /**
     * What the agent left: { commits, unsaved }. Its commits also go to work.bundle, for `git fetch` to bring in.
     * The agent owns the copy's git config, which can name programs for git to run. So git runs inside too.
     */
    async left(p, base) {
      const news = ["--all", "HEAD", "--not", base];
      const look = async (git) => ({
        commits: Number(await git("rev-list", "--count", ...news)),
        unsaved: Boolean(String(await git("status", "--porcelain")).trim()),
      });
      if (!inVm(p)) return look((...args) => run("bwrap", [...jail(p, { extraEnv: { GIT_CONFIG_GLOBAL: "/dev/null" } }), "--", "git", ...args]));
      return onDisk(p.copy, { ...vmEnv, GIT_CONFIG_GLOBAL: "/dev/null" }, async (inside) => {
        await inside(["rm", "-f", inConfig(agentOf(p), agentOf(p).signInFile)]); // nothing that can sign in stays on a disk that is kept
        const git = (...args) => inside(["git", ...args]);
        const found = await look(git);
        if (found.commits) fs.writeFileSync(path.join(p.copy, "work.bundle"), await git("bundle", "create", "--quiet", "-", ...news), { mode: 0o600 });
        return found;
      });
    },
  };
}
