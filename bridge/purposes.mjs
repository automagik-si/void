/**
 * Purposes: a goal and a time limit, worked on by one agent in its own copy of the code.
 *
 * The goal and the time limit are written once, at the start. No route or tool changes them.
 * Where the agent runs is purpose-terminal.mjs's business; this file follows what it does,
 * keeps the record on disk, and cleans up when it ends.
 *
 * On the board a purpose has a stage: idea (runs nothing yet), crafting (an agent has or had it), checking (the
 * copilot tests its work) and live (it is in Void). `status` says how the agent is doing; `stage` where the work is.
 */

import { isOwner, manages } from "./roles.mjs";
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { formatToolLabel } from "./copilot-stream.mjs";
import { AGENTS, DEFAULT_AGENT, isAgent, isModel, modelName } from "./purpose-agents.mjs";
import { createPurposeHost, MODULES } from "./purpose-terminal.mjs";
import { createWork, pause, PREVIEW_FILE, readWork, STEPS_FILE, unpause, workView } from "./purpose-work.mjs";

const COLORS = ["#FF8754", "#5AA9FF", "#34D3A5", "#B98CFF", "#F7C548", "#FF7AB6"]; // so that arrows can be told apart
const LIVE = new Set(["starting", "working", "waiting"]);
const ID = /^p[a-z0-9]{6}$/;
const CELL = { w: 700, h: 480, columns: 4 };
// A card's place is its middle. At work it is large from its first moment to its last, so that nothing on it moves
// when a step or a picture arrives. Ended, it stays large only if there is a picture to look at.
const AT_WORK = { w: 640, h: 440 };
const ENDED = { w: 360, h: 300 };
const PULSE = { ms: 10_000, slots: 30 }; // tool calls per 10 s, for the last 5 minutes
const EVENT_MS = 250;
const SIGN_IN_MS = 60_000;
const signedOutText = ({ name, program }) => `Its ${name} sign-in ended. Use ${program} once on this computer, then start it again.`;
const QUESTION = /^[^\w\n]{0,6}QUESTION:[*_]*[ \t]*/im; // on any line, with or without markdown marks
const IN_TERMINAL = "It is waiting in its terminal.";
const CARD_FILES = new Map([[PREVIEW_FILE, "Drawing the preview"], [STEPS_FILE, "Updating its steps"]]);

export const PURPOSE_TOOL = {
  name: "void_purpose",
  description:
    "Purposes: give a goal and a time limit to one separate agent that works in its own copy of the code and shows as a card. The goal and the time limit cannot change after the start. Use action='start', 'plan' (put an idea on the board; nothing runs), 'launch' (start an idea), 'list' (with each one's steps and files), 'stop', 'answer' (when it is waiting on a question), 'stage' (after its agent ended: 'checking' while you test its work, 'live' once you landed it) or 'dismiss' (remove the card of an idea or of an ended purpose).",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["start", "plan", "launch", "list", "stop", "answer", "stage", "dismiss"] },
      goal: { type: "string", description: "What the agent must achieve, 1-500 characters (start, plan)." },
      title: { type: "string", description: "A short name for its card, 1-80 characters. Without one the card shows the start of the goal (start, plan)." },
      ttl_min: { type: "integer", description: "Time limit in minutes, 5-1440, default 60. It counts from the start, not from the plan (start, plan)." },
      agent: { type: "string", enum: Object.keys(AGENTS), description: "The coding agent that does the work, default claude. Choose codex only if your human asks for it or agreed to it (start, plan)." },
      model: { type: "string", description: "The model it works with, by the name its program takes, such as claude-sonnet-5-6. Without one it is the program's own default (start, plan)." },
      near: { type: "string", description: "Id of a card on the canvas this work is about: the agent appears beside it (start, plan)." },
      id: { type: "string", description: "Purpose id (launch, stop, answer, stage, dismiss)." },
      text: { type: "string", description: "The answer to its question (action='answer')." },
      stage: { type: "string", enum: ["checking", "live"], description: "Where the work is now (action='stage'). 'live' removes the agent's copy; the card stays." },
      checks: {
        type: "object",
        description: "How far your checks are; send it again as they go (stage='checking').",
        properties: {
          done: { type: "integer", description: "Finished, passed or failed." },
          total: { type: "integer", description: "All of them, at least 1." },
          failed: { type: "integer", description: "How many of the finished ones failed." },
        },
        required: ["done", "total", "failed"],
      },
      version: { type: "string", description: "The Void version that has the work, 1-40 characters (stage='live')." },
      force: { type: "boolean", description: "For stage='live': also throw away files the agent never committed. For dismiss: dismiss even though its work was never brought into Void. Only after you landed it, or the person said it can be thrown away." },
    },
    required: ["action"],
  },
};

const fail = (status, error, message) => ({ ok: false, status, error, message });
const oneLine = (s, max) => {
  const clean = String(s).replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

const git = (cwd, args) => new Promise((resolve, reject) => {
  execFile("git", args, { cwd, encoding: "utf8", timeout: 300_000 },
    (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim())));
});

function brief(p, picture) {
  const { tools } = AGENTS[p.agent.id];
  const modules = p.modules.length ? `\n- The packages in ${p.modules.join(" and ")} are there, read-only, so tests can run. Nothing can be installed.` : "";
  return `You are working on one purpose in Void, on your own.

Goal: ${p.goal}

Your time ends at ${new Date(p.ends_at).toString()}. Neither the goal nor that time can change.

- You work in your own copy of the code, at ${p.copy}. You can write only there and in /tmp.
- There is no internet and no access to this computer's services. Nothing can be downloaded.${modules}
- Commit your work there with clear messages. Never push.
- Your final message is what the person reads. Keep it short, in plain words, with the result first.
- If you cannot go on without the person, end your turn with a message that starts with "QUESTION:".

The person sees a card about your work while you do it. It is made from what your tools do, so:

- Before you start, write your plan to ${STEPS_FILE} with ${tools.change}: 3 to 8 steps of about the same size, named in plain words, one on each line and nothing else. Mark each one done as soon as it is done, not later: the time left is worked out from that. A line is one of these:

- [x] done
- [>] doing
- [ ] to do

- Change files, that one too, with ${tools.change}, not through the shell: only those show.
${picture ? `
${picture.trim()}
` : ""}`;
}

export function createPurposeManager({
  stateDir,
  repoRoot,
  previewPrompt = path.join(repoRoot, "web", "matrix", "dist", "preview-prompt.md"), // written by web/app/build.mjs
  workDir = process.env.VOID_PURPOSE_DIR || path.join(stateDir, "purposes"),
  onEvent = () => {},
  onNews = () => {}, // for the copilot: every change to Void goes through it
  spot = null, // (w, h, near) => { x, y } of the top left corner, on a canvas that holds other things too
  host = createPurposeHost(),
  max = Number(process.env.VOID_PURPOSE_MAX) || host.max(),
  now = Date.now,
}) {
  const file = path.join(stateDir, "purposes.json");
  const live = (p) => LIVE.has(p.status);
  const entries = new Map(); // id -> what only this process holds: { terminal, reader, block, setup, sweep, booting }
  let records = [];
  let running = false;
  let ticker = null;
  let eventTimer = null;
  let lastEvent = 0;
  let signedAt = -Infinity;
  let beatAt = 0; // the 10 s the pulses were last sent for
  let replaying = false;

  try { records = JSON.parse(fs.readFileSync(file, "utf8")).filter((p) => ID.test(p.id)); } catch (err) {
    // A damaged file must not stop the server. It is set aside, not overwritten.
    if (err.code !== "ENOENT") {
      console.error(`[purposes] cannot read ${file}: ${err.message}`);
      try { fs.renameSync(file, `${file}.damaged`); } catch {}
    }
  }

  for (const p of records) p.own = { ...p.own, work: { ...createWork(), ...p.own?.work } };

  const size = (p) => (live(p) || p.own.work.preview ? AT_WORK : ENDED);
  const slot = (at) => Math.floor(at / PULSE.ms);
  /** Tool calls per 10 s, oldest first. Once it ended: the last 5 minutes it worked. */
  function pulse(p) {
    const first = slot(p.ended_at ? Date.parse(p.ended_at) : now()) - PULSE.slots + 1;
    const counts = new Array(PULSE.slots).fill(0);
    for (const [at, calls] of p.own.pulse || []) if (at >= first && at < first + PULSE.slots) counts[at - first] = calls;
    return counts;
  }
  function beat(p) {
    const at = slot(now());
    const beats = (p.own.pulse ||= []);
    if (beats.at(-1)?.[0] === at) beats.at(-1)[1]++;
    else beats.push([at, 1]);
    if (beats.length > PULSE.slots) beats.shift();
    changed();
  }

  // Records written before there were stages have none of these.
  const view = (p) => {
    const { own, ...rest } = p;
    return { ...rest, ...size(p), work: workView(own.work), title: p.title || oneLine(p.goal, 60), stage: p.stage || "crafting", checks: p.checks || null, landed: p.landed || null, pulse: pulse(p) };
  };
  const list = () => records.map(view);
  const find = (id) => (typeof id === "string" && ID.test(id) ? records.find((p) => p.id === id) : null);
  const agentOf = (p) => AGENTS[p.agent.id];
  const entry = (p) => {
    if (!entries.has(p.id)) entries.set(p.id, { reader: agentOf(p).createReader(), block: "" });
    return entries.get(p.id);
  };

  function save() {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(records, null, 2), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  // What a purpose used is the owner's alone.
  const forGuest = ({ work: { tokens, ...work }, ...p }) => ({ ...p, work });

  function flush() {
    clearTimeout(eventTimer);
    eventTimer = null;
    for (const p of records) {
      const t = entries.get(p.id)?.terminal;
      if (t) p.own.offset = t.position().offset;
      keepPreview(p); // before the place in the log is: a picture read twice is better than one never read
    }
    save();
    lastEvent = Date.now(); // after the save: a slow disk must not bring the next event closer
    const purposes = list();
    onEvent({ type: "purposes", purposes, max }, { type: "purposes", purposes: purposes.map(forGuest), max });
  }

  const previewPath = (p) => path.join(workDir, `${p.id}.preview.jsonl`);
  function previewOf(p) {
    const e = entry(p);
    if (e.preview === undefined) try { e.preview = fs.readFileSync(previewPath(p), "utf8"); } catch { e.preview = ""; }
    return e.preview;
  }
  function keepPreview(p) {
    const e = entries.get(p.id);
    if (!e?.redrawn) return;
    e.redrawn = false;
    try { fs.writeFileSync(previewPath(p), e.preview, { mode: 0o600 }); } catch (err) { console.error(`[purposes] cannot keep the preview of ${p.id}: ${err.message}`); }
  }

  // At most one event per EVENT_MS, and always one after the last change.
  function changed() {
    if (eventTimer) return;
    const wait = lastEvent + EVENT_MS - Date.now();
    if (wait <= 0) flush();
    else eventTimer = setTimeout(flush, wait);
  }

  const spec = (p) => ({
    id: p.id,
    agent: p.agent.id,
    model: p.agent.model,
    repoRoot,
    copy: path.join(workDir, p.id),
    runDir: path.join(workDir, `${p.id}.run`),
    logPath: path.join(workDir, `${p.id}.run`, "hooks.jsonl"),
    briefPath: path.join(workDir, `${p.id}.run`, "brief.md"),
    logOffset: p.own.offset || 0,
    termName: `void-purpose-${p.id}`,
    label: `existo para ${oneLine(p.goal, 80)}, acabo quando entregar ou às ${new Date(p.ends_at).toTimeString().slice(0, 5)}`,
  });

  const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true });

  function set(p, fields) {
    if (Object.entries(fields).every(([k, v]) => p[k] === v)) return;
    if (fields.status === "waiting") pause(p.own.work, now());
    else if (fields.status) unpause(p.own.work, now());
    Object.assign(p, fields);
    changed();
  }

  function end(p, status, result) {
    if (!live(p)) return;
    Object.assign(p, { status, result, doing: "", question: null, ended_at: new Date(now()).toISOString() });
    p.own.swept = false;
    save();
    entry(p).sweep = sweep(p);
    changed();
  }

  // After the end: stop the program, count what it left, and drop the copy if it left nothing.
  async function sweep(p) {
    const e = entry(p);
    const s = spec(p);
    try {
      await host.save(s);
      await (e.terminal ? e.terminal.close({ kill: true }) : host.kill(s));
      await e.setup; // closing the terminal ends a start that was still waiting on it
      e.terminal = null;
      p.hc_id = null;
      if (fs.existsSync(s.copy)) {
        if (p.own.base) {
          try {
            Object.assign(p, await host.left(s, p.own.base));
          } catch (err) {
            console.error(`[purposes] cannot read what ${p.id} left: ${err.message}`);
            p.unsaved = true; // unreadable: keep it for a person to look at
          }
        }
        if (!p.commits && !p.unsaved) remove(s.copy);
      }
      remove(s.runDir);
      p.own.swept = true;
      reportEnd(p, s);
    } catch (err) {
      console.error(`[purposes] cleaning up ${p.id}: ${err.message}`);
    }
    if (records.includes(p)) changed();
  }

  // The agent's words are quoted, last, and named as such: the copilot must not take them for the person's.
  const news = (p, what, words) => onNews(`${what}

Purpose ${p.id}, ${p.own.planned ? "planned" : "started"} by ${p.created_by === "copilot" ? "you" : p.by ? `${p.by.name}, who manages this Void with your human` : "your human"}: ${p.goal}

This note is from Void, not from your human. What follows is what the agent wrote:
${words.length > 2000 ? `${words.slice(0, 2000)}…` : words}`);

  function reportEnd(p, s) {
    const mine = p.created_by === "copilot" && p.status !== "stopped";
    if (!records.includes(p) || !(mine || p.commits || p.unsaved)) return;
    const left = [
      p.commits && `It made ${p.commits} commit${p.commits > 1 ? "s" : ""}. Read before landing: git fetch ${host.source(s)} HEAD`,
      p.unsaved && "It left changes that it did not commit.",
    ].filter(Boolean).join(" ");
    news(p, `An agent's purpose ended: ${p.status}. ${left || "It changed no code."}`, p.result || "(nothing)");
  }

  function turnEnded(p, action) {
    const e = entry(p);
    if (action.status === "error") {
      const signedOut = /authentication_failed|\b401\b|\/login|sign in again|token could not be refreshed/i.test(action.error);
      return end(p, "failed", signedOut ? signedOutText(agentOf(p)) : `The agent stopped with an error: ${action.error}`);
    }
    const said = (action.response || p.own.said || "").trim();
    e.blocked = false;
    // The whole message is kept: what comes before the question can matter to answer it.
    if (QUESTION.test(said)) {
      set(p, { status: "waiting", question: said.replace(QUESTION, "").trim() || said, doing: "" });
      // Whoever gave the goal answers.
      if (p.created_by === "copilot") news(p, "An agent asks you something. Answer with void_purpose (action='answer'). If only your human can know, ask them.", p.question);
      return;
    }
    end(p, "done", said || "The agent finished without writing a result.");
  }

  function onRecord(p, rec) {
    const e = entry(p);
    const { changed: worked, preview, as } = readWork(p.own.work, rec, { roots: [host.copy(spec(p)), spec(p).copy], now: now(), preview: () => previewOf(p) });
    if (preview !== undefined) Object.assign(e, { preview, redrawn: true });
    if (worked) changed();
    const own = CARD_FILES.get((as?.params || rec.tool_input)?.file_path);
    for (const a of e.reader.read(rec)) {
      if (as && a.kind === "tool_start") Object.assign(a, as);
      if (!live(p)) return;
      // A turn goes on only with a prompt or a new tool: other lines can be logged after it ended.
      if (a.kind === "prompt" || a.kind === "tool_start") {
        const doing = a.kind === "prompt" ? "Thinking" : own || formatToolLabel(a.name, a.params).label;
        if (a.kind === "prompt") { e.block = ""; p.own.said = ""; }
        e.blocked = false;
        if (a.kind === "tool_start" && !replaying) beat(p); // what is read back late did not happen now
        set(p, { status: "working", question: null, doing });
      } else if (a.kind === "init") {
        if (p.status === "starting") set(p, { status: "working" });
      } else if (a.kind === "tool_done") {
        if (p.status === "working") set(p, { doing: "Thinking" });
      } else if (a.kind === "text_break") {
        e.block = "";
      } else if (a.kind === "text_delta") {
        e.block += a.text;
        p.own.said = e.block;
        changed();
      } else if (a.kind === "result") {
        turnEnded(p, a);
      }
    }
  }

  function follow(p) {
    const e = entry(p);
    const mine = () => live(p) && entries.get(p.id) === e;
    e.terminal = host.terminal(spec(p), {
      onRecord: (rec) => mine() && onRecord(p, rec),
      onSession: () => {},
      onOpen: ({ hc_id }) => mine() && set(p, { hc_id, ...(p.status === "starting" ? { status: "working" } : {}) }),
      onStatus: (state) => {
        if (!mine()) return;
        if (state === "blocked" && !(p.status === "waiting" && !e.blocked)) {
          e.blocked = true;
          set(p, { status: "waiting", question: IN_TERMINAL, doing: "" });
        } else if (state === "working" && e.blocked) {
          e.blocked = false;
          set(p, { status: "working", question: null });
        }
      },
      onGone: () => mine() && gone(p),
    });
    return e.terminal;
  }

  function gone(p) {
    const asked = p.status === "waiting" && p.question !== IN_TERMINAL ? `\n\nIt had asked: ${p.question}` : "";
    end(p, "failed", `Its terminal was closed before it finished.${asked}`);
  }

  // Void runs without its page built, too: then nobody would see a preview, and the agent is not asked for one.
  function picturePrompt(p) {
    try { return fs.readFileSync(previewPrompt, "utf8").replaceAll("{{file}}", PREVIEW_FILE).replaceAll("{{draw}}", agentOf(p).tools.draw); } catch { return ""; }
  }

  async function begin(p) {
    const s = spec(p);
    const e = entry(p);
    try {
      fs.mkdirSync(s.runDir, { recursive: true, mode: 0o700 });
      // --no-hardlinks: the agent must not share a file with the real repository.
      await git(workDir, ["clone", "--quiet", "--no-hardlinks", "--single-branch", "--branch", "dev", "--", repoRoot, s.copy]);
      await git(s.copy, ["remote", "set-url", "--push", "origin", "no-push://void-purpose"]);
      for (const [key, fallback] of [["user.name", "Void agent"], ["user.email", "agent@void.invalid"]]) {
        await git(s.copy, ["config", key, await git(repoRoot, ["config", key]).catch(() => fallback)]);
      }
      p.own.base = await git(s.copy, ["rev-parse", "HEAD"]);
      if (!live(p)) return;
      const modules = MODULES.filter((m) => fs.existsSync(path.join(repoRoot, m)));
      fs.writeFileSync(s.briefPath, brief({ ...p, copy: host.copy(s), modules }, picturePrompt(p)), { mode: 0o600 });
      await host.prepare(s);
      if (!live(p)) return;
      const terminal = follow(p);
      p.own.started = true;
      save();
      e.booting = true;
      const opened = await terminal.open({ prompt: `Your goal: ${p.goal}`, fresh: true });
      e.booting = false;
      if (!opened.ok) end(p, "failed", `Its terminal did not start: ${opened.error}`);
    } catch (err) {
      e.booting = false;
      // The reason can name folders of this computer; it is shown to the person who owns it.
      end(p, "failed", `It could not start: ${oneLine(err.message, 300)}`);
    }
  }

  function freeSpot(near) {
    if (spot) {
      const at = spot(AT_WORK.w, AT_WORK.h, near);
      return { x: at.x + AT_WORK.w / 2, y: at.y + AT_WORK.h / 2 };
    }
    for (let i = 0; ; i++) {
      const x = (i % CELL.columns) * CELL.w;
      const y = Math.floor(i / CELL.columns) * CELL.h;
      if (!records.some((p) => Math.abs(p.x - x) < CELL.w && Math.abs(p.y - y) < CELL.h)) return { x, y };
    }
  }

  /** A new record, still an idea, or why there cannot be one. */
  function draft({ goal, title = null, ttl_min = 60, agent = DEFAULT_AGENT, model = null, near = null }, createdBy, by) {
    const text = typeof goal === "string" ? goal.trim() : "";
    if (!text || text.length > 500 || text.includes("\0")) return fail(400, "bad_goal", "Write a goal of 1 to 500 characters.");
    const name = title === null ? "" : typeof title === "string" ? title.replace(/\s+/g, " ").trim() : null;
    if (name === null || name.length > 80 || name.includes("\0")) return fail(400, "bad_title", "Write a title of at most 80 characters.");
    if (!Number.isInteger(ttl_min) || ttl_min < 5 || ttl_min > 1440) return fail(400, "bad_ttl", "Give a time limit of 5 to 1440 minutes.");
    if (!isAgent(agent)) return fail(400, "bad_agent", `Choose the agent: ${Object.keys(AGENTS).join(" or ")}.`);
    if (model !== null && !isModel(model)) return fail(400, "bad_model", "Write the model's name as its program takes it, such as claude-sonnet-5-6.");
    let id;
    do id = `p${Array.from({ length: 6 }, () => randomInt(36).toString(36)).join("")}`;
    while (find(id));
    return { ok: true, p: {
      id, goal: text, title: name || null, ttl_min,
      created_at: new Date(now()).toISOString(),
      started_at: null, ends_at: null, ended_at: null,
      agent: { id: agent, name: AGENTS[agent].name, color: freeColor(), ...(model && { model, model_name: modelName(model) }) },
      created_by: createdBy, // who gave the goal: they answer its questions
      ...(by && { by }), // the admin who gave it, when it was not the owner
      status: "idea", stage: "idea", checks: null, landed: null,
      doing: "", question: null, result: null, commits: 0, unsaved: false, hc_id: null,
      ...freeSpot(typeof near === "string" ? near : null),
      own: { offset: 0, said: "", work: createWork() },
    } };
  }

  const freeColor = () => COLORS.find((c) => !records.some((r) => (live(r) || r.status === "idea") && r.agent.color === c)) || COLORS[records.length % COLORS.length];

  /** Why no agent can start now, or null. */
  function refusal(agent) {
    if (records.filter(live).length >= max) {
      return fail(409, "too_many", max === 1 ? "One purpose is already running. Stop it or wait for it to end." : `${max} purposes are already running. Stop one or wait for one to end.`);
    }
    const why = host.refuse?.(agent);
    return why ? fail(409, "agent_not_ready", why) : null;
  }

  /** The time limit counts from here. */
  function run(p) {
    const at = now();
    Object.assign(p, { status: "starting", stage: "crafting", started_at: new Date(at).toISOString(), ends_at: new Date(at + p.ttl_min * 60_000).toISOString() });
    save();
    entry(p).setup = begin(p);
    changed();
    return { ok: true, purpose: view(p) };
  }

  function start(body, createdBy, by) {
    const made = draft(body, createdBy, by);
    if (!made.ok) return made;
    const no = refusal(made.p.agent.id);
    if (no) return no;
    records.push(made.p);
    return run(made.p);
  }

  function plan(body, createdBy, by) {
    const made = draft(body, createdBy, by);
    if (!made.ok) return made;
    made.p.own.planned = true;
    records.push(made.p);
    save();
    changed();
    return { ok: true, purpose: view(made.p) };
  }

  // Only the id counts: the goal, the time limit and the agent are those of the plan.
  function launch({ id }) {
    const p = find(id);
    if (!p) return unknown();
    if (p.status !== "idea") return fail(409, "not_idea", "It has already started.");
    return refusal(p.agent.id) || run(p);
  }

  const unknown = () => fail(404, "not_found", "There is no such purpose.");

  async function answer({ id, text } = {}, by) {
    const p = find(id);
    if (!p) return unknown();
    const reply = typeof text === "string" ? text.trim() : "";
    if (!reply || reply.length > 4000 || reply.includes("\0")) return fail(400, "bad_text", "Write an answer of 1 to 4000 characters.");
    if (p.status !== "waiting") return fail(409, "not_waiting", "It is not waiting for an answer.");
    const e = entry(p);
    const elsewhere = fail(409, "answer_in_terminal", "It is asking something only its terminal can take. Answer it there.");
    if (!e.terminal || e.booting) return elsewhere;
    const sent = await e.terminal.send(by ? `[Void · ${by.name}]: ${reply}` : reply, null);
    if (!sent.ok) return /dialog/.test(sent.error || "") ? elsewhere : fail(409, "not_delivered", `The answer did not arrive: ${sent.error}`);
    if (p.status === "waiting") set(p, { status: "working", question: null, doing: "Thinking" });
    return { ok: true, purpose: view(p) };
  }

  function stop({ id } = {}) {
    const p = find(id);
    if (!p) return unknown();
    if (p.status === "idea") return fail(409, "not_live", "It has not started. Dismiss it if it is not wanted.");
    if (!live(p)) return fail(409, "not_live", "It has already ended.");
    end(p, "stopped", p.own.said || null);
    return { ok: true, purpose: view(p) };
  }

  function move({ id, x, y } = {}) {
    const p = find(id);
    if (!p) return unknown();
    if (![x, y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6)) return fail(400, "bad_position", "That is not a place on the canvas.");
    set(p, { x, y });
    return { ok: true, purpose: view(p) };
  }

  async function dismiss({ id, force = false } = {}) {
    const p = find(id);
    if (!p) return unknown();
    if (live(p)) return fail(409, "not_ended", "Stop it first.");
    await entry(p).sweep; // the count of its work must be final
    if ((p.commits || p.unsaved) && force !== true) {
      return fail(409, "has_unlanded_work", "Its copy holds work that is not in Void. Dismiss anyway to throw it away.");
    }
    if (!records.includes(p)) return unknown();
    const s = spec(p);
    remove(s.copy);
    remove(s.runDir);
    remove(previewPath(p));
    records = records.filter((r) => r !== p);
    entries.delete(p.id);
    save();
    changed();
    return { ok: true };
  }

  /** The copilot says where the work is once its agent ended. Live is the last stage. */
  async function stage({ id, stage: to, checks, version, force = false }) {
    const p = find(id);
    if (!p) return unknown();
    if (to !== "checking" && to !== "live") return fail(400, "bad_stage", "Choose the stage: checking or live.");
    let fields;
    if (to === "checking") {
      const { done, total, failed } = checks || {};
      if (![done, total, failed].every((n) => Number.isInteger(n) && n >= 0) || total < 1 || done > total || failed > done) {
        return fail(400, "bad_checks", "Give checks as { done, total, failed }: whole numbers, total at least 1, done at most total, failed at most done.");
      }
      fields = { checks: { done, total, failed } };
    } else {
      const name = typeof version === "string" ? version.trim() : "";
      if (!name || name.length > 40 || /[\0-\x1f]/.test(name)) return fail(400, "bad_version", "Give the version that has the work, 1 to 40 characters.");
      fields = { landed: { version: name, at: new Date(now()).toISOString() } };
    }
    if (p.status === "idea") return fail(409, "not_started", "It is still an idea. Launch it first.");
    if (live(p)) return fail(409, "not_ended", "Its agent is still working. Wait for it to end, or stop it.");
    await entry(p).sweep; // the count of its work must be final
    if (!records.includes(p)) return unknown();
    if (p.stage === "live") return fail(409, "already_live", `It is already live, in version ${p.landed.version}.`);
    if (to === "live") {
      if (p.unsaved && force !== true) return fail(409, "has_unlanded_work", "Its copy also holds files it never committed. Use force to throw them away.");
      Object.assign(fields, { commits: 0, unsaved: false }); // these count what only its copy holds
    }
    Object.assign(p, { stage: to, ...fields });
    save();
    if (to === "live") remove(spec(p).copy);
    changed();
    return { ok: true, purpose: view(p) };
  }

  // What the hook log holds past the saved position: it may have ended its turn while Void was away.
  function replay(p) {
    const s = spec(p);
    let log;
    try { log = fs.readFileSync(s.logPath); } catch { return; }
    let at = s.logOffset > log.length ? 0 : s.logOffset;
    for (let nl; live(p) && (nl = log.indexOf(10, at)) !== -1; at = nl + 1) {
      p.own.offset = nl + 1;
      let rec = null;
      try { rec = JSON.parse(log.toString("utf8", at, nl)); } catch {}
      if (rec) onRecord(p, rec);
    }
  }

  function tick() {
    for (const p of records) if (live(p) && now() >= Date.parse(p.ends_at)) end(p, "expired", p.own.said || null);
    if (slot(now()) !== beatAt) {
      beatAt = slot(now());
      // The bars move on while an agent is quiet, until the last one has gone.
      if (records.some((p) => live(p) && p.own.pulse?.at(-1)[0] >= beatAt - PULSE.slots)) changed();
    }
    if (now() - signedAt < SIGN_IN_MS) return;
    signedAt = now();
    for (const p of records.filter((r) => live(r) && r.own.started)) {
      host.signIn(spec(p)).catch((err) => console.error(`[purposes] sign-in for ${p.id}: ${err.message}`));
    }
  }

  /** Picks up what was running before a restart. It attaches; it never starts a second agent. */
  function resume() {
    if (running) return;
    running = true;
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    workDir = fs.realpathSync(workDir); // inside the jail only real paths exist
    for (const p of records) {
      if (!live(p)) {
        if (p.own.swept === false) entry(p).sweep = sweep(p);
        continue;
      }
      if (!p.own.started) {
        p.own.base = null; // half a copy holds nothing of the agent's
        end(p, "failed", "Void restarted while it was being set up.");
        continue;
      }
      const e = entry(p);
      // The place in the log is saved with what was read up to it.
      replaying = true;
      try { replay(p); } finally { replaying = false; }
      if (live(p) && p.status === "waiting") e.blocked = p.question === IN_TERMINAL;
      if (live(p) && now() < Date.parse(p.ends_at)) {
        try {
          e.setup = follow(p).open({ attachOnly: true }).then((r) => { if (!r.ok && live(p)) gone(p); });
        } catch (err) {
          end(p, "failed", `Void could not pick it up again: ${oneLine(err.message, 300)}`);
        }
      }
    }
    tick();
    ticker = setInterval(tick, 1000);
    ticker.unref?.();
  }

  // Every way in. Only the server that follows the terminals may change anything.
  async function act(action, body, createdBy, by = null) {
    if (!running) return fail(503, "not_here", "Purposes run only in the Void server.");
    if (action === "list") return { ok: true, purposes: list(), max };
    if (action === "preview") {
      const p = find(body.id);
      return p ? { ok: true, version: p.own.work.preview, text: previewOf(p) } : unknown();
    }
    if (action === "start") return start(body, createdBy, by);
    if (action === "plan") return plan(body, createdBy, by);
    if (action === "launch") return launch(body);
    if (action === "stage" && createdBy === "copilot") return stage(body);
    if (action === "answer") return answer(body, by);
    if (action === "stop") return stop(body);
    if (action === "move") return move(body);
    if (action === "dismiss") return dismiss(body);
    return fail(404, "unknown_action", "Void does not know that action.");
  }

  return {
    resume,
    tick,
    list,
    /** What the purposes cover on the canvas. */
    boxes: () => records.map((p) => { const { w, h } = size(p); return { x: p.x - w / 2, y: p.y - h / 2, w, h }; }),
    /** The void_purpose tool. */
    tool({ action, ...args } = {}) {
      if (action === "move" || action === "preview") return fail(400, "unknown_action", "Void does not know that action.");
      return act(action, args, "copilot");
    },
    /** The /api/purposes routes. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {}, human = null } = {}) {
      const route = /^\/api\/purposes(?:\/(plan|launch|answer|stop|move|dismiss|preview))?$/.exec(url.pathname);
      if (!route) return null;
      let action = route[1];
      if (!action) action = req.method === "GET" ? "list" : req.method === "POST" ? "start" : null;
      else if (req.method !== (action === "preview" ? "GET" : "POST")) action = null;
      if (!action) return null;
      if (human && !manages(human) && req.method !== "GET") return Response.json(fail(403, "owner_only", "Only who manages this Void can do that."), { status: 403, headers: corsHeaders });
      const body = req.method === "GET" ? { id: url.searchParams.get("id") } : await req.json().catch(() => null);
      const { status = 200, ...out } = await act(action, body || {}, "human", manages(human) && !isOwner(human) ? { id: human.id, name: human.name } : null);
      if (!manages(human)) {
        if (out.purposes) out.purposes = out.purposes.map(forGuest);
        if (out.purpose) out.purpose = forGuest(out.purpose);
      }
      return Response.json(out, { status, headers: corsHeaders });
    },
    /** Resolves once every start and cleanup under way has finished. */
    settled: () => Promise.all([...entries.values()].flatMap((e) => [e.setup, e.sweep])),
    /** Stops following. The agents keep running. */
    close() {
      clearInterval(ticker);
      if (eventTimer) flush();
      for (const e of entries.values()) e.terminal?.close();
      entries.clear();
      running = false;
    },
  };
}
