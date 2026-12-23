/**
 * What the copilot's program asks before it may run something, answered by the owner inside Void.
 *
 * Claude Code asks in its terminal, also in bypass mode ("Dangerous rm operation …"). Its PermissionRequest hook says so at
 * once and goes on: a hook that waits would hide the question of a subagent from the terminal. So the question is always in
 * the terminal as ever, and Void only presses there what the owner pressed here: Enter on "Yes", Escape for no.
 *
 * Right before that the screen is read again. It must show the same whole command of the same agent, untouched, as the only
 * known question that looks like it. Otherwise nothing is pressed. Nothing here ever answers by itself.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { isOwner } from "./roles.mjs";

const EVERY_MS = 500, UNSEEN_MS = 60_000, ODD_MS = 1500, LATE_MS = 60_000, BACK_MS = 5000;
const squeeze = (s) => String(s ?? "").replace(/\s+/g, "");

/** The question on the screen of Claude Code, or null. `cut`: the terminal is too small to show all of it. */
export function readQuestion(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trimEnd());
  // What the program was asked to run stands behind a "│", so it cannot pass for a line of the program itself.
  const ask = lines.findLastIndex((l) => /^ ?Do you want to .*\?$/.test(l));
  if (ask < 0) return null;
  const under = lines.slice(ask + 1).filter(Boolean);
  if (!/esc to cancel/i.test(under.at(-1) ?? "")) return null; // the program's own line under it, and nothing after that
  const options = under.filter((l) => /^ ?[❯ ] ?\d\. /.test(l)).map((l) => l.trim());
  const cut = under.some((l) => /^ *[↑↓] \d+ more lines?/.test(l));
  // A key pressed in the terminal shows at once: another line is chosen, or "Yes" waits for more words.
  const untouched = options.length === 2 && options[0] === "❯ 1. Yes" && options[1] === "2. No" && under.some((l) => /tab to amend/.test(l));
  const top = lines.slice(0, ask).findLastIndex((l) => /^─{20,}$/.test(l));
  const part = lines.slice(top + 1, ask), rules = part.flatMap((l, i) => (/^╌{20,}$/.test(l) ? [i] : []));
  if (cut || top < 0 || rules.length !== 2) return { cut: true, untouched };
  const head = part.findIndex(Boolean), quoted = (from, to) => part.slice(from, to).filter((l) => /^ ?│/.test(l)).map((l) => l.replace(/^ ?│ ?/, ""));
  const left = /\bin (\d+):(\d\d)\b/.exec(part.slice(rules[1] + 1).filter((l) => !/^ ?│/.test(l)).join(" "));
  return {
    cut: false, untouched,
    agent: / · from the (.+?) agent(?:\s{2,}|$)/.exec(part[head])?.[1] ?? null,
    description: part.slice(head + 1, rules[0]).map((l) => l.trim()).filter(Boolean).join(" "),
    command: quoted(rules[0] + 1, rules[1]).join("\n"),
    reason: quoted(rules[1] + 1).map((l) => l.trim()).join(" "),
    left: left ? Number(left[1]) * 60 + Number(left[2]) : null,
  };
}
const asksAnything = (text) => String(text ?? "").split("\n").filter((l) => l.trim()).slice(-4).some((l) => /esc to cancel/i.test(l));

const same = (seen, q) => !seen.cut && q.command !== null && squeeze(seen.command) === squeeze(q.command)
  && seen.agent === (q.agent ? q.type : null) && (!q.description || squeeze(seen.description) === squeeze(q.description));

const FOR_GOOD = /\b(rm|rmdir|unlink|shred|truncate|dd|mkfs\S*|wipefs|fdisk|parted|kill|pkill|killall|reboot|shutdown|poweroff)\b|-delete\b|\bgit\b.*\b(push\b.*(\s-f\b|--force|--delete|\s\+)|reset\b.*--hard|clean|restore|checkout\b.*\s--\s|branch\b.*\s-D\b|stash\s+(drop|clear))|\b(drop|truncate)\s+(table|database|schema)\b|\bdelete\s+from\b|\b(delete|destroy|remove|purge|prune|rmi)\b|\bsystemctl\b.*\b(stop|disable|mask|kill)\b|\b(chmod|chown|chgrp)\b[^|;&\n]*\s(-\w*R|--recursive)|\b(curl|wget)\b.*\|\s*(sudo\s+(-\S+\s+)*)?(\S*\/)?(ba|z|da|k)?sh\b|\b(ba|z|da|k)?sh\b.*[<$]\(\s*(curl|wget)\b/is;
/** Whether it may delete something or cannot be undone. The page then takes a press on the button only, never Enter. */
export const isForGood = (command, reason = "") => FOR_GOOD.test(command ?? "") || /dangerous|delete|remove|destroy|irreversible/i.test(reason);

/** For what is written down: no word that could be a secret. */
export const veil = (text) => String(text ?? "").slice(0, 300)
  .replace(/\b(pass(?:word|wd)?|token|secret|api[-_ ]?key|key|bearer|authorization)\b(\s*[=:]\s*|\s+)(?=\S*[\d_=-]|["'])\S+/gi, "$1 …")
  .replace(/\b(?:sk|pk|gh[a-z]|github_pat|xox[a-z]|glpat|AKIA|AIza|eyJ)[\w.-]{8,}/g, "…").replace(/[\w+/=-]{28,}/g, "…");

const fail = (status, error, message) => ({ ok: false, status, error, message });
const WHY = {
  gone: "This question is not open any more.",
  changed: "The terminal shows something else now, so nothing was pressed.",
  touched: "Somebody is at the terminal right now, so nothing was pressed.",
  twice: "Two questions look the same, so Void cannot tell them apart. Answer in the terminal.",
  ending: "It was about to end by itself, so nothing was pressed.",
  terminal: "Void could not reach the terminal, so nothing was pressed.",
  unsure: "Void pressed it once, but cannot see that the terminal took it. Look in the terminal.",
};

/**
 * `whoIs(agent)` gives { name, color } of one of the crew, or of the copilot for null. `file` is where it is written down who asked, for what, and
 * the answer. `onLate(question, seconds)` is called once when nobody answered for a while: the place for telling the owner somewhere else.
 */
export function createQuestions({ file = null, onEvent = () => {}, onLate = () => {}, whoIs = async () => null, lateMs = LATE_MS, every = EVERY_MS, backMs = BACK_MS, now = Date.now } = {}) {
  let open = [], terminal = null, timer = null, looking = null, told = "";
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  const front = () => open.find((q) => q.on) ?? null;
  function tell() {
    const q = front(), is = q ? JSON.stringify([q.id, q.trouble, q.answerable, q.pressing, q.reason, open.length]) : "";
    if (is !== told) { told = is; onEvent({ type: "question" }); }
  }

  function close(q, answer, by = null) {
    if (!open.includes(q)) return;
    open = open.filter((o) => o !== q);
    if (file && answer !== "unseen" && !q.unsure) void writeDown(q, answer, by);
    tell();
  }
  /** Never the command itself: it can hold a secret. */
  async function writeDown(q, answer, by) {
    const who = await whoIs(q.agent).catch(() => null), at = (ms) => new Date(ms).toISOString();
    const row = { asked_at: at(q.at), who: who?.name ?? q.type ?? "copilot", agent: q.agent, tool: q.tool, what: veil(q.description), answer, answered_at: at(now()), by };
    try { fs.appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 }); } catch (e) { console.error(`[questions] ${e.message}`); }
  }

  /** One look at the terminal: which question is there, and which has left. */
  async function look() {
    const from = terminal, text = await from?.screen();
    if (from !== terminal || typeof text !== "string") return;
    const seen = readQuestion(text), any = seen !== null || asksAnything(text), alike = seen ? open.filter((q) => same(seen, q)) : [];
    for (const q of [...open]) {
      if (q.pressing) continue; // answer() watches it
      const here = alike.includes(q);
      if (here) {
        Object.assign(q, { on: alike[0] === q, missed: 0, reason: seen.reason, until: seen.left === null ? null : q.until ?? now() + seen.left * 1000 });
        q.answerable = q.on && !q.unsure && alike.length === 1;
        if (alike.length > 1) q.trouble = WHY.twice;
        else if (q.trouble === WHY.twice || q.odd) q.trouble = "";
        q.odd = false;
      } else if (any && !alike.length && (!seen || seen.cut || q.command === null) && open.find((o) => !o.pressing) === q && now() - q.at >= ODD_MS) {
        // It asks, but Void cannot read there what: the owner hears of it and answers in the terminal.
        Object.assign(q, { on: true, odd: true, answerable: false, missed: 0 });
      } else if (q.on ? ++q.missed >= 2 : now() - q.at > UNSEEN_MS && !any) close(q, q.on ? "in the terminal" : "unseen");
      if (q.on && !q.late && now() - q.at >= lateMs) { q.late = true; onLate({ id: q.id, agent: q.agent, at: q.at }, Math.round((now() - q.at) / 1000)); }
    }
    tell();
  }
  const watch = () => (looking ||= look().catch((e) => console.error(`[questions] ${e.message}`)).finally(() => { looking = null; }));
  function keepLooking() {
    if (timer) return;
    void watch();
    timer = setInterval(() => { if (open.length) void watch(); else { clearInterval(timer); timer = null; } }, every);
    timer.unref?.();
  }

  /** Every record of the copilot's hooks, with the terminal it came from. */
  function heard(rec, from) {
    if (from !== terminal) { clear(); terminal = from; }
    const agent = rec.agent_id ?? null, command = typeof rec.tool_input?.command === "string" ? rec.tool_input.command : null, input = JSON.stringify(rec.tool_input ?? null);
    switch (rec.hook_event_name) {
      case "PermissionRequest":
        open.push({ id: crypto.randomUUID(), agent, type: rec.agent_type ?? null, tool: String(rec.tool_name ?? ""), description: String(rec.tool_input?.description ?? ""), command, input, at: now(), on: false, missed: 0, answerable: false, pressing: false, unsure: false, odd: false, late: false, reason: "", until: null, trouble: "" });
        return keepLooking();
      case "PostToolUse": case "PostToolUseFailure": { // it ran, so it was answered
        const q = open.find((o) => o.agent === agent && o.tool === rec.tool_name && o.input === input && !o.pressing);
        return q && close(q, q.on ? "in the terminal" : "unseen");
      }
      case "Stop": case "StopFailure": case "SessionStart":
        if (!agent) for (const q of open.filter((o) => !o.agent && !o.pressing)) close(q, q.on ? "in the terminal" : "unseen");
    }
  }
  /** The program ended, and its questions with it. */
  function clear() {
    for (const q of [...open]) if (!q.pressing) close(q, q.on ? "the program ended" : "unseen");
    terminal = null;
  }

  /** What the owner's page shows: one question at a time, as the terminal does. */
  async function list() {
    const q = front();
    if (!q) return { ok: true, question: null, more: 0 };
    const who = await whoIs(q.agent).catch(() => null);
    return {
      ok: true, more: open.length - 1,
      question: {
        id: q.id, agent: q.agent, name: who?.name ?? "An agent", color: who?.color ?? null, tool: q.tool, what: q.description, why: q.reason, command: q.command ?? JSON.stringify(JSON.parse(q.input), null, 2),
        for_good: isForGood(q.command, q.reason), until: q.until, answerable: q.answerable, pressing: q.pressing, trouble: q.trouble,
      },
    };
  }

  /** `id` counts once. The answer goes into the terminal only when the question still stands there as the owner saw it. */
  async function answer(id, allow, by) {
    const q = front();
    if (!q || typeof id !== "string" || q.id !== id) return fail(410, "gone", WHY.gone);
    if (!q.answerable || q.pressing) return fail(409, "not_here", q.trouble || "Answer this one in the terminal.");
    q.id = crypto.randomUUID();
    q.pressing = true;
    q.trouble = "";
    tell();
    let why = "";
    const may = (text) => {
      const seen = readQuestion(text), alike = seen ? open.filter((o) => same(seen, o)) : [];
      why = !alike.includes(q) ? "changed" : alike.length > 1 ? "twice" : !seen.untouched ? "touched" : seen.left !== null && seen.left < 4 ? "ending" : "";
      return !why;
    };
    const on = terminal, pressed = await on.press(allow ? "\r" : "\x1b", may).catch(() => false);
    if (!pressed) {
      Object.assign(q, { pressing: false, trouble: WHY[why || "terminal"] });
      tell();
      void watch();
      return fail(409, why || "terminal", q.trouble);
    }
    // Read back that it left. It is never pressed a second time.
    for (const end = now() + backMs; now() < end; await pause(80)) {
      const text = await on.screen().catch(() => null), seen = readQuestion(text);
      if (typeof text !== "string" || (seen ? seen.cut || same(seen, q) : asksAnything(text))) continue;
      close(q, allow ? "allowed" : "refused", by);
      void watch();
      return { ok: true, answer: allow ? "allowed" : "refused" };
    }
    q.pressing = false;
    if (terminal !== on) { close(q, "the program ended", by); return fail(410, "gone", WHY.gone); }
    Object.assign(q, { unsure: true, answerable: false, trouble: WHY.unsure });
    if (file) void writeDown(q, `pressed ${allow ? "allow" : "do not allow"}, not sure that it arrived`, by);
    tell();
    return fail(502, "unsure", WHY.unsure);
  }

  return {
    heard, clear, list, answer,
    /** /api/questions. Only a page the owner is signed in to, and an answer only from such a page itself. */
    async handleHttp(req, url, { human = null, publicOrigin = "" } = {}) {
      const route = /^\/api\/questions(\/answer)?$/.exec(url.pathname);
      if (!route) return null;
      const reply = ({ status = 200, ...out }) => Response.json(out, { status, headers: { "Cache-Control": "no-store" } });
      if (!isOwner(human)) return reply(fail(403, "owner_only", "Only the owner of this Void answers its copilot."));
      if (!route[1]) return req.method === "GET" ? reply(await list()) : reply(fail(405, "method", "GET only."));
      if (req.method !== "POST" || !req.headers.get("content-type")?.startsWith("application/json")) return reply(fail(405, "method", "POST JSON only."));
      const from = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
      if (!from || (from !== url.origin && from !== publicOrigin) || (site && site !== "same-origin")) return reply(fail(403, "other_page", "Only Void's own page can answer."));
      const body = await req.json().catch(() => null);
      if (typeof body?.allow !== "boolean") return reply(fail(400, "bad_answer", "Say whether it is allowed."));
      return reply(await answer(body.id, body.allow, human.id));
    },
    close() { clearInterval(timer); timer = null; open = []; terminal = null; },
  };
}
