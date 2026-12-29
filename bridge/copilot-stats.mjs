/**
 * What the ship shows about its copilot: the account, how much of each quota is used, how full the context is,
 * the tokens of this session. Every number comes from the program itself; what a program does not tell is left out.
 *
 *   Claude Code   its status line (copilot-status.sh), the transcript of the session, ~/.claude.json
 *   Codex         the token_count records of its session log
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const readJson = (file) => { try { return parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/** The records at the end of a log, newest first. */
function tail(file, bytes = 512 * 1024) {
  let fd;
  try { fd = fs.openSync(file, "r"); } catch { return []; }
  try {
    const { size } = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, bytes));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString("utf8").split("\n").reverse();
  } finally { fs.closeSync(fd); }
}
const lastWith = (lines, word, test) => {
  for (const line of lines) {
    if (!line.includes(word)) continue;
    const rec = parse(line);
    if (rec && test(rec)) return rec;
  }
  return null;
};

/** One quota window. Once its reset time has passed, what was used no longer counts. */
export function limit(id, label, percent, resetsAt, now = Date.now()) {
  if (num(percent) === null) return null;
  const over = num(resetsAt) !== null && resetsAt * 1000 <= now;
  return { id, label, percent: over ? 0 : Math.max(0, Math.min(100, percent)), resets_at: over || num(resetsAt) === null ? null : resetsAt * 1000 };
}

const windowName = (minutes) => (minutes >= 1440 ? `${Math.round(minutes / 1440)}-day limit` : `${Math.round(minutes / 60)}-hour limit`);

export function createCopilotStats({ stateDir, home = os.homedir(), env = process.env } = {}) {
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const accountFile = env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, ".claude.json") : path.join(home, ".claude.json");
  const meterLog = path.join(env.METER_STATE_DIR || path.join(env.XDG_STATE_HOME || path.join(home, ".local/state"), "automagik"), "claude-limits.jsonl");
  const statusFile = (id) => path.join(stateDir, `copilot-status-${id}.json`);
  const readings = new Map(); // session: { file, offset, partial, messages }, the transcripts, each read once

  function transcript(session) {
    if (!readings.has(session)) {
      const root = path.join(claudeDir, "projects");
      let dirs = [];
      try { dirs = fs.readdirSync(root); } catch {}
      const file = dirs.map((d) => path.join(root, d, `${session}.jsonl`)).find((f) => fs.existsSync(f));
      if (!file) return null;
      if (readings.size > 20) readings.delete(readings.keys().next().value);
      readings.set(session, { file, offset: 0, partial: Buffer.alloc(0), messages: new Map(), last: null });
    }
    const r = readings.get(session);
    let fd;
    try { fd = fs.openSync(r.file, "r"); } catch { return null; }
    try {
      const chunk = Buffer.alloc(1024 * 1024);
      let n;
      while ((n = fs.readSync(fd, chunk, 0, chunk.length, r.offset)) > 0) {
        r.offset += n;
        r.partial = Buffer.concat([r.partial, chunk.subarray(0, n)]);
        const end = r.partial.lastIndexOf(10);
        if (end < 0) continue;
        for (const line of r.partial.subarray(0, end).toString("utf8").split("\n")) {
          if (!line.includes('"usage"')) continue;
          const rec = parse(line);
          const u = rec?.type === "assistant" && rec.message?.usage;
          if (!u || !rec.message.id) continue;
          // One message is logged once per block, each time with the count so far.
          r.messages.set(rec.message.id, u);
          if (!rec.isSidechain) r.last = { usage: u, model: rec.message.model };
        }
        r.partial = Buffer.from(r.partial.subarray(end + 1));
      }
    } finally { fs.closeSync(fd); }
    return r;
  }

  function claudeAccount() {
    const a = readJson(accountFile)?.oauthAccount;
    if (!a) return null;
    const times = /_(\d+x)$/.exec(a.userRateLimitTier || a.organizationRateLimitTier || "")?.[1];
    return {
      key: a.accountUuid ? createHash("sha256").update(a.accountUuid).digest("hex").slice(0, 16) : null,
      name: a.displayName || a.fullName || null, email: a.emailAddress || null, organization: a.organizationName || null,
      plan: [a.planDisplayName, times].filter(Boolean).join(" ") || null,
    };
  }

  function claude(cur) {
    const file = statusFile("claude");
    const saved = readJson(file);
    const status = saved?.session_id === cur.conversation_id ? saved : null;
    const { key, ...account } = claudeAccount() || {};
    // Automagik Meter keeps the same reading for every session on this computer: the newer one is right.
    let limits = saved?.rate_limits;
    if (mtime(meterLog) > (limits ? mtime(file) : 0)) {
      limits = lastWith(tail(meterLog, 64 * 1024), "used_percentage", (r) => !key || r.account === key) || limits;
    }
    const log = cur.conversation_id ? transcript(cur.conversation_id) : null;
    const hook = status || !cur.log_path ? null : lastWith(tail(cur.log_path), "context_window_size", (r) => !r.agent_id);
    const u = log?.last?.usage;
    const used = num(status?.context_window?.total_input_tokens) || heldIn(u);
    const size = num(status?.context_window?.context_window_size) ?? num(hook?.context_window?.context_window_size);
    const sum = (k) => [...(log?.messages.values() || [])].reduce((n, m) => n + (m[k] || 0), 0);
    return {
      model: status?.model?.display_name || log?.last?.model || (typeof hook?.model === "string" ? hook.model : null),
      effort: status?.effort?.level || hook?.effort?.level || null,
      context: used !== null && size ? { used, size, percent: Math.min(100, num(status?.context_window?.used_percentage) ?? (used / size) * 100) } : null,
      limits: [
        limit("five_hour", "5-hour limit", limits?.five_hour?.used_percentage, limits?.five_hour?.resets_at),
        limit("seven_day", "7-day limit", limits?.seven_day?.used_percentage, limits?.seven_day?.resets_at),
      ].filter(Boolean),
      tokens: log?.messages.size ? { written: sum("output_tokens"), read: sum("input_tokens") + sum("cache_creation_input_tokens"), reused: sum("cache_read_input_tokens"), replies: log.messages.size } : null,
      cost_usd: num(status?.cost?.total_cost_usd),
      account: Object.keys(account).length ? account : null,
    };
  }

  function codex(cur) {
    const lines = cur.log_path ? tail(cur.log_path) : [];
    const p = lastWith(lines, '"token_count"', (r) => r.payload?.type === "token_count")?.payload;
    const turn = lastWith(lines, '"turn_context"', (r) => r.type === "turn_context")?.payload;
    const total = p?.info?.total_token_usage, last = p?.info?.last_token_usage, size = num(p?.info?.model_context_window);
    return {
      model: turn?.model || null,
      effort: turn?.effort || null,
      context: last && size ? { used: last.input_tokens, size, percent: Math.min(100, (last.input_tokens / size) * 100) } : null,
      limits: [p?.rate_limits?.primary, p?.rate_limits?.secondary]
        .map((w, i) => w && limit(i ? "secondary" : "primary", windowName(w.window_minutes || 0), w.used_percent, w.resets_at)).filter(Boolean),
      tokens: total ? { written: total.output_tokens, read: total.input_tokens - (total.cached_input_tokens || 0), reused: total.cached_input_tokens || 0, replies: null } : null,
      cost_usd: null,
      account: p?.rate_limits?.plan_type ? { plan: p.rate_limits.plan_type } : null,
    };
  }

  const heldIn = (u) => (u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : null);
  const nothing = { model: null, effort: null, context: null, limits: [], tokens: null, cost_usd: null, account: null };

  return {
    statusFile,
    /** How many tokens a session of Claude Code on this computer holds, or null. */
    heldBy: (session) => heldIn(transcript(session)?.last?.usage),
    /** `mine`: the reader owns this Void. Anyone else does not see the account, its quota or its cost. */
    read(cur, { mine = false } = {}) {
      if (!cur) return null;
      const own = cur.id === "claude" ? claude(cur) : cur.id === "codex" ? codex(cur) : nothing;
      return {
        copilot_id: cur.id, name: cur.name, color: cur.color,
        ...own,
        ...(mine ? {} : { account: null, limits: [], cost_usd: null }),
        session: { id: cur.conversation_id || null, since: cur.paired_at || null, terminal: cur.term_name || null },
      };
    },
  };
}
