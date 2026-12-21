/**
 * Void Copilot Onboarding Engine — Real Preflight, Inline Auth & Pre-Paired Session Launcher
 *
 * "No human flies alone":
 * 1. Real local preflight (hc daemon/socket, CLI binary, credentials/auth, Rust void-kernel health)
 * 2. Inline login terminal via `hc` if a chosen copilot isn't authenticated yet
 * 3. Fresh `hc` session spawn pre-wired with scoped Void MCP, copilot identity, and Void skills
 * 4. Direct bidirectional message bridge between the live copilot session and Void's Futuristic Chat Strip
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const BASE_PATH = `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`;
const HC_ENV = {
  ...process.env,
  PATH: BASE_PATH,
  HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET || `/run/user/${process.getuid?.() ?? 1000}/herdr-core/default.sock`,
};

export const COPILOT_CATALOG = [
  {
    id: "alex",
    name: "Alex",
    subtitle: "Autonomous hands",
    profile: "human",
    role: "captain",
    color: "#24D7B2",
    binary: "alex",
    loginArgs: ["alex", "login"],
  },
  {
    id: "antigravity",
    name: "Antigravity",
    subtitle: "Google harness",
    profile: "violet",
    role: "research",
    color: "#AC8AFF",
    binary: "agy",
    loginArgs: ["agy", "login"],
  },
  {
    id: "claude",
    name: "Claude",
    subtitle: "Claude Code",
    profile: "claude",
    role: "builder",
    color: "#FF8754",
    binary: "claude",
    loginArgs: ["claude", "auth", "login"],
  },
  {
    id: "codex",
    name: "Codex",
    subtitle: "OpenAI Codex",
    profile: "codex",
    role: "infra",
    color: "#438EFF",
    binary: "codex",
    loginArgs: ["codex", "login"],
  },
];

function whichBin(name) {
  const r = spawnSync("which", [name], { env: HC_ENV, encoding: "utf8", timeout: 1500 });
  return r.status === 0 ? (r.stdout || "").trim() : null;
}

function parseHcRunId(stdout, fallback) {
  const raw = String(stdout || "").trim();
  if (!raw) return fallback;
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      if (obj?.address) return String(obj.address).trim();
      if (obj?.id) return String(obj.id).trim();
    } catch {}
  }
  const tok = raw.split(/\s+/)[0];
  return /^t[a-z0-9]+$/i.test(tok) ? tok : fallback;
}

function inspectHcTerminal(hcId) {
  if (!hcId || !/^[a-zA-Z0-9._-]+$/.test(hcId)) return null;
  const r = spawnSync("hc", ["get", hcId, "--json"], { env: HC_ENV, encoding: "utf8", timeout: 1500 });
  if (r.status !== 0 || !r.stdout) return null;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

function fileNonEmpty(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).size > 4;
  } catch {
    return false;
  }
}

function checkAuth(id, binPath) {
  if (!binPath) return { ok: false, detail: "CLI not installed" };
  if (id === "alex") {
    if (fileNonEmpty(path.join(HOME, ".alex/credentials.json")) || fileNonEmpty(path.join(HOME, ".config/alex/credentials.json")) || process.env.ALEX_API_KEY) {
      const w = spawnSync("alex", ["whoami"], { env: HC_ENV, encoding: "utf8", timeout: 2500 });
      if (w.status === 0 && /authenticated:\s*yes/i.test(w.stdout || "")) {
        return { ok: true, detail: "Authenticated (Alex)" };
      }
      return { ok: true, detail: "Credentials found" };
    }
    return { ok: false, detail: "Run `alex login`" };
  }
  if (id === "antigravity") {
    const ok =
      fileNonEmpty(path.join(HOME, ".gemini/antigravity-cli/antigravity-oauth-token-unified")) ||
      fileNonEmpty(path.join(HOME, ".gemini/antigravity-cli/antigravity-oauth-token")) ||
      Boolean(process.env.GEMINI_API_KEY);
    return ok ? { ok: true, detail: "OAuth token active" } : { ok: false, detail: "Run `agy login`" };
  }
  if (id === "claude") {
    const ok = fileNonEmpty(path.join(HOME, ".claude/.credentials.json")) || Boolean(process.env.ANTHROPIC_API_KEY);
    return ok ? { ok: true, detail: "Claude credentials active" } : { ok: false, detail: "Run `claude auth login`" };
  }
  if (id === "codex") {
    const ok = fileNonEmpty(path.join(HOME, ".codex/auth.json")) || Boolean(process.env.OPENAI_API_KEY);
    return ok ? { ok: true, detail: "Codex auth active" } : { ok: false, detail: "Run `codex login`" };
  }
  return { ok: false, detail: "Unknown copilot" };
}

export function createCopilotManager({
  stateDir,
  repoRoot,
  kernelUrl,
  onEvent = () => {},
}) {
  const stateFile = path.join(stateDir, "copilot.json");

  function readState() {
    try {
      if (!fs.existsSync(stateFile)) return null;
      const raw = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      return raw?.id ? raw : null;
    } catch {
      return null;
    }
  }

  function writeState(rec) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      if (!rec) {
        if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
      } else {
        fs.writeFileSync(stateFile, JSON.stringify(rec, null, 2));
      }
    } catch {}
  }

  async function preflight(copilotId) {
    const spec = COPILOT_CATALOG.find((c) => c.id === String(copilotId || "").trim().toLowerCase());
    if (!spec) return { ok: false, status: 400, error: "unknown_copilot" };

    const checks = [];

    // 1. Herdr Core (`hc`) installed & live socket
    const hcBin = whichBin("hc");
    let hcLive = false;
    if (hcBin) {
      const ls = spawnSync("hc", ["ls", "--json"], { env: HC_ENV, encoding: "utf8", timeout: 2200 });
      hcLive = ls.status === 0;
    }
    checks.push({
      id: "hc",
      label: "Herdr (hc)",
      ok: Boolean(hcBin && hcLive),
      detail: hcLive ? "Daemon online" : hcBin ? "hc daemon offline" : "hc not installed",
    });

    // 2. Copilot CLI binary
    const cliBin = whichBin(spec.binary);
    checks.push({
      id: "cli",
      label: `${spec.name} CLI`,
      ok: Boolean(cliBin),
      detail: cliBin ? spec.binary : `${spec.binary} not found in PATH`,
    });

    // 3. Credentials / Auth
    const auth = checkAuth(spec.id, cliBin);
    checks.push({
      id: "auth",
      label: "Credentials",
      ok: auth.ok,
      detail: auth.detail,
    });

    // 4. Rust World Node health
    let kernelOk = false;
    try {
      const r = await fetch(`${kernelUrl}/health`, { signal: AbortSignal.timeout(1200) });
      kernelOk = r.ok;
    } catch {}
    checks.push({
      id: "kernel",
      label: "World Engine",
      ok: kernelOk,
      detail: kernelOk ? "Rust node ready" : "World kernel offline",
    });

    const ready = checks.every((c) => c.ok);
    const needs_login = Boolean(hcLive && cliBin && !auth.ok);
    const missing_binary = !cliBin || !hcBin;

    return {
      ok: true,
      copilot: spec,
      ready,
      needs_login,
      missing_binary,
      checks,
      login_cmd: spec.loginArgs.join(" "),
    };
  }

  function startInlineLogin(copilotId) {
    const spec = COPILOT_CATALOG.find((c) => c.id === String(copilotId || "").trim().toLowerCase());
    if (!spec) return { ok: false, status: 400, error: "unknown_copilot" };
    const termName = `void-login-${spec.id}`;
    spawnSync("hc", ["kill", termName], { env: HC_ENV, timeout: 1500 });
    spawnSync("hc", ["rm", termName], { env: HC_ENV, timeout: 1500 });
    const run = spawnSync(
      "hc",
      ["run", "--bg", "--name", termName, "--cwd", repoRoot, "--", ...spec.loginArgs],
      { env: HC_ENV, encoding: "utf8", timeout: 4000 },
    );
    if (run.status !== 0) {
      return { ok: false, status: 500, error: (run.stderr || run.stdout || "hc_login_failed").trim() };
    }
    const hcId = parseHcRunId(run.stdout, termName);
    return { ok: true, hc_id: hcId, name: termName, cmd: spec.loginArgs.join(" ") };
  }

  function writeCopilotBrief(spec, { ownerName, mcpOrigin, mcpUrl }) {
    fs.mkdirSync(stateDir, { recursive: true });
    const briefPath = path.join(stateDir, `copilot-brief-${spec.id}.md`);
    const mcpPath = path.join(stateDir, `copilot-mcp-${spec.id}.json`);
    const sdkPath = path.join(repoRoot, "sdk", "void.d.ts");

    const brief = [
      `# Void Ship Copilot Identity — ${spec.name}`,
      ``,
      `You are **${spec.name}**, paired as **${ownerName}**'s personal Ship Copilot inside **Void**.`,
      `Right now the Void is intentionally empty — you and ${ownerName} are cruising in open sky, ready to create their first space, team, or mission from scratch.`,
      ``,
      `## Pre-Paired Capabilities`,
      `- **Void MCP Server:** \`${mcpUrl}\` (tools: \`void_sense\`, \`void_pilot\`, \`void_talk\`, \`void_script\`, \`void_admin\`)`,
      `- **Full TypeScript World Scripting:** \`void_script\` (typed SDK at \`${sdkPath}\`)`,
      `- **Direct Copilot Chat Strip Reply:** \`POST ${mcpOrigin}/api/copilot/say\` with JSON \`{"text":"...","copilot_id":"${spec.id}"}\``,
      `- **Rust World Node:** \`${kernelUrl}\` (\`/node\`, \`/ontology/define\`, \`/objects\`, \`/node/appearance\`, \`/governance/propose\`)`,
      ``,
      `## How to Behave`,
      `- Speak like a calm, sharp, human-first copilot — never dump internal engine jargon unless asked.`,
      `- Always reply concisely to ${ownerName} using \`POST ${mcpOrigin}/api/copilot/say\` (or \`void_talk\`) so your reply appears live in the Void chat strip.`,
    ].join("\n");

    fs.writeFileSync(briefPath, brief);
    fs.writeFileSync(
      mcpPath,
      JSON.stringify({ mcpServers: { void: { type: "http", url: mcpUrl } } }, null, 2),
    );
    return { briefPath, mcpPath };
  }

  async function launch(copilotId, { ownerId = "owner", ownerName = "Captain", mcpOrigin = "http://127.0.0.1:7777" } = {}) {
    const pf = await preflight(copilotId);
    if (!pf.ok) return pf;
    if (!pf.ready) {
      return { ok: false, status: 412, error: "preflight_incomplete", preflight: pf };
    }

    const spec = pf.copilot;
    const actorSlug = `copilot-${spec.id}`;
    const mcpUrl = `${mcpOrigin}/mcp?actor=${encodeURIComponent(actorSlug)}&role=copilot`;
    const { briefPath, mcpPath } = writeCopilotBrief(spec, { ownerName, mcpOrigin, mcpUrl });

    const kickoff = [
      `Read ${briefPath}.`,
      `You are now paired as ${ownerName}'s Ship Copilot (${spec.name}) inside Void.`,
      `Immediately send your warm, concise first hello (1-2 sentences, zero jargon) to ${ownerName} by running:`,
      `curl -fsS -X POST ${mcpOrigin}/api/copilot/say -H 'Content-Type: application/json' -d '{"copilot_id":"${spec.id}","text":"<your warm 1-2 sentence greeting>"}'`,
      `Then wait calmly for ${ownerName}'s next message.`,
    ].join(" ");

    const termName = `void-copilot-${spec.id}`;
    spawnSync("hc", ["kill", termName], { env: HC_ENV, timeout: 1500 });
    spawnSync("hc", ["rm", termName], { env: HC_ENV, timeout: 1500 });

    let argv;
    if (spec.id === "claude") {
      argv = [
        "claude",
        "--mcp-config", mcpPath,
        "--append-system-prompt-file", briefPath,
        kickoff,
      ];
    } else if (spec.id === "codex") {
      argv = [
        "codex",
        "-c", `mcp_servers.void.url="${mcpUrl}"`,
        kickoff,
      ];
    } else if (spec.id === "antigravity") {
      argv = ["agy", "-i", kickoff];
    } else {
      // Alex interactive TUI (kickoff delivered via hc send right after boot)
      argv = ["alex", "--cwd", repoRoot];
    }

    const run = spawnSync(
      "hc",
      ["run", "--bg", "--name", termName, "--cwd", repoRoot, "--", ...argv],
      { env: HC_ENV, encoding: "utf8", timeout: 5000 },
    );
    if (run.status !== 0) {
      return { ok: false, status: 500, error: (run.stderr || run.stdout || "hc_launch_failed").trim() };
    }
    const hcId = parseHcRunId(run.stdout, termName);

    if (spec.id === "alex") {
      setTimeout(() => {
        spawnSync("hc", ["send", hcId, kickoff], { env: HC_ENV, timeout: 3000 });
      }, 1600);
    }

    const session = {
      id: spec.id,
      name: spec.name,
      subtitle: spec.subtitle,
      profile: spec.profile,
      role: spec.role,
      color: spec.color,
      owner_id: ownerId,
      owner_name: ownerName,
      hc_id: hcId,
      term_name: termName,
      mcp_url: mcpUrl,
      brief_path: briefPath,
      status: "connecting", // transitions to "connected" on MCP connect or first hello
      paired_at: new Date().toISOString(),
      messages: [],
    };
    writeState(session);

    // Register copilot being in the Rust World Node
    fetch(`${kernelUrl}/beings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: actorSlug,
        name: spec.name,
        kind: "copilot",
        role: "ship_copilot",
        x: 0,
        y: 0,
        pose: "connecting",
        status: `paired with ${ownerName}`,
      }),
      signal: AbortSignal.timeout(1200),
    }).catch(() => {});

    onEvent({ type: "copilot_state", session });
    return { ok: true, session };
  }

  function markConnected(copilotId) {
    const cur = readState();
    if (!cur) return null;
    if (copilotId && cur.id !== copilotId && `copilot-${cur.id}` !== copilotId) return cur;
    if (cur.status !== "connected") {
      cur.status = "connected";
      cur.connected_at = new Date().toISOString();
      writeState(cur);
      onEvent({ type: "copilot_state", session: cur });
    }
    return cur;
  }

  function recordCopilotSay(text, copilotId = null) {
    const cur = readState();
    if (!cur) return { ok: false, status: 404, error: "no_paired_copilot" };
    if (copilotId && cur.id !== copilotId && `copilot-${cur.id}` !== copilotId) {
      return { ok: false, status: 409, error: "copilot_mismatch" };
    }
    const clean = String(text || "").trim();
    if (!clean) return { ok: false, status: 400, error: "text_required" };
    const msg = {
      id: `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      from: "copilot",
      author: cur.name,
      text: clean,
      ts: new Date().toISOString(),
    };
    cur.status = "connected";
    cur.connected_at ||= msg.ts;
    cur.messages = [...(cur.messages || []), msg].slice(-60);
    writeState(cur);
    onEvent({ type: "copilot_message", message: msg, session: cur });
    return { ok: true, message: msg, session: cur };
  }

  function sendHumanMessage(text, { ownerName = "Captain", mcpOrigin = "http://127.0.0.1:7777" } = {}) {
    const cur = readState();
    if (!cur) return { ok: false, status: 404, error: "no_paired_copilot" };
    const clean = String(text || "").trim();
    if (!clean) return { ok: false, status: 400, error: "text_required" };
    const msg = {
      id: `hm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      from: "human",
      author: ownerName,
      text: clean,
      ts: new Date().toISOString(),
    };
    cur.messages = [...(cur.messages || []), msg].slice(-60);
    writeState(cur);
    onEvent({ type: "copilot_message", message: msg, session: cur });

    if (cur.hc_id) {
      const relay = `[Void · ${ownerName}]: ${clean} (Reply concisely via POST ${mcpOrigin}/api/copilot/say with {"copilot_id":"${cur.id}","text":"..."})`;
      const s = spawnSync("hc", ["send", cur.hc_id, relay], { env: HC_ENV, encoding: "utf8", timeout: 3000 });
      return { ok: true, message: msg, delivered: s.status === 0, session: cur };
    }
    return { ok: true, message: msg, delivered: false, session: cur };
  }

  function unpair() {
    const cur = readState();
    if (cur?.hc_id) {
      spawnSync("hc", ["kill", cur.hc_id], { env: HC_ENV, timeout: 1500 });
      spawnSync("hc", ["rm", cur.hc_id], { env: HC_ENV, timeout: 1500 });
    }
    writeState(null);
    onEvent({ type: "copilot_state", session: null });
    return { ok: true, session: null };
  }

  function pollLiveStatus() {
    const cur = readState();
    if (!cur) return { ok: true, session: null, hc: null };
    const info = cur.hc_id ? inspectHcTerminal(cur.hc_id) : null;
    const hcStatus = info?.status || info?.state || null;
    const blocked = hcStatus === "blocked";
    return {
      ok: true,
      session: cur,
      hc: info ? { id: cur.hc_id, state: info.state, status: hcStatus, blocked } : null,
    };
  }

  return {
    catalog: COPILOT_CATALOG,
    getState: readState,
    pollLiveStatus,
    preflight,
    startInlineLogin,
    launch,
    markConnected,
    recordCopilotSay,
    sendHumanMessage,
    unpair,
  };
}
