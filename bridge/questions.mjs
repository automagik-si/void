/**
 * What the copilot's program asks before it may run something, answered by the owner inside Void.
 *
 * Claude Code asks in its terminal, also in bypass mode ("Dangerous rm operation …"). Its PermissionRequest hook says so at
 * once and goes on: a hook that waits would hide the question of a subagent from the terminal. So the question is always in
 * the terminal as ever, and Void only presses there what the owner pressed here: Enter on "Yes", Escape for no.
 *
 * Right before that the screen is read again. It must show the same whole command of the same agent, untouched, as the only
 * known question that looks like it. Otherwise nothing is pressed. Nothing here ever answers by itself.
 *
 * Every other terminal of the owner is heard through `hc`, which says at once that one waits and mostly for what (`waits`). What is
 * shown and pressed there is what its own screen says. A command taller than its terminal is
 * taken from the program's own record, when exactly one there ends as the screen does. What cannot be known whole is only shown.
 * The copilot's own terminal is heard in that way, too, for as long as its program is older than the hooks and says nothing itself.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { placeOf } from "../web/app/src/address.ts";
import { isOwner } from "./roles.mjs";

const SETTLE_MS = 1200, EVERY_MS = 500, UNSEEN_MS = 60_000, ODD_MS = 1500, BACK_MS = 5000, LATE_MS = 5000;
/** "/ tmp" is not "/tmp"; only how many spaces or lines are between two words does not count, because `hc` does not say it. */
const spaced = (s) => String(s ?? "").trim().split(/\s+/).join(" ");
const squeeze = (s) => String(s ?? "").replace(/\s+/g, "");

/**
 * The lines of a command as they were before a terminal of `cols` wrapped them, as far as that is certain; else as they stand there.
 * `words` is the same command with every line break and space as one space, when `hc` said it.
 */
function unwrapped(rows, cols, words) {
  if (!cols) return rows.join("\n");
  const room = cols - 4, gaps = new Set();
  let n = 0;
  if (words) for (const c of words) { if (/\s/.test(c)) gaps.add(n); else n++; }
  let out = rows[0] ?? "", seen = squeeze(out).length;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i], first = /^ (\S+)/.exec(row)?.[1];
    const goesOn = first ? rows[i - 1].length + 1 + first.length > room : Boolean(words) && /^\S/.test(row) && seen > 0 && !gaps.has(seen);
    out += (goesOn ? "" : "\n") + row;
    seen += squeeze(row).length;
  }
  return out;
}

/** Whether `command` ends with exactly these lines of a terminal of `cols`. Fewer than 40 letters say too little. */
function endsWith(command, rows, cols) {
  const shown = squeeze(rows.join(""));
  let at = command.length;
  for (let n = shown.length; n && at > 0;) if (!/\s/.test(command[--at])) n--;
  const its = command.slice(at);
  return shown.length >= 40 && squeeze(its) === shown && spaced(unwrapped(rows, cols, its)) === spaced(its);
}

/** " Bash command · from the … agent". A narrow terminal draws the two beside each other, each in lines of its own. */
function heading(part, from) {
  const at = part[from].indexOf("· from the");
  if (at < 0 || / · from the .+? agent(\s{2,}|$)/.test(part[from])) return { what: part[from].split(/ · |\s{2,}/)[0].trim(), agent: / · from the (.+?) agent(?:\s{2,}|$)/.exec(part[from])?.[1] ?? null, end: from + 1 };
  let end = from, left = "", right = "";
  for (; end < part.length && (end === from || /^\s+$|\s{2}$/.test(part[end].slice(0, at)) && part[end].length > at); end++) { left += ` ${part[end].slice(0, at)}`; right += ` ${part[end].slice(at)}`; }
  const tidy = (s) => s.replace(/\s+/g, " ").trim();
  return { what: tidy(left), agent: /^· from the (.+?) agent$/.exec(tidy(right))?.[1] ?? "?", end };
}

/** The question on the screen of Claude Code, or null. `cut`: the terminal is too small to show all of it. */
export function readQuestion(text, { cols = null, words = null } = {}) {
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
  const quoted = (from, to) => part.slice(from, to).filter((l) => /^ ?│/.test(l)).map((l) => l.replace(/^ ?│ ?/, "")), yesNo = options.length === 2 && /1\. Yes\b/.test(options[0]) && /2\. No$/.test(options[1]);
  const reason = quoted((rules.at(-1) ?? -1) + 1).map((l) => l.trim()).join(" ");
  if (cut || top < 0 || rules.length !== 2) {
    // The lines of the command that still are there: the ones right above the last rule.
    const from = rules.length ? part.slice(0, rules.at(-1)).findLastIndex((l) => !/^ ?│/.test(l)) + 1 : 0;
    return { cut: true, untouched, plain: yesNo, end: rules.length ? quoted(from, rules.at(-1)) : [], above: under.find((l) => /^ *[↑↓] \d+ more/.test(l)) ?? "", reason };
  }
  const head = heading(part, part.findIndex(Boolean));
  const left = /\bin (\d+):(\d\d)\b/.exec(part.slice(rules[1] + 1).filter((l) => !/^ ?│/.test(l)).join(" "));
  return {
    cut: false, untouched,
    plain: head.what === "Bash command" && yesNo,
    agent: head.agent,
    description: part.slice(head.end, rules[0]).map((l) => l.trim()).filter(Boolean).join(" "),
    command: unwrapped(quoted(rules[0] + 1, rules[1]), cols, words),
    reason,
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
 * the answer. `stood()` says since when the copilot stands still, and whether words wait for it (standstill.mjs).
 */
export function createQuestions({ file = null, onEvent = () => {}, stood = () => null, whoIs = async () => null, every = EVERY_MS, backMs = BACK_MS, settle = SETTLE_MS, late = LATE_MS, now = Date.now } = {}) {
  let open = [], terminal = null, timer = null, looking = null, told = "";
  const called = (q, who) => (q.self && !q.seen ? `${who?.name ?? "Your copilot"}, or a helper,` : q.where && q.type ? `A helper of ${who?.name ?? q.where}` : who?.name);
  /** `own`: what the copilot's hooks told. `self`: one of the copilot's that only `hc` knows of. */
  const own = () => open.filter((q) => !q.where), copilots = (q) => !q.where || q.self, askedBy = (q) => whoIs(q.agent, q.self ? null : q.where).catch(() => null), waiting = new Map(); // address -> what `hc` said last of a terminal that waits
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Its address (address.ts), which stays the same as long as something waits there. */
  const placeAt = (q) => placeOf("question", q.self ? "" : q.where ?? "");
  /** One is shown: the one a link led to, then what can be answered here. */
  const front = (at = null) => { const there = open.filter((q) => q.on); return there.find((q) => placeAt(q) === at) ?? there.find((q) => q.pressing) ?? there.find((q) => q.answerable) ?? there[0] ?? null; };
  const count = () => open.filter((q) => q.on || !q.where).length;
  function tell() {
    const q = front(), is = q ? JSON.stringify([q.id, q.trouble, q.answerable, q.pressing, q.reason, q.command, q.description, count(), copilots(q) ? stood() : null]) : "";
    if (is !== told) { told = is; onEvent({ type: "question" }); }
  }

  function close(q, answer, by = null) {
    if (!open.includes(q)) return;
    open = open.filter((o) => o !== q);
    if (file && answer !== "unseen" && !q.unsure && (!q.where || q.kind === "permission")) void writeDown(q, answer, by);
    tell();
  }
  /** Never the command itself: it can hold a secret. */
  async function writeDown(q, answer, by) {
    const who = await askedBy(q), at = (ms) => new Date(ms).toISOString();
    const row = { asked_at: at(q.at), who: called(q, who) ?? q.type ?? "copilot", agent: q.agent, ...(!copilots(q) && { terminal: q.where }), tool: q.tool, what: veil(q.description), answer, answered_at: at(now()), by };
    try { fs.appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 }); } catch (e) { console.error(`[questions] ${e.message}`); }
  }

  /** One look at the terminal: which question is there, and which has left. */
  async function look() {
    const from = terminal, text = await from?.screen();
    if (from !== terminal || typeof text !== "string") return;
    const seen = readQuestion(text), any = seen !== null || asksAnything(text), alike = seen ? own().filter((q) => same(seen, q)) : [];
    for (const q of own()) {
      if (q.pressing) continue; // answer() watches it
      const here = alike.includes(q);
      if (here) {
        Object.assign(q, { on: alike[0] === q, missed: 0, reason: seen.reason, until: seen.left === null ? null : q.until ?? now() + seen.left * 1000 });
        q.answerable = q.on && !q.unsure && alike.length === 1;
        if (alike.length > 1) q.trouble = WHY.twice;
        else if (q.trouble === WHY.twice || q.odd) q.trouble = "";
        q.odd = false;
      } else if (any && !alike.length && (!seen || seen.cut || q.command === null) && own().find((o) => !o.pressing) === q && now() - q.at >= ODD_MS) {
        // It asks, but Void cannot read there what: the owner hears of it and answers in the terminal.
        Object.assign(q, { on: true, odd: true, answerable: false, missed: 0 });
      } else if (q.on ? ++q.missed >= 2 : now() - q.at > UNSEEN_MS && !any) close(q, q.on ? "in the terminal" : "unseen");
    }
    tell();
  }
  /** The one of the copilot's own that Void shows: what for, whether it can be answered here, and when it ends by itself. Undefined while Void still looks at the terminal. */
  function mine() {
    const there = open.filter((q) => copilots(q) && q.on), q = there.find((o) => o.answerable) ?? there[0];
    return q ? { tool: q.tool, here: q.answerable, until: q.until } : open.some((o) => copilots(o) && o.missed < 2) ? undefined : null;
  }
  const watch = () => (looking ||= look().catch((e) => console.error(`[questions] ${e.message}`)).finally(() => { looking = null; }));
  function keepLooking() {
    if (timer) return;
    void watch();
    timer = setInterval(() => { if (own().length) void watch(); else { clearInterval(timer); timer = null; } }, every);
    timer.unref?.();
  }

  /** Every record of the copilot's hooks, with the terminal it came from. */
  function heard(rec, from) {
    if (from !== terminal) { clear(); terminal = from; }
    const agent = rec.agent_id ?? null, command = typeof rec.tool_input?.command === "string" ? rec.tool_input.command : null, input = JSON.stringify(rec.tool_input ?? null);
    switch (rec.hook_event_name) {
      case "PermissionRequest":
        for (const q of open.filter((o) => o.self && !o.pressing)) close(q, "unseen"); // it says so itself: one question, not two
        open.push({ id: crypto.randomUUID(), agent, type: rec.agent_type ?? null, tool: String(rec.tool_name ?? ""), description: String(rec.tool_input?.description ?? ""), command, input, at: now(), on: false, missed: 0, answerable: false, pressing: false, unsure: false, odd: false, reason: "", until: null, trouble: "" });
        return keepLooking();
      case "PostToolUse": case "PostToolUseFailure": { // it ran, so it was answered
        const q = own().find((o) => o.agent === agent && o.tool === rec.tool_name && o.input === input && !o.pressing);
        return q && close(q, q.on ? "in the terminal" : "unseen");
      }
      case "Stop": case "StopFailure": case "SessionStart":
        if (!agent) for (const q of own().filter((o) => !o.agent && !o.pressing)) close(q, q.on ? "in the terminal" : "unseen");
    }
  }
  /** The program ended, and its questions with it. */
  function clear() {
    for (const q of own()) if (!q.pressing) close(q, q.on ? "the program ended" : "unseen");
    terminal = null;
  }

  // ---- Every other terminal ----
  /** What stands there is the question the owner saw: every word of it, and who asks. */
  const isIt = (seen, q) => (seen?.cut ? Boolean(q.seen?.cut) && seen.plain && ["end", "above", "reason"].every((k) => String(seen[k]) === String(q.seen[k])) : isWhole(seen, q));
  const isWhole = (seen, q) => Boolean(seen) && seen.plain && spaced(seen.command) === spaced(q.seen?.command) && ["agent", "description", "reason"].every((k) => squeeze(seen[k]) === squeeze(q.seen?.[k]));
  /** The one command of its program's own record that ends as the terminal shows, or null: none, or more than one. */
  async function recorded(q, seen) {
    if (!seen?.cut || !seen.plain || !q.from.record) return null;
    const its = (await q.from.record().catch(() => [])).filter((r) => endsWith(r.command, seen.end, q.cols) && (q.words === null || spaced(q.words) === spaced(r.command)));
    return its.length === 1 ? its[0] : null;
  }
  const readHere = (q, text) => readQuestion(text, { cols: q.cols, words: q.words });
  /**
   * `hc` told how a terminal is: `t` as hc-live.mjs has it, or null with only its address when it is gone. While it waits for somebody there is
   * one question of it; another state, or other words, end that one.
   */
  function waits(address, t, from) {
    const is = t?.status?.state === "blocked" ? JSON.stringify([t.status_ms, t.status.kind, t.status.msg]) : "", was = open.find((q) => q.where === address);
    if (is) waiting.set(address, { t, from }); else waiting.delete(address);
    if (was && was.is === is) { was.cols = t.cols; return; }
    if (was) { was.over = true; if (!was.pressing) close(was, was.on || was.seen ? "in the terminal" : "unseen"); }
    if (is && !was?.pressing) ask(address, t, from);
  }
  function ask(address, t, from, after = settle) {
    const { kind = null, msg = "" } = t.status, [, tool = "", words = null] = kind === "permission" ? /^approve ([^:]{1,80}): (.*)$/s.exec(msg ?? "") ?? [] : [];
    const q = { id: crypto.randomUUID(), where: address, self: Boolean(from.own), from, is: JSON.stringify([t.status_ms, t.status.kind, t.status.msg]), kind: kind ?? "other", words, cols: t.cols, settle: kind === "permission" ? after : 0, seen: null, agent: null, type: null, tool, at: now(), on: false, missed: 0,
      description: kind === "permission" ? "" : String(msg ?? "").replace(/^answer: /, ""), command: words, input: "null", answerable: false, pressing: false, unsure: false, over: false, reason: "", until: null, trouble: "" };
    open.push(q);
    void (async () => {
      if (q.self) { await pause(after); if (own().length) return void (open = open.filter((o) => o !== q)); } // its hooks may say it a moment later
      while (open.includes(q) && !q.on && !q.over && q.missed < 2) { await lookThere(q); if (!q.on) await pause(every / 2); }
    })();
  }
  /** Reads its screen: as it opens until something can be shown, then only when `hc` gives a sign of life or somebody presses. */
  async function lookThere(q) {
    const text = await q.from.screen().catch(() => null);
    if (!open.includes(q) || q.pressing || q.over) return;
    if (typeof text !== "string") { // its computer does not answer
      if (++q.missed >= 2) Object.assign(q, { on: false, answerable: false });
      return tell();
    }
    q.missed = 0;
    const seen = q.kind === "permission" ? readHere(q, text) : null, whole = q.record && isIt(seen, q) ? q.record : await recorded(q, seen);
    if (!open.includes(q) || q.pressing || q.over) return;
    if (seen && !seen.cut && seen.plain && seen.command && (q.words === null || spaced(q.words) === spaced(seen.command))) {
      if (q.seen && !isIt(seen, q)) { // another one stands there
        close(q, "in the terminal");
        const w = waiting.get(q.where);
        return w && ask(q.where, w.t, w.from);
      }
      Object.assign(q, { seen, command: seen.command, description: seen.description, type: seen.agent, tool: "Bash", reason: seen.reason, until: seen.left === null ? null : q.until ?? now() + seen.left * 1000, on: true, answerable: !q.unsure });
    } else if (whole) Object.assign(q, { seen, record: whole, command: whole.command, description: whole.description, type: whole.helper ? "helper" : null, tool: "Bash", reason: seen.reason, on: true, answerable: !q.unsure });
    else if (q.seen && !asksAnything(text)) q.on = false; // answered there, and `hc` is about to say so
    else if (q.seen || now() - q.at >= q.settle) Object.assign(q, { on: true, answerable: false });
    tell();
  }
  /** `hc` gave a sign of life. What waits is looked at once more: another computer can go silent without a word. */
  function beat() {
    const w = [...waiting].find(([, { from }]) => from.own);
    if (w && !open.some(copilots)) ask(w[0], w[1].t, w[1].from, late); // it still waits, and its hooks say nothing of it
    return Promise.all(open.filter((q) => q.where && !q.pressing && (!q.self || q.on || q.missed)).map(lookThere));
  }
  /** Nothing is known of the other terminals. */
  function away() { waiting.clear(); for (const q of open.filter((o) => o.where)) { q.over = true; if (!q.pressing) close(q, "unseen"); } }

  /** What the owner's page shows: one question at a time, as the terminal does. */
  async function list(at = null) {
    const q = front(at);
    if (!q) return { ok: true, question: null, more: 0 };
    const who = await askedBy(q);
    return {
      ok: true, more: count() - 1,
      question: {
        id: q.id, at: placeAt(q), agent: q.agent, where: q.self ? null : q.where ?? null, kind: q.kind ?? "permission", name: called(q, who) ?? "An agent", color: who?.color ?? null, tool: q.tool, what: q.description, why: q.reason, command: q.command ?? (q.where ? "" : JSON.stringify(JSON.parse(q.input), null, 2)),
        for_good: isForGood(q.command, q.reason), until: q.until, answerable: q.answerable, pressing: q.pressing, trouble: q.trouble, stood: copilots(q) ? stood() : null,
      },
    };
  }

  /** `id` counts once. The answer goes into the terminal only when the question still stands there as the owner saw it. */
  async function answer(id, allow, by) {
    const q = open.find((o) => o.on && o.id === id);
    if (!q) return fail(410, "gone", WHY.gone);
    if (!q.answerable || q.pressing) return fail(409, "not_here", q.trouble || "Answer this one in the terminal.");
    q.id = crypto.randomUUID();
    q.pressing = true;
    q.trouble = "";
    tell();
    let why = "";
    const may = (text) => {
      if (q.where) {
        const seen = readHere(q, text);
        why = q.over || !isIt(seen, q) ? "changed" : !seen.untouched ? "touched" : seen.left !== null && seen.left < 4 ? "ending" : "";
        return !why;
      }
      const seen = readQuestion(text), alike = seen ? own().filter((o) => same(seen, o)) : [];
      why = !alike.includes(q) ? "changed" : alike.length > 1 ? "twice" : !seen.untouched ? "touched" : seen.left !== null && seen.left < 4 ? "ending" : "";
      return !why;
    };
    const on = q.where ? q.from : terminal;
    if (q.record && (await recorded(q, q.seen))?.id !== q.record.id) why = "changed"; // another one ends the same by now, or it ran
    const pressed = !why && await on.press(allow ? "\r" : "\x1b", may).catch(() => false);
    if (!pressed) {
      Object.assign(q, { pressing: false, trouble: WHY[why || "terminal"] });
      const { trouble } = q;
      if (q.over) goOn(q, "in the terminal"); else if (q.where) void lookThere(q); else void watch();
      tell();
      return fail(409, why || "terminal", trouble);
    }
    // Read back that it left. It is never pressed a second time.
    for (const end = now() + backMs; now() < end; await pause(80)) {
      const text = await on.screen().catch(() => null), seen = readQuestion(text);
      if (!q.over && (typeof text !== "string" || (q.where ? asksAnything(text) && (!seen || (seen.cut && !q.record) || isIt(readHere(q, text), q)) : seen ? seen.cut || same(seen, q) : asksAnything(text)))) continue;
      if (q.where) goOn(q, allow ? "allowed" : "refused", by); else { close(q, allow ? "allowed" : "refused", by); void watch(); }
      return { ok: true, answer: allow ? "allowed" : "refused" };
    }
    q.pressing = false;
    if (!q.where && terminal !== on) { close(q, "the program ended", by); return fail(410, "gone", WHY.gone); }
    Object.assign(q, { unsure: true, answerable: false, trouble: WHY.unsure });
    if (file) void writeDown(q, `pressed ${allow ? "allow" : "do not allow"}, not sure that it arrived`, by);
    tell();
    return fail(502, "unsure", WHY.unsure);
  }

  /** Its terminal can ask the next thing already. */
  function goOn(q, how, by) {
    q.pressing = false;
    close(q, how, by);
    const w = waiting.get(q.where);
    if (w) ask(q.where, w.t, w.from, q.over ? settle : late); // `hc` may still tell of the one just answered
  }

  return {
    heard, clear, list, answer, waits, beat, away, mine,
    /** The place of the question that waits in this terminal, or of the one that is shown; null when none does. */
    at(address) { const q = address ? open.find((o) => o.on && o.where === address) : front(); return q ? placeAt(q) : null; },
    /** /api/questions. Only a page the owner is signed in to, and an answer only from such a page itself. */
    async handleHttp(req, url, { human = null, publicOrigin = "" } = {}) {
      const route = /^\/api\/questions(\/answer)?$/.exec(url.pathname);
      if (!route) return null;
      const reply = ({ status = 200, ...out }) => Response.json(out, { status, headers: { "Cache-Control": "no-store" } });
      if (!isOwner(human)) return reply(fail(403, "owner_only", "Only the owner of this Void answers its copilot."));
      if (!route[1]) return req.method === "GET" ? reply(await list(url.searchParams.get("at"))) : reply(fail(405, "method", "GET only."));
      if (req.method !== "POST" || !req.headers.get("content-type")?.startsWith("application/json")) return reply(fail(405, "method", "POST JSON only."));
      const from = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
      if (!from || (from !== url.origin && from !== publicOrigin) || (site && site !== "same-origin")) return reply(fail(403, "other_page", "Only Void's own page can answer."));
      const body = await req.json().catch(() => null);
      if (typeof body?.allow !== "boolean") return reply(fail(400, "bad_answer", "Say whether it is allowed."));
      return reply(await answer(body.id, body.allow, human.id));
    },
    close() { clearInterval(timer); timer = null; open = []; terminal = null; waiting.clear(); },
  };
}
