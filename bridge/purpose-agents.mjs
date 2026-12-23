/**
 * The coding agents a purpose can have, and what differs between them: where each is installed, how the
 * person signed in to it, what of that an agent may hold, its settings, its command line and its log.
 * Where they run is purpose-terminal.mjs's business; which hosts each may reach is purpose-net.mjs's.
 *
 * None ever gets a refresh token: renewing it inside would sign the person's other sessions out.
 */

import fs from "node:fs";
import path from "node:path";
import { COPILOT_PROGRAMS } from "./copilot-programs.mjs";

export const DEFAULT_AGENT = "claude";

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { return {}; } };

const which = (name, env) => {
  for (const dir of String(env.PATH || "").split(":")) {
    try { return fs.realpathSync(path.join(dir, name)); } catch {}
  }
  return null;
};

/* ---------- Claude Code ---------- */

const CLAUDE_SIGN_IN = ["accessToken", "expiresAt", "scopes", "subscriptionType", "rateLimitTier"];
// No web, subagent or scheduling tools: nothing that outlives the turn or asks a person.
const TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

const claude = {
  id: "claude",
  name: "Claude",
  program: "Claude Code",
  configName: ".claude",
  signInFile: ".credentials.json",
  /** For its brief: the tools that show on its card. */
  tools: {
    change: "Edit and Write",
    draw: "Write it with the Write tool, and add to it with Edit: replace the last line with itself and the new lines.",
  },
  settings: { permissions: { allow: TOOLS }, autoMemoryEnabled: false },
  dir: ({ env, home }) => env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
  /** { root, bin }: what must be there for it to run, and the program in it. Null when it is not installed. */
  find({ env }) {
    const bin = which("claude", env);
    return bin && { root: bin, bin };
  },
  /** { mine, expiresAt } or { why }. Only ever reads the person's file. */
  signIn(where) {
    const all = readJson(path.join(this.dir(where), ".credentials.json")).claudeAiOauth;
    if (!all?.accessToken) return { why: "Claude Code is not signed in on this computer. Run `claude auth login`, then start again." };
    return { mine: Object.fromEntries(CLAUDE_SIGN_IN.filter((k) => k in all).map((k) => [k, all[k]])), expiresAt: all.expiresAt };
  },
  signInText: (mine) => JSON.stringify({ claudeAiOauth: mine }),
  /** What it needs in its config folder so that it asks nothing. */
  config(where, { copy }) {
    const mine = readJson(where.env.CLAUDE_CONFIG_DIR ? path.join(this.dir(where), ".claude.json") : path.join(where.home, ".claude.json"));
    return {
      ".claude.json": JSON.stringify({
        hasCompletedOnboarding: true,
        lastOnboardingVersion: mine.lastOnboardingVersion,
        theme: mine.theme || "dark",
        userID: mine.userID,
        oauthAccount: mine.oauthAccount,
        projects: { [copy]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
      }),
    };
  },
  env: (config) => ({
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CONFIG_DIR: config,
  }),
  argv: ({ bin, brief, settings, model, prompt }) => [
    bin,
    ...(model ? ["--model", model] : []),
    "--permission-mode", "dontAsk", // anything not allowed below is refused, never asked
    "--tools", TOOLS.join(","),
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    "--setting-sources", "project",
    "--append-system-prompt-file", brief,
    "--settings", settings,
    ...(prompt ? ["--", prompt] : []),
  ],
  createReader: () => COPILOT_PROGRAMS.claude.createReader(),
};

/* ---------- Codex ---------- */

const isProgram = (file) => {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    return head.toString("latin1") === "\x7fELF";
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
};

// npm installs a small script that starts the real program from a package beside it. Inside there is only the program.
function findCodex({ env }) {
  const found = which("codex", env);
  if (!found) return null;
  const [cpu, triple] = process.arch === "arm64" ? ["arm64", "aarch64-unknown-linux-musl"] : ["x64", "x86_64-unknown-linux-musl"];
  if (isProgram(found)) {
    // Newer versions keep helpers beside it, and a file at the top that says so.
    const root = [path.dirname(path.dirname(found)), path.dirname(found)].find((d) => fs.existsSync(path.join(d, "codex-package.json")));
    return { root: root || found, bin: found };
  }
  const pkg = path.dirname(path.dirname(found));
  for (const at of [pkg, path.join(pkg, "node_modules", "@openai", `codex-linux-${cpu}`), path.join(pkg, "..", `codex-linux-${cpu}`)]) {
    for (const name of ["bin/codex", "codex/codex"]) {
      try {
        const root = fs.realpathSync(path.join(at, "vendor", triple));
        const bin = path.join(root, name);
        if (isProgram(bin)) return { root, bin };
      } catch {}
    }
  }
  return null;
}

const expiry = (jwt) => {
  try { return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).exp * 1000 || null; } catch { return null; }
};

const codex = {
  id: "codex",
  name: "Codex",
  program: "Codex",
  configName: ".codex",
  signInFile: "auth.json",
  tools: {
    change: "apply_patch",
    draw: "Write it with apply_patch, by its full path: first `*** Add File`, then `*** Update File` with the last line as context and the new lines after it.",
  },
  settings: {},
  dir: ({ env, home }) => env.CODEX_HOME || path.join(home, ".codex"),
  find: findCodex,
  signIn(where) {
    const all = readJson(path.join(this.dir(where), "auth.json"));
    const { access_token, id_token, account_id } = all.tokens || {};
    if (access_token && id_token) return { mine: { access_token, id_token, account_id }, expiresAt: expiry(access_token) };
    if (all.OPENAI_API_KEY) return { why: "Codex uses an API key on this computer. It never expires, so Void does not give it to an agent. Run `codex login` and sign in with ChatGPT, then start again." };
    return { why: "Codex is not signed in on this computer. Run `codex login`, then start again." };
  },
  // Codex wants the field, so it is there and empty. With today's date it does not try to renew by age.
  signInText: (mine) => JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { ...mine, refresh_token: "" }, last_refresh: new Date().toISOString() }),
  config: (_where, { copy, brief }) => ({
    "AGENTS.md": brief,
    // The microVM or the jail is the wall. Codex's own sandbox cannot be opened inside it.
    // Web search and apps run at OpenAI, past the wall: without these lines it could read the web and the person's connected accounts.
    "config.toml": `approval_policy = "never"
sandbox_mode = "danger-full-access"
web_search = "disabled"
check_for_update_on_startup = false
cli_auth_credentials_store = "file"

[features]
apps = false
plugins = false
multi_agent = false

[analytics]
enabled = false

[feedback]
enabled = false

[projects.${JSON.stringify(copy)}]
trust_level = "trusted"
`,
  }),
  env: (config) => ({ CODEX_HOME: config }),
  // codex-run.mjs brings its log out. --no-daemon: see copilot-programs.mjs.
  argv: ({ bin, bun, runner, log, settings, model, prompt }) => [bun, runner, log, settings, bin, "--no-daemon", ...(model ? ["--model", model] : []), ...(prompt ? ["--", prompt] : [])],
  createReader() {
    const reader = COPILOT_PROGRAMS.codex.createReader();
    return {
      ...reader,
      read(rec) {
        const p = rec.type === "event_msg" ? rec.payload || {} : {};
        if (p.type === "turn_aborted") return []; // a person pressed Esc in its terminal: that is not the end
        // It can end a turn on an error that its log leaves out. Then there is no last message.
        if (p.type === "task_complete" && !p.last_agent_message) return [{ kind: "result", status: "error", response: "", error: "Codex ended its turn without a final message. Its model may have refused or not answered." }];
        return reader.read(rec);
      },
    };
  },
};

export const AGENTS = { claude, codex };

/** A model's name as its program takes it. It becomes a word of a command line, so it never starts with a dash. */
export const isModel = (id) => typeof id === "string" && /^[a-z0-9][a-z0-9.-]{0,59}$/.test(id);

/** "claude-sonnet-5-6" reads as "Sonnet 5.6"; any other name stays as it is. */
export function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+(?:-\d{1,2})*)$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replaceAll("-", ".")}` : id;
}
export const isAgent = (id) => typeof id === "string" && Object.hasOwn(AGENTS, id);

/** Where its program is: { root, bin }, or { why } there is none. */
export function locate(agent, where) {
  return agent.find(where) || { why: which(agent.id, where.env)
    ? `${agent.program} is installed on this computer in a way Void cannot use: its program is not beside \`${agent.id}\`. Install it again, then start again.`
    : `${agent.program} is not installed on this computer.` };
}

/** What starting this agent needs: { found, mine }, or { why } it cannot start. */
export function ready(agent, where) {
  const found = locate(agent, where);
  if (found.why) return found;
  const { mine, expiresAt, why } = agent.signIn(where);
  if (why) return { why };
  if (expiresAt && expiresAt <= Date.now()) return { why: `${agent.program}'s sign-in on this computer has expired. Use ${agent.program} once, then start again.` };
  return { found, mine };
}
