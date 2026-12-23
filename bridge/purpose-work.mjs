/**
 * What a purpose's agent is working on, read from its hook log and from nothing else:
 *
 *   steps    its own list (TodoWrite), and how fast it gets through it
 *   files    what it edits in its copy, with the lines that came and went
 *   preview  the canvas patches it writes to PREVIEW_FILE, a picture of what it makes
 *
 * The preview is only ever text here: the page reads it with the canvas catalog and runs none of it.
 */

import path from "node:path";

/** Outside the copy, so that it is never committed and never counts as unsaved work. */
export const PREVIEW_FILE = "/tmp/void-preview.jsonl";
const MAX_PREVIEW = 200_000;
const MAX_STEPS = 40;
const MAX_FILES = 200;
const SENT_FILES = 8;
const STATES = { completed: "done", in_progress: "active", pending: "todo" };

const clip = (s, max) => {
  const clean = String(s ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const doneIn = (steps) => steps.filter((s) => s.state === "done").length;

export const createWork = () => ({ steps: [], pace: null, files: [], at: "step", file: null, preview: 0, paused: null });

/** What the page and the copilot get. */
export const workView = (w) => ({
  steps: w.steps, pace: w.pace, at: w.at, file: w.file, preview: w.preview,
  files: w.files.slice(-SENT_FILES).map(({ path: file, added, removed }) => ({ path: file, added, removed })),
  file_count: w.files.length,
});

/** Waiting for a person says nothing about the agent's pace. */
export function pause(w, now) { w.paused ??= now; }
export function unpause(w, now) {
  if (w.paused === null) return;
  const waited = now - w.paused;
  w.paused = null;
  if (w.pace) w.pace = { ...w.pace, from: w.pace.from + waited, last: w.pace.last + waited };
}

function setSteps(w, todos, now) {
  const steps = todos.slice(0, MAX_STEPS)
    .map((t) => ({ title: clip(t?.content, 120), state: STATES[t?.status] || "todo" }))
    .filter((s) => s.title);
  if (JSON.stringify(steps) === JSON.stringify(w.steps)) return false;
  const done = doneIn(steps);
  const goesOn = w.pace && steps.some((s) => w.steps.some((o) => o.title === s.title));
  // `done` counts only what was finished under Void's eyes: a step that was listed as done took no time that is known.
  if (!goesOn) w.pace = { from: now, last: now, done: 0, base: done };
  else if (done - w.pace.base > w.pace.done) w.pace = { ...w.pace, done: done - w.pace.base, last: now };
  w.steps = steps;
  return true;
}

function lines(response, input) {
  const patch = response?.structuredPatch;
  if (Array.isArray(patch) && patch.length) {
    const all = patch.flatMap((h) => (Array.isArray(h?.lines) ? h.lines : []));
    return [all.filter((l) => String(l).startsWith("+")).length, all.filter((l) => String(l).startsWith("-")).length];
  }
  const text = typeof input.content === "string" && response?.type === "create" ? input.content : "";
  return [text ? text.replace(/\n$/, "").split("\n").length : 0, 0];
}

function touch(w, file, [added, removed]) {
  const old = w.files.find((f) => f.path === file);
  // The last one is the one it shaped last.
  w.files = [...w.files.filter((f) => f !== old), { path: file, added: (old?.added || 0) + added, removed: (old?.removed || 0) + removed }].slice(-MAX_FILES);
}

function redraw(text, input, response) {
  if (typeof input.content === "string") return input.content;
  const { old_string: from, new_string: to } = input;
  if (typeof from !== "string" || typeof to !== "string") return text;
  // Something else can have changed the file meanwhile: then the log says what it held.
  const base = text.includes(from) || typeof response?.originalFile !== "string" ? text : response.originalFile;
  if (!from) return base ? text : to;
  if (!input.replace_all) return base.replace(from, () => to);
  // Counted before it is made: a short text can ask for gigabytes.
  const parts = base.split(from);
  return base.length + (parts.length - 1) * (to.length - from.length) > MAX_PREVIEW ? text : parts.join(to);
}

/**
 * One record of the hook log. Changes `w`, and returns { changed, preview }: `preview` is the picture's new text,
 * when there is one. `roots` are the names the agent's copy goes by.
 */
export function readWork(w, rec, { roots = [], now = Date.now(), preview = () => "" } = {}) {
  const none = { changed: false };
  if (rec.agent_id) return none;
  const input = rec.tool_input || {};
  const shapes = rec.tool_name === "Edit" || rec.tool_name === "Write";
  const at = typeof input.file_path === "string" && shapes ? path.posix.normalize(input.file_path) : null;
  const root = at && roots.find((r) => at.startsWith(`${r}/`));
  const file = root ? at.slice(root.length + 1).slice(0, 300) : null;

  if (rec.hook_event_name === "PreToolUse") {
    if (rec.tool_name === "TodoWrite") return none; // keeping its list is not a place to be
    const [where, on] = at === PREVIEW_FILE ? ["preview", null] : file ? ["file", file] : ["step", null];
    if (w.at === where && w.file === on) return none;
    w.at = where;
    w.file = on;
    return { changed: true };
  }
  if (rec.hook_event_name !== "PostToolUse") return none;
  if (rec.tool_name === "TodoWrite") return { changed: Array.isArray(input.todos) && setSteps(w, input.todos, now) };
  if (at === PREVIEW_FILE) {
    const was = preview();
    const text = redraw(was, input, rec.tool_response);
    if (text === was || text.length > MAX_PREVIEW) return none;
    w.preview++;
    return { changed: true, preview: text };
  }
  if (!file) return none;
  touch(w, file, lines(rec.tool_response, input));
  return { changed: true };
}
