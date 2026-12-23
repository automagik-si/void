/**
 * What a purpose's agent is working on, read from its log and from nothing else: Claude Code's hooks, or Codex's
 * own session records (codex-records.mjs says what is in those).
 *
 *   steps    the list it keeps in STEPS_FILE, and how fast it gets through it
 *   files    what it edits in its copy, with the lines that came and went
 *   preview  the canvas patches it writes to PREVIEW_FILE, a picture of what it makes
 *
 * Both files are on the agent's own machine: what they hold is worked out from its edits, never read from there.
 * The preview is only ever text here: the page reads it with the canvas catalog and runs none of it.
 */

import path from "node:path";
import { applyChange, createCodexRecords } from "./codex-records.mjs";

/** Outside the copy, so that they are never committed and never count as unsaved work. */
export const PREVIEW_FILE = "/tmp/void-preview.jsonl";
export const STEPS_FILE = "/tmp/void-steps.md";
const MAX_TEXT = { [PREVIEW_FILE]: 200_000, [STEPS_FILE]: 20_000 };
const MAX_STEPS = 40;
const MAX_FILES = 200;
const SENT_FILES = 8;
const STATES = { x: "done", ">": "active", " ": "todo" };

const clip = (s, max) => {
  const clean = String(s ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const doneIn = (steps) => steps.filter((s) => s.state === "done").length;

/** `plan` is the text of STEPS_FILE: the next edit names only the lines it changes. */
export const createWork = () => ({ plan: "", steps: [], pace: null, files: [], at: "step", file: null, preview: 0, paused: null });

/** What the page and the copilot get. */
export const workView = (w) => ({
  steps: w.steps, pace: w.pace, at: w.at, file: w.file, preview: w.preview,
  files: w.files.slice(-SENT_FILES).map(({ path: file, added, removed }) => ({ path: file, added, removed })),
  file_count: w.files.length,
  ...(w.tokens && { tokens: w.tokens }), // only Codex's records say it
});

/** Waiting for a person says nothing about the agent's pace. */
export function pause(w, now) { w.paused ??= now; }
export function unpause(w, now) {
  if (w.paused === null) return;
  const waited = now - w.paused;
  w.paused = null;
  if (w.pace) w.pace = { ...w.pace, from: w.pace.from + waited, last: w.pace.last + waited };
}

/** "- [x] done", "- [>] doing", "- [ ] to do". Other lines are not steps. */
const readSteps = (text) => [...text.matchAll(/^[ \t]*[-*][ \t]+\[([xX> ])\][ \t]+(\S.*)$/gm)].slice(0, MAX_STEPS)
  .map(([, mark, title]) => ({ title: clip(title, 120), state: STATES[mark.toLowerCase()] }));

function setSteps(w, steps, now) {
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

/** `was` is the name it had, when it was moved. */
function touch(w, file, [added, removed], was = file) {
  const old = w.files.filter((f) => f.path === file || f.path === was);
  const sum = (key, more) => old.reduce((n, f) => n + f[key], more);
  // The last one is the one it shaped last.
  w.files = [...w.files.filter((f) => !old.includes(f)), { path: file, added: sum("added", added), removed: sum("removed", removed) }].slice(-MAX_FILES);
}

function inCopy(at, roots) {
  const root = at && roots.find((r) => at.startsWith(`${r}/`));
  return root ? at.slice(root.length + 1).slice(0, 300) : null;
}

function goTo(w, where, file = null) {
  if (w.at === where && w.file === file) return false;
  w.at = where;
  w.file = file;
  return true;
}

/** One of the two files holds this now. */
function hold(w, at, was, text, now) {
  if (text === null || text === was || text.length > MAX_TEXT[at]) return { changed: false };
  if (at === STEPS_FILE) {
    w.plan = text;
    return { changed: setSteps(w, readSteps(text), now) };
  }
  w.preview++;
  return { changed: true, preview: text };
}

function rewrite(text, input, response, max) {
  if (typeof input.content === "string") return input.content;
  const { old_string: from, new_string: to } = input;
  if (typeof from !== "string" || typeof to !== "string") return text;
  // Something else can have changed the file meanwhile: then the log says what it held.
  const base = text.includes(from) || typeof response?.originalFile !== "string" ? text : response.originalFile;
  if (!from) return base ? text : to;
  if (!input.replace_all) return base.replace(from, () => to);
  // Counted before it is made: a short text can ask for gigabytes.
  const parts = base.split(from);
  return base.length + (parts.length - 1) * (to.length - from.length) > max ? text : parts.join(to);
}

/* ---------- Codex ---------- */

// Calls that have not ended yet. Not kept with `w`, which goes to disk: a restart forgets them, and the next patch is whole again.
const codexReaders = new WeakMap();

function readCodexWork(w, rec, { roots, now, preview }) {
  if (!codexReaders.has(w)) codexReaders.set(w, createCodexRecords());
  const out = { changed: false };
  // Its patches can name a file from where it works, and that is the top of its copy.
  const place = (file) => path.posix.resolve(roots[0] || "/", file);
  const go = (changes) => {
    const all = changes.map((c) => place(c.move || c.path));
    const at = all.filter((f) => f === PREVIEW_FILE || inCopy(f, roots)).at(-1);
    if (!at && all.includes(STEPS_FILE)) return STEPS_FILE; // keeping its list is not a place to be
    const moved = at === PREVIEW_FILE ? goTo(w, "preview") : at ? goTo(w, "file", inCopy(at, roots)) : goTo(w, "step");
    out.changed = moved || out.changed;
    return at;
  };
  for (const act of codexReaders.get(w)(rec)) {
    if (act.kind === "tokens") {
      w.tokens = act.tokens;
      out.changed = true;
      continue;
    }
    if (act.kind === "plan") {
      const steps = act.steps.slice(0, MAX_STEPS).map((s) => ({ title: clip(s.title, 120), state: s.state }));
      if (!w.plan) out.changed = setSteps(w, steps, now) || out.changed; // the file it was asked to keep goes first
      continue;
    }
    const to = go(act.changes);
    if (act.kind === "call") {
      if (to) out.as = { name: "Edit", params: { file_path: to } };
    } else {
      for (const c of act.changes) {
        const at = place(c.move || c.path);
        if (at === PREVIEW_FILE || at === STEPS_FILE) {
          const was = at === STEPS_FILE ? w.plan : out.preview ?? preview();
          const { changed, ...news } = hold(w, at, was, applyChange(was, c), now);
          Object.assign(out, news, { changed: changed || out.changed });
        } else if (inCopy(at, roots)) {
          touch(w, inCopy(at, roots), [c.added, c.removed], inCopy(place(c.path), roots) || undefined);
          out.changed = true;
        }
      }
    }
  }
  return out;
}

/**
 * One record of the agent's log. Changes `w`, and returns { changed, preview, as }: `preview` is the picture's new
 * text, when there is one. `as` is what a Codex call amounts to, as the Claude tool that does the same. `roots` are
 * the names the agent's copy goes by, first the one the agent sees.
 */
export function readWork(w, rec, { roots = [], now = Date.now(), preview = () => "" } = {}) {
  const none = { changed: false };
  if (!rec.hook_event_name) return readCodexWork(w, rec, { roots, now, preview });
  if (rec.agent_id) return none;
  const input = rec.tool_input || {};
  const shapes = rec.tool_name === "Edit" || rec.tool_name === "Write";
  const at = typeof input.file_path === "string" && shapes ? path.posix.normalize(input.file_path) : null;
  const file = inCopy(at, roots);

  if (rec.hook_event_name === "PreToolUse") {
    if (at === STEPS_FILE) return none; // keeping its list is not a place to be
    return { changed: at === PREVIEW_FILE ? goTo(w, "preview") : file ? goTo(w, "file", file) : goTo(w, "step") };
  }
  if (rec.hook_event_name !== "PostToolUse") return none;
  if (at === PREVIEW_FILE || at === STEPS_FILE) {
    const was = at === STEPS_FILE ? w.plan : preview();
    return hold(w, at, was, rewrite(was, input, rec.tool_response, MAX_TEXT[at]), now);
  }
  if (!file) return none;
  touch(w, file, lines(rec.tool_response, input));
  return { changed: true };
}
