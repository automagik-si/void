/**
 * Where a purpose's agent runs: Claude Code in an `hc` terminal, inside its own microVM (purpose-vm.mjs)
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
import { COPILOT_PROGRAMS } from "./copilot-programs.mjs";
import { createCopilotTerminal, hookSettings } from "./copilot-terminal.mjs";
import { agentDisk, machineFiles, modulesDisk, onDisk, put, save, toolsDisk } from "./purpose-vm.mjs";

const VM = path.join(import.meta.dirname, "purpose-vm.mjs");
const NET = path.join(import.meta.dirname, "purpose-net.mjs");
const BRIDGE_FILES = [NET, ...["copilot-hook.sh", "copilot-hide-patches.mjs"].map((f) => path.join(import.meta.dirname, f))];
const HIDDEN = ["/home", "/root", "/run", "/var/lib", "/var/tmp", "/mnt", "/media", "/srv"];
// What the repository's tests need and a clone does not have.
export const MODULES = ["bridge/node_modules", "web/app/node_modules"];
const BIN = "/tmp/.void-bin"; // bun under its own name, whatever its file is called here
// All an agent gets of the person's sign-in. Never the refresh token: renewing it inside would sign every
// other Claude Code session on this computer out.
const SIGN_IN = ["accessToken", "expiresAt", "scopes", "subscriptionType", "rateLimitTier"];
// No web, subagent or scheduling tools: nothing that outlives the turn or asks a person.
const TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "TodoWrite"];

// Inside a microVM. The agent's disk holds its copy and its home; its programs are on a read-only one.
const IN = { copy: "/data/work", home: "/data/home", config: "/data/home/.claude", log: "/data/home/hooks.jsonl", tools: "/opt/void" };
const SIZE = { cpus: 4, mb: 4096, gb: 8 };

const CLAUDE_ENV = {
  TERM: "xterm-256color", COLORTERM: "truecolor", SHELL: "/bin/bash", DISABLE_AUTOUPDATER: "1",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};
const claudeArgs = (briefPath, settingsPath, prompt) => [
  "--permission-mode", "dontAsk", // anything not allowed below is refused, never asked
  "--tools", TOOLS.join(","),
  "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
  "--setting-sources", "project",
  "--append-system-prompt-file", briefPath,
  "--settings", settingsPath,
  ...(prompt ? ["--", prompt] : []),
];
const SETTINGS = { permissions: { allow: TOOLS }, autoMemoryEnabled: false };

const run = (file, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024, ...opts },
    (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)));
});

const which = (name, env) => {
  for (const dir of String(env.PATH || "").split(":")) {
    try { return fs.realpathSync(path.join(dir, name)); } catch {}
  }
  throw new Error(`${name} is not installed on this computer`);
};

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
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const configDir = (p) => path.join(p.runDir, "config");
  const given = new Map(); // purpose id -> the sign-in its copy holds
  const vmDir = env.VOID_VM_DIR || path.join(home, ".local", "share", "void", "vm");
  // Asked of the purpose, not of the computer: one that began in a jail stays there after an update.
  const inVm = (p) => fs.existsSync(path.join(p.copy, "machine.json"));

  function mySignIn() {
    const all = readJson(path.join(claudeDir, ".credentials.json")).claudeAiOauth;
    return all?.accessToken ? Object.fromEntries(SIGN_IN.filter((k) => k in all).map((k) => [k, all[k]])) : null;
  }

  // The agent can write in this folder, so nothing in it is read or followed: a new file replaces the old.
  function giveSignIn(p, mine) {
    const file = path.join(configDir(p), ".credentials.json");
    const next = `${file}.${randomUUID()}`;
    fs.writeFileSync(next, JSON.stringify({ claudeAiOauth: mine }), { mode: 0o600, flag: "wx" });
    fs.renameSync(next, file);
    given.set(p.id, JSON.stringify(mine));
  }

  const bun = fs.realpathSync(process.execPath);

  function jail(p, { extraEnv = {}, ro = [], rw = [], mounts = [] } = {}) {
    return jailArgs({
      home, copy: p.copy, rw, hide: [claudeDir], mounts: [...mounts, [bun, `${BIN}/bun`]],
      ro: [...ro, bun],
      env: { PATH: `${BIN}:/usr/local/bin:/usr/bin:/bin`, LANG: env.LANG || "C.UTF-8", ...extraEnv },
    });
  }

  function program(p) {
    const claude = which("claude", env);
    const config = configDir(p);
    const args = jail(p, {
      // The run folder is read-only inside, so the agent cannot swap the log or the settings Void uses.
      ro: [claude, ...BRIDGE_FILES, p.runDir],
      rw: [config, p.logPath],
      mounts: MODULES.map((m) => [path.join(p.repoRoot, m), path.join(p.copy, m)])
        .filter(([from, to]) => fs.existsSync(from) && fs.existsSync(path.dirname(to)))
        .map(([from, to]) => [fs.realpathSync(from), to]),
      extraEnv: { ...CLAUDE_ENV, CLAUDE_CONFIG_DIR: config },
    });
    return {
      ...COPILOT_PROGRAMS.claude,
      resumes: false,
      argv: (cfg, { prompt }) => [
        bun, NET, "out", "bwrap", ...args, "--", bun, NET, "in", claude,
        ...claudeArgs(cfg.briefPath, cfg.settingsPath, prompt),
      ],
    };
  }

  // What Claude Code needs in its config folder so that it asks nothing.
  function claudeState(copy) {
    const mine = readJson(env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, ".claude.json") : path.join(home, ".claude.json"));
    return JSON.stringify({
      hasCompletedOnboarding: true,
      lastOnboardingVersion: mine.lastOnboardingVersion,
      theme: mine.theme || "dark",
      userID: mine.userID,
      oauthAccount: mine.oauthAccount,
      projects: { [copy]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
    });
  }

  const vmEnv = { HOME: IN.home, PATH: `${IN.tools}:/usr/local/bin:/usr/bin:/bin`, LANG: "C.UTF-8", TMPDIR: "/tmp", TZ: Intl.DateTimeFormat().resolvedOptions().timeZone };

  // The copy moves onto the machine's own disk; what stays in its folder here is that disk.
  async function makeMachine(p, files, signIn) {
    const tree = `${p.copy}.tree`;
    const inside = (f) => path.join(tree, path.relative("/data", f));
    const [tools, modules] = await Promise.all([
      toolsDisk(vmDir, { bun, claude: which("claude", env) }),
      modulesDisk(vmDir, MODULES.map((m) => [path.join(p.repoRoot, m), path.dirname(m), path.join(p.repoRoot, path.dirname(m), "bun.lock")])
        .filter(([from, , lock]) => fs.existsSync(from) && fs.existsSync(lock)).map(([from, ...rest]) => [fs.realpathSync(from), ...rest])),
    ]);
    try {
      fs.mkdirSync(inside(IN.config), { recursive: true, mode: 0o700 });
      // A commit is on the disk once git says so, however the machine ends.
      await run("git", ["-C", p.copy, "config", "core.fsync", "all"]);
      fs.renameSync(p.copy, inside(IN.copy));
      fs.mkdirSync(p.copy, { mode: 0o700 });
      fs.writeFileSync(path.join(inside(IN.config), ".claude.json"), claudeState(IN.copy), { mode: 0o600 });
      fs.writeFileSync(path.join(inside(IN.config), ".credentials.json"), JSON.stringify({ claudeAiOauth: signIn }), { mode: 0o600 });
      fs.copyFileSync(p.briefPath, inside(`${IN.home}/brief.md`));
      fs.writeFileSync(inside(`${IN.home}/settings.json`), JSON.stringify({ ...SETTINGS, ...hookSettings(IN.log, `${IN.tools}/copilot-hook.sh`, `${IN.tools}/bun`) }));
      const disk = path.join(p.copy, "disk.ext4");
      await agentDisk(tree, disk, SIZE.gb);
      given.set(p.id, JSON.stringify(signIn));
      fs.writeFileSync(path.join(p.copy, "machine.json"), JSON.stringify({
        files, disks: [tools, disk, ...(modules ? [modules] : [])], cpus: SIZE.cpus, mb: SIZE.mb, log: { from: IN.log, to: p.logPath },
      }), { mode: 0o600 });
    } finally { fs.rmSync(tree, { recursive: true, force: true }); }
  }

  const machineProgram = (p) => ({
    ...COPILOT_PROGRAMS.claude,
    resumes: false,
    argv: (cfg, { prompt }) => {
      const file = path.join(p.copy, "machine.json");
      const proxy = "http://127.0.0.1:1080";
      fs.writeFileSync(file, JSON.stringify({
        ...readJson(file),
        program: {
          argv: [`${IN.tools}/claude`, ...claudeArgs(`${IN.home}/brief.md`, `${IN.home}/settings.json`, prompt)],
          env: { ...vmEnv, ...CLAUDE_ENV, CLAUDE_CONFIG_DIR: IN.config, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1" },
        },
      }), { mode: 0o600 });
      return [bun, VM, "run", p.copy, cfg.settingsPath]; // the last one is how Void knows its own terminal
    },
  });

  return {
    /** What `git fetch` takes to bring its commits in. */
    source: (p) => (inVm(p) ? path.join(p.copy, "work.bundle") : p.copy),

    /** How many agents may run at once. Only a machine limits the memory and processor one can take. */
    max: () => (machineFiles(vmDir) ? 4 : 1),

    /** Where the agent finds its copy. */
    copy: (p) => (machineFiles(vmDir) ? IN.copy : p.copy),

    /** Once, before the first start. */
    async prepare(p) {
      const signIn = mySignIn();
      if (!signIn) throw new Error("Claude Code is not signed in on this computer");
      if (signIn.expiresAt <= Date.now()) throw new Error("Claude Code's sign-in on this computer has expired. Use Claude Code once, then start again.");
      const files = machineFiles(vmDir);
      if (files) return makeMachine(p, files, signIn);
      fs.mkdirSync(configDir(p), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(configDir(p), ".claude.json"), claudeState(p.copy), { mode: 0o600 });
      giveSignIn(p, signIn);
    },

    /** Passes on a sign-in that another Claude Code session renewed. Only ever reads the person's file. */
    async signIn(p) {
      const mine = mySignIn();
      if (!mine || given.get(p.id) === JSON.stringify(mine)) return;
      if (inVm(p)) {
        await put(p.copy, `${IN.config}/.credentials.json`, JSON.stringify({ claudeAiOauth: mine }));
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
        settings: SETTINGS,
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
        await inside(["rm", "-f", `${IN.config}/.credentials.json`]); // nothing that can sign in stays on a disk that is kept
        const git = (...args) => inside(["git", ...args]);
        const found = await look(git);
        if (found.commits) fs.writeFileSync(path.join(p.copy, "work.bundle"), await git("bundle", "create", "--quiet", "-", ...news), { mode: 0o600 });
        return found;
      });
    },
  };
}
