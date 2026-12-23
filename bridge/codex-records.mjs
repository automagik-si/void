/**
 * What Codex's session records (rollout-*.jsonl) say about the files it changes, its plan and its tokens.
 *
 * What a patch did to each file comes in a record of its own (`patch_apply_end`, or `item_completed` with a FileChange),
 * also when a script (`exec`) made the patch. That one is believed. Only a session that has none is read by the text of
 * its `apply_patch` calls. Scripts are not read: what they pass on can be computed.
 */

/* ---------- Patches ---------- */

const linesOf = (text) => (text ? String(text).replace(/\n$/, "").split("\n") : []);

/** [{ at, lines }]: `at` is the first old line it is about, counted from 1. The counts say which lines are the hunk's: a removed "-- x" looks like a header. */
function readDiff(diff) {
  const hunks = [];
  let old = 0, fresh = 0;
  for (const line of String(diff ?? "").split("\n")) {
    if (old > 0 || fresh > 0) {
      if (line[0] === "\\") continue; // "No newline at end of file"
      if (line[0] !== "+") old--;
      if (line[0] !== "-") fresh--;
      hunks.at(-1).lines.push(line || " ");
      continue;
    }
    const head = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (!head) continue;
    [old, fresh] = [Number(head[2] ?? 1), Number(head[3] ?? 1)];
    hunks.push({ at: Number(head[1]) + (old ? 0 : 1), lines: [] });
  }
  return hunks;
}

/** The text of an apply_patch call: it names files and shows lines, but has no line numbers. */
function readPatch(text) {
  const changes = [];
  let c = null;
  for (const line of String(text).split("\n")) {
    const file = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    if (file) changes.push((c = { type: file[1].toLowerCase(), path: file[2], move: null, hunks: [], content: "" }));
    else if (line.startsWith("*** End Patch")) break;
    else if (!c) continue;
    else if (line.startsWith("*** Move to: ")) c.move = line.slice(13).trim();
    else if (line.startsWith("*** ")) continue;
    else if (c.type === "add") c.content += line[0] === "+" ? `${line.slice(1)}\n` : "";
    else if (c.type === "update") {
      if (line.startsWith("@@")) c.hunks.push({ at: null, lines: [] });
      else {
        if (!c.hunks.length) c.hunks.push({ at: null, lines: [] });
        c.hunks.at(-1).lines.push(line || " ");
      }
    }
  }
  return changes.map(counted);
}

function counted(c) {
  const all = c.hunks.flatMap((h) => h.lines);
  const count = (sign) => all.filter((l) => l[0] === sign).length;
  return { ...c, added: c.type === "add" ? linesOf(c.content).length : count("+"), removed: c.type === "delete" ? linesOf(c.content).length : count("-") };
}

const readChanges = (changes) => Object.entries(changes && typeof changes === "object" ? changes : {})
  .filter(([, c]) => ["add", "update", "delete"].includes(c?.type))
  .map(([path, c]) => counted({ type: c.type, path, move: typeof c.move_path === "string" ? c.move_path : null, hunks: readDiff(c.unified_diff), content: typeof c.content === "string" ? c.content : "" }));

/** What a file holds after a change, or null when the change does not fit what it held. */
export function applyChange(text, c) {
  if (c.type === "add") return c.content;
  if (c.type !== "update") return null;
  const old = linesOf(text);
  const out = [];
  let from = 0;
  let looks = 5_000_000; // many lines that are nearly the same could be compared for minutes
  for (const h of c.hunks) {
    const was = h.lines.filter((l) => l[0] !== "+").map((l) => l.slice(1));
    const fits = (i) => i >= from && i + was.length <= old.length && was.every((l, k) => looks-- > 0 && old[i + k] === l);
    let at = h.at === null ? (was.length ? from : old.length) : h.at - 1;
    if (!fits(at)) for (at = from; at <= old.length && !fits(at); at++);
    if (at > old.length || !fits(at)) return null;
    for (; from < at; from++) out.push(old[from]);
    out.push(...h.lines.filter((l) => l[0] !== "-").map((l) => l.slice(1)));
    from += was.length;
  }
  for (; from < old.length; from++) out.push(old[from]);
  return out.length ? `${out.join("\n")}\n` : "";
}

/* ---------- Records ---------- */

const parse = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const said = (out) => (Array.isArray(out) ? out.map((c) => c?.text || "").join("") : typeof out === "string" ? out : JSON.stringify(out ?? ""));

/**
 * `read(rec)` gives what a record says, in order:
 *   { kind: "call", changes }     a tool starts. `changes`: what it is about to change, as far as that is known
 *   { kind: "changes", changes }  these files were changed
 *   { kind: "plan", steps }       its own list, as it now is
 *   { kind: "tokens", tokens }    what the whole session used so far
 */
export function createCodexRecords() {
  const calls = new Map(); // call_id -> its changes, until its output says how it went
  const seen = new Set(); // one patch can be logged in both ways
  let tells = false; // this session logs what its patches did

  function begin(id, name, patch) {
    const changes = name === "apply_patch" ? readPatch(patch ?? "") : [];
    if (changes.length) {
      calls.set(id, changes);
      if (calls.size > 50) calls.delete(calls.keys().next().value);
    }
    return [{ kind: "call", changes }];
  }

  function finish(id, output) {
    const changes = calls.get(id);
    calls.delete(id);
    const ok = changes && !tells && /Success\. Updated|exit[ _]code"?:\s*0\b/i.test(said(output));
    return ok ? [{ kind: "changes", changes }] : [];
  }

  function patched(id, changes, ok) {
    tells = true;
    if (!ok || (id && seen.has(id))) return [];
    if (id) { seen.add(id); if (seen.size > 50) seen.delete(seen.values().next().value); }
    const all = readChanges(changes);
    return all.length ? [{ kind: "changes", changes: all }] : [];
  }

  const PLAN = { completed: "done", in_progress: "active", pending: "todo" };
  const planned = (plan) => ({ kind: "plan", steps: (Array.isArray(plan) ? plan : []).map((s) => ({ title: s?.step, state: PLAN[s?.status] || "todo" })) });

  return function read(rec) {
    const p = rec.payload || {};
    if (rec.type === "event_msg") {
      const used = p.type === "token_count" && p.info?.total_token_usage;
      if (used) return [{ kind: "tokens", tokens: { written: used.output_tokens || 0, read: (used.input_tokens || 0) - (used.cached_input_tokens || 0), reused: used.cached_input_tokens || 0 } }];
      const it = p.type === "patch_apply_end" ? p : p.type === "item_completed" && p.item?.type === "FileChange" ? p.item : null;
      return it ? patched(it.call_id || it.id, it.changes, it.success !== false && !["failed", "declined"].includes(it.status)) : [];
    }
    if (rec.type !== "response_item") return [];
    if (p.type === "function_call") {
      const args = parse(p.arguments);
      return p.name === "update_plan" ? [planned(args.plan)] : begin(p.call_id, p.name, args.input);
    }
    if (p.type === "custom_tool_call") return begin(p.call_id, p.name, p.input);
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output") return finish(p.call_id, p.output);
    return [];
  };
}
