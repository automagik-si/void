/**
 * What Codex's session records (rollout-*.jsonl) say about its plan and its files.
 *
 * It calls a tool in one of two ways, and both are read:
 *   directly       response_item function_call `update_plan`, custom_tool_call `apply_patch`
 *   from a script  response_item custom_tool_call `exec`, whose input is JavaScript: `await tools.update_plan({…})`
 * A script is only ever read here, never run: what cannot be read as plain values is left out.
 *
 * What a patch did to each file comes in a record of its own (`patch_apply_end`, or `item_completed` with a FileChange).
 * That one is believed. Only a session that has none is read by the text of its patches.
 */

const MAX_TEXT = 1_000_000;
const MAX_VALUES = 20_000;

/* ---------- Values in a script ---------- */

const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0", "\n": "" };

/** The tools a script calls, in order: [{ name, arg() }]. `arg()` throws when it is not made of plain values. */
export function scriptCalls(src) {
  const consts = new Map(); // name -> where its value starts
  const calls = [];
  let spent = 0; // for the whole script: a short one can name one long text many times over
  const spend = (n) => { if ((spent += n) > MAX_TEXT) throw new Error("too large"); };
  const sticky = (re, i) => { re.lastIndex = i; return re.exec(src); };
  const blank = (i) => i + sticky(/(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y, i)[0].length;
  const no = (i) => { throw new Error(`not a plain value at ${i}`); };

  function string(i, depth, raw = false) {
    const quote = src[i++];
    let out = "";
    for (; src[i] !== quote; i++) {
      if (i >= src.length || (src[i] === "\n" && quote !== "`")) no(i);
      if (quote === "`" && src[i] === "$" && src[i + 1] === "{") {
        const [v, end] = value(i + 2, depth + 1);
        i = blank(end);
        if (src[i] !== "}" || typeof v === "object") no(i);
        out += v;
      } else if (src[i] !== "\\") out += src[i];
      else if (raw) out += src[i] + (src[++i] ?? no(i));
      else {
        const code = sticky(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|u\{([\da-fA-F]{1,6})\})/y, i);
        if (code) {
          out += String.fromCodePoint(parseInt(code[1] || code[2] || code[3], 16));
          i += code[0].length - 1;
        } else {
          const c = src[++i] ?? no(i);
          out += ESCAPES[c] ?? c;
        }
      }
    }
    spend(out.length);
    return [out, i + 1];
  }

  function one(i, depth) {
    i = blank(i);
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") return string(i, depth);
    if (c === "[" || c === "{") {
      const close = c === "[" ? "]" : "}";
      const out = c === "[" ? [] : {};
      for (i = blank(i + 1); src[i] !== close; ) {
        let v;
        if (c === "[") {
          [v, i] = value(i, depth + 1);
          out.push(v);
        } else {
          const word = sticky(/[\w$]+/y, i)?.[0];
          const [key, end] = word ? [word, i + word.length] : /["']/.test(src[i]) ? string(i, depth) : no(i);
          i = blank(end);
          [v, i] = src[i] === ":" ? value(i + 1, depth + 1) : word ? [value(end - word.length, depth + 1)[0], end] : no(i);
          Object.defineProperty(out, key, { value: v, enumerable: true, configurable: true, writable: true });
        }
        i = blank(i);
        if (src[i] === ",") i = blank(i + 1);
        else if (src[i] !== close) no(i);
      }
      return [out, i + 1];
    }
    const number = sticky(/-?\d+(?:\.\d+)?/y, i);
    if (number) return [Number(number[0]), i + number[0].length];
    const raw = sticky(/String\.raw\s*(?=`)/y, i);
    if (raw) return string(i + raw[0].length, depth, true);
    const word = sticky(/[A-Za-z_$][\w$]*/y, i)?.[0] ?? no(i);
    const end = i + word.length;
    if (word === "true" || word === "false") return [word === "true", end];
    if (word === "null" || word === "undefined") return [null, end];
    if (!consts.has(word)) no(i);
    return [value(consts.get(word), depth + 1)[0], end];
  }

  /** [the value, where it ends] */
  function value(i, depth = 0) {
    spend(MAX_TEXT / MAX_VALUES);
    if (depth > 50) no(i);
    let [v, end] = one(i, depth);
    for (;;) {
      const at = blank(end);
      const join = Array.isArray(v) && sticky(/\.\s*join\s*\(/y, at);
      if (join) {
        const [by, after] = one(at + join[0].length, depth + 1);
        end = blank(after);
        if (typeof by !== "string" || src[end++] !== ")") no(end);
        spend(v.length * by.length + v.reduce((n, s) => n + String(s).length, 0));
        v = v.join(by);
      } else if (src[at] === "+" && typeof v === "string") {
        const [more, after] = one(at + 1, depth + 1);
        if (typeof more === "object") no(at);
        v += more;
        spend(v.length);
        end = after;
      } else return [v, end];
    }
  }

  // Texts are stepped over: a patch can itself hold code that calls these tools.
  // One that never closes counts too: looked for again from each quote in it, a long line would take minutes.
  const next = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?|`(?:[^`\\]|\\[\s\S])*`?|(?<![\w$.])(?:const|let|var)\s+([\w$]+)\s*=(?!=)|(?<![\w$.])tools\s*\.\s*(\w+)\s*\(/g;
  for (let m; (m = next.exec(src)); ) {
    const at = next.lastIndex;
    if (m[1]) consts.set(m[1], at);
    else if (m[2]) calls.push({ name: m[2], arg: () => value(at)[0] });
  }
  return calls;
}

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
 *   { kind: "call", plan, changes }  a tool starts. `plan`: it only keeps the plan. `changes`: what it is about to change
 *   { kind: "plan", steps }          the plan is now this: [{ step, status }]
 *   { kind: "changes", changes }     these files were changed
 */
export function createCodexRecords() {
  const calls = new Map(); // call_id -> { script, plans, changes }, until its output says how it went
  const cells = new Map(); // a script that takes long goes on as a cell, and `wait` brings the rest of its output
  const seen = new Set(); // one patch can be logged in both ways
  let tells = false; // this session logs what its patches did

  const keep = (map, key, v) => { map.set(key, v); if (map.size > 50) map.delete(map.keys().next().value); };

  function begin(id, script, used) {
    const plans = [], changes = [];
    for (const { name, arg } of used) {
      if (name !== "update_plan" && name !== "apply_patch") continue;
      let v;
      try { v = arg(); } catch { continue; }
      if (name === "update_plan" && Array.isArray(v?.plan)) plans.push(v.plan);
      if (name === "apply_patch") changes.push(...readPatch(typeof v === "string" ? v : v?.input ?? ""));
    }
    if (plans.length || changes.length) keep(calls, id, { script, plans, changes });
    return [{ kind: "call", plan: used.length > 0 && used.every((u) => u.name === "update_plan"), changes }];
  }

  function finish(id, output) {
    const call = calls.get(id);
    calls.delete(id);
    if (!call) return [];
    const text = said(output);
    const cell = call.script && /^Script running with cell ID (\S+)/.exec(text)?.[1];
    if (cell) { keep(cells, cell, call); return []; }
    const ok = call.script ? /^Script completed/.test(text)
      : call.plans.length ? !/^\W*(failed|error|unsupported|aborted|update_plan is)/i.test(text)
        : /Success\. Updated|exit[ _]code"?:\s*0\b/i.test(text);
    if (!ok) return [];
    return [
      ...call.plans.map((steps) => ({ kind: "plan", steps })),
      ...(call.changes.length && !tells ? [{ kind: "changes", changes: call.changes }] : []),
    ];
  }

  function patched(id, changes, ok) {
    tells = true;
    if (!ok || (id && seen.has(id))) return [];
    if (id) { seen.add(id); if (seen.size > 50) seen.delete(seen.values().next().value); }
    const all = readChanges(changes);
    return all.length ? [{ kind: "changes", changes: all }] : [];
  }

  return function read(rec) {
    const p = rec.payload || {};
    if (rec.type === "event_msg") {
      const it = p.type === "patch_apply_end" ? p : p.type === "item_completed" && p.item?.type === "FileChange" ? p.item : null;
      return it ? patched(it.call_id || it.id, it.changes, it.success !== false && !["failed", "declined"].includes(it.status)) : [];
    }
    if (rec.type !== "response_item") return [];
    if (p.type === "function_call") {
      const args = parse(p.arguments);
      if (p.name === "wait" && cells.has(String(args.cell_id))) {
        keep(calls, p.call_id, cells.get(String(args.cell_id)));
        cells.delete(String(args.cell_id));
      }
      return begin(p.call_id, false, [{ name: p.name, arg: () => args }]);
    }
    if (p.type === "custom_tool_call") {
      const input = String(p.input ?? "");
      return p.name === "exec" ? begin(p.call_id, true, scriptCalls(input)) : begin(p.call_id, false, [{ name: p.name, arg: () => input }]);
    }
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output") return finish(p.call_id, p.output);
    return [];
  };
}
