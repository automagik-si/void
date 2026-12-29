/**
 * Turns a face (one TSX text) into what web/app/src/face/worker.ts runs, or says in words why it cannot.
 *
 * The text comes from agents and strangers, and a compiler is not made for that: Bun runs `import … with { type:
 * "macro" }` while it compiles. So the imports are read here and taken out, no other `import` may be in the text, and
 * the compiling happens in a process of its own (this file, run) with an empty environment and a time limit.
 */
import { createHash } from "node:crypto";
import { limit } from "./cpu-limit.mjs";

export const MAX_FACE = 128 * 1024; // bytes, as in the kernel
const TIME_MS = 4000; // of processor time (cpu-limit.mjs)
const AT_ONCE = 2;

export const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 32);

const lineOf = (text, at) => text.slice(0, at).split("\n").length;
const wrong = (line, why) => { throw Object.assign(new Error(`Line ${line}: ${why}`), { said: true }); };
const NAME = /^[A-Za-z_$][\w$]*$/;

/** `import React, { useState as s } from "react"` as plain declarations. */
function declare(clause, from, line) {
  const out = [];
  const braces = /^([^{]*)(?:\{([^{}]*)\})?\s*$/.exec(clause);
  if (!braces) wrong(line, "this import cannot be read.");
  const name = (n) => (NAME.test(n) ? n : wrong(line, `"${n.slice(0, 40)}" is not a name.`));
  for (const part of braces[1].split(",").map((s) => s.trim()).filter(Boolean)) {
    const all = /^\*\s+as\s+(\S+)$/.exec(part);
    if (!all && from === "void") wrong(line, 'import { useThing, useHistory, useLive, Words, Thing, act } from "void".');
    out.push(all ? `${name(all[1])}=__from("${from}")` : `${name(part)}=__from("${from}").default`);
  }
  const some = (braces[2] ?? "").split(",").map((s) => s.trim()).filter((s) => s && !/^type\s/.test(s)).map((s) => {
    const [a, b] = s.split(/\s+as\s+/);
    return b === undefined ? name(a) : `${name(a)}:${name(b)}`;
  });
  if (some.length) out.push(`{${some.join(",")}}=__from("${from}")`);
  return out.length ? `const ${out.join(",")};` : "";
}

/** The text without its imports, on the same lines. Afterwards there is no `import` in it at all. */
export function takeImports(text) {
  const gap = /(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[^]*?\*\/|"use client";?)*/y;
  const statement = /import(?=[\s{*"'])\s*(type\s)?([^"';]{0,2000})(["'])([^"'\n]{0,200})\3[ \t]*;?/y;
  let head = "", at = 0;
  for (;;) {
    gap.lastIndex = at;
    const between = gap.exec(text)?.[0] ?? "";
    head += between;
    at += between.length;
    statement.lastIndex = at;
    const m = statement.exec(text);
    if (!m) break;
    const [all, type, clause, , from] = m, line = lineOf(text, at);
    if (from !== "react" && from !== "void") wrong(line, `"${from.slice(0, 60)}" cannot be imported. There is only "react" and "void".`);
    if (!/\sfrom\s*$|\}from\s*$/.test(clause)) wrong(line, "this import cannot be read.");
    head += (type ? "" : declare(clause.replace(/from\s*$/, "").trim(), from, line)) + "\n".repeat(all.split("\n").length - 1);
    at += all.length;
  }
  const rest = text.slice(at);
  const other = /\bimport\b|\\u(?:00[4-7][0-9a-f]|\{0*[4-7][0-9a-f]\})/i.exec(rest);
  if (other) wrong(lineOf(text, at + other.index), other[0][0] === "\\" ? "write letters as letters, not as \\u codes." : 'the word "import" may stand only at the top of a face, once for "react" and once for "void".');
  return head + rest;
}

/** Bun prints one statement per line, so its exports can be read from the start of a line. */
function takeExports(code) {
  let made = 0;
  const after = [];
  const out = code
    .replace(/^export default (async )?(function|class) ([\w$]+)/m, (_, a = "", what, name) => { made++; after.push(`__face.default=${name};`); return `${a}${what} ${name}`; })
    .replace(/^export default /m, () => { made++; return "__face.default = "; })
    .replace(/^export \{([^}]*)\};?$/gm, (_, list) => { const d = /([\w$]+) as default/.exec(list); if (d) { made++; after.push(`__face.default=${d[1]};`); } return ""; })
    .replace(/^export (?=(const|let|var|function|class|async) )/gm, "");
  if (made !== 1) throw Object.assign(new Error("A face needs one `export default function Face()`."), { said: true });
  return `${out}\n${after.join("")}`;
}

/**
 * A drawing in an answer: only JSX, or a whole component, without a word about where its helpers come from. It becomes a
 * face on the same lines, so that an error names the line that Claude wrote.
 */
export function asFace(text) {
  const own = text.replace(/^(?:\s*import\s[^;"']*?["'](?:react|void)["'];?[ \t]*(?=\n|$))+/, (all) => "\n".repeat(all.split("\n").length - 1));
  const head = 'import * as React from "react";import { useState, useEffect, useRef, useMemo, useCallback, useReducer, useLayoutEffect, Fragment } from "react";import { useView, say } from "void";';
  if (/^\s*</.test(own)) return `${head}export default function Draw(){const {w,day,still}=useView();return (<>${own.trimEnd().replace(/;$/, "")}\n</>)}`;
  const name = /^\s*(?:async\s+)?function\s+([A-Z]\w*)/m.exec(own)?.[1];
  return `${head}${own}${!/^\s*export\s+default\b/m.test(own) && name ? `\nexport default ${name};` : ""}`;
}

function compileHere(text) {
  const plain = takeImports(text);
  const bun = new Bun.Transpiler({ loader: "tsx", target: "browser", tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "__h", jsxFragmentFactory: "__F" } } });
  let code;
  try { code = bun.transformSync(plain); } catch (e) {
    const first = e?.errors?.[0] ?? e, at = first?.position;
    throw Object.assign(new Error(at ? `Line ${at.line}: ${first.message}. ${String(at.lineText ?? "").trim().slice(0, 160)}` : String(first?.message ?? first)), { said: true });
  }
  return takeExports(code);
}

const waiting = [];
let running = 0;
/** { code } or { error }. Never throws. */
export async function compileFace(text) {
  if (typeof text !== "string" || !text.trim()) return { error: "The face is empty." };
  const size = Buffer.byteLength(text);
  if (size > MAX_FACE) return { error: `The face has ${size} bytes. At most ${MAX_FACE} are allowed.` };
  if (running >= AT_ONCE) await new Promise((go) => waiting.push(go));
  running++;
  try {
    const child = Bun.spawn([process.execPath, "run", "--no-install", import.meta.path], { stdin: new Blob([text]), stdout: "pipe", stderr: "ignore", cwd: "/", env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" } });
    const stopLooking = limit(child.pid, TIME_MS, () => child.kill("SIGKILL"));
    const out = await new Response(child.stdout).text().finally(stopLooking);
    await child.exited;
    if (child.signalCode) return { error: "The face took too long to compile." };
    return JSON.parse(out);
  } catch { return { error: "The face could not be compiled." }; } finally { running--; waiting.shift()?.(); }
}

if (import.meta.main) {
  let answer;
  try { answer = { code: compileHere(await Bun.stdin.text()) }; } catch (e) { answer = { error: e?.said ? e.message : "The face could not be compiled." }; }
  process.stdout.write(JSON.stringify(answer));
}
