/**
 * Where a purpose's agent runs: Claude Code in an `hc` terminal, inside a bubblewrap jail.
 * Only this file knows that, so a purpose can move into its own microVM by replacing it.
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
import { createCopilotTerminal } from "./copilot-terminal.mjs";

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
      extraEnv: {
        TERM: "xterm-256color", COLORTERM: "truecolor", SHELL: "/bin/bash",
        CLAUDE_CONFIG_DIR: config, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
    });
    return {
      ...COPILOT_PROGRAMS.claude,
      resumes: false,
      argv: (cfg, { prompt }) => [
        bun, NET, "out", "bwrap", ...args, "--", bun, NET, "in", claude,
        "--permission-mode", "dontAsk", // anything not allowed below is refused, never asked
        "--tools", TOOLS.join(","),
        "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
        "--setting-sources", "project",
        "--append-system-prompt-file", cfg.briefPath,
        "--settings", cfg.settingsPath,
        ...(prompt ? ["--", prompt] : []),
      ],
    };
  }

  return {
    /** Once, before the first start: what Claude Code needs so that it asks nothing. */
    prepare(p) {
      const signIn = mySignIn();
      if (!signIn) throw new Error("Claude Code is not signed in on this computer");
      if (signIn.expiresAt <= Date.now()) throw new Error("Claude Code's sign-in on this computer has expired. Use Claude Code once, then start again.");
      const mine = readJson(env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, ".claude.json") : path.join(home, ".claude.json"));
      fs.mkdirSync(configDir(p), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(configDir(p), ".claude.json"), JSON.stringify({
        hasCompletedOnboarding: true,
        lastOnboardingVersion: mine.lastOnboardingVersion,
        theme: mine.theme || "dark",
        userID: mine.userID,
        oauthAccount: mine.oauthAccount,
        projects: { [p.copy]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
      }), { mode: 0o600 });
      giveSignIn(p, signIn);
    },

    /** Passes on a sign-in that another Claude Code session renewed. Only ever reads the person's file. */
    signIn(p) {
      const mine = mySignIn();
      if (mine && given.get(p.id) !== JSON.stringify(mine) && fs.existsSync(configDir(p))) giveSignIn(p, mine);
    },

    terminal(p, callbacks) {
      return createCopilotTerminal({
        program: program(p),
        single: true,
        termName: p.termName,
        purpose: p.label,
        cwd: p.copy,
        spaceSlug: "ship",
        briefPath: p.briefPath,
        settingsPath: path.join(p.runDir, "settings.json"),
        settings: { permissions: { allow: TOOLS }, autoMemoryEnabled: false },
        logPath: p.logPath,
        logOffset: p.logOffset,
        env,
      }, callbacks);
    },

    async kill(p) {
      await run("hc", ["kill", p.termName, "--json"], { env }).catch(() => {});
      await run("hc", ["rm", p.termName, "--json"], { env }).catch(() => {});
    },

    // The agent owns the copy's git config, which can name programs for git to run. So git runs jailed too.
    git: (p, args) => run("bwrap", [...jail(p, { extraEnv: { GIT_CONFIG_GLOBAL: "/dev/null" } }), "--", "git", ...args]),
  };
}
