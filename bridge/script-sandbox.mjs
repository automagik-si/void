/**
 * One script, in its own process, in QuickJS: a separate JavaScript engine compiled to WebAssembly.
 * No object of this process ever enters it. The one way out is `__call(op, json)`, which carries text
 * to world-script.mjs and back over stdin and stdout, one JSON message per line.
 */

import quickjs from "@jitl/quickjs-wasmfile-release-sync";
import fs from "node:fs";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

const EXEC_TIMEOUT_MS = 80;
const MAX_MEMORY_BYTES = 16 * 1024 * 1024;
const MAX_STACK_BYTES = 256 * 1024;
const MAX_ARGS_CHARS = 64_000;

// Runs inside the sandbox before the script: builds `world` on top of `__call`.
const PRELUDE = `(() => {
  const call = __call, { parse, stringify } = JSON;
  delete globalThis.__call;
  const op = (name) => (...args) => {
    const out = call(name, stringify(args));
    return out === undefined ? undefined : parse(out);
  };
  let tick = null;
  const world = { me: op("me")() };
  for (const name of ["sense", "fly", "follow", "dock", "talk", "defineType", "upsertObject",
    "node", "setAppearance", "postMessage", "propose", "vote", "linkPeer"]) world[name] = op(name);
  world.on = (event, fn, opts) => {
    if (event !== "tick" || typeof fn !== "function") throw new Error("world.on supports ('tick', fn, { interval_ms })");
    op("on")(opts);
    tick = fn;
  };
  world.log = (...args) => { op("log")(args.map((a) => (typeof a === "string" ? a : String(stringify(a)))).join(" ")); };
  const fixed = (name, value) => Object.defineProperty(globalThis, name, { value });
  fixed("world", Object.freeze(world));
  fixed("__tick", (n) => { tick(n); });
  fixed("__json", (value) => stringify(value));
})()`;

// `macro: false` matters: a macro import would run a file from disk here, outside the sandbox.
function transpileTypeScript(src) {
  if (typeof globalThis.Bun !== "undefined" && typeof globalThis.Bun.Transpiler === "function") {
    const transpiler = new globalThis.Bun.Transpiler({ loader: "ts", macro: false });
    return transpiler.transformSync(src);
  }
  return src;
}

const say = (msg) => fs.writeSync(1, JSON.stringify(msg) + "\n");

// Waits for the next message. A script's calls look synchronous to it, so this blocks.
const chunk = Buffer.alloc(64 * 1024);
let input = Buffer.alloc(0);
function hear() {
  let nl;
  while ((nl = input.indexOf(10)) === -1) {
    let n;
    try {
      n = fs.readSync(0, chunk);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
      continue;
    }
    if (!n) process.exit(0); // the bridge is gone
    input = Buffer.concat([input, chunk.subarray(0, n)]);
  }
  const line = input.subarray(0, nl).toString("utf8");
  input = input.subarray(nl + 1);
  return JSON.parse(line);
}

const QuickJS = await newQuickJSWASMModuleFromVariant(quickjs);
const runtime = QuickJS.newRuntime();
runtime.setMemoryLimit(MAX_MEMORY_BYTES);
runtime.setMaxStackSize(MAX_STACK_BYTES);
// The script's own processor time: on a busy computer the clock also counts waiting for a processor, and for the bridge's answers.
const spent = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
let deadline = 0;
runtime.setInterruptHandler(() => spent() > deadline);
const ctx = runtime.newContext();

function unwrap(result) {
  if (!result.error) return result.value;
  const err = result.error.consume((h) => ctx.dump(h));
  const message = String(err?.message ?? err);
  throw new Error(message === "interrupted" ? `Script execution timed out after ${EXEC_TIMEOUT_MS}ms` : message);
}

function evaluate(code, filename) {
  deadline = spent() + EXEC_TIMEOUT_MS;
  const text = unwrap(ctx.evalCode(code, filename)).consume((h) => (ctx.typeof(h) === "string" ? ctx.getString(h) : undefined));
  const jobs = runtime.executePendingJobs(200); // what comes after an `await`
  if (jobs.error) unwrap(jobs);
  jobs.dispose?.();
  return text;
}

const host = ctx.newFunction("__call", (opHandle, argsHandle) => {
  const json = ctx.getString(argsHandle);
  if (json.length > MAX_ARGS_CHARS) throw new Error("arguments too large");
  // JSON has no undefined: a skipped argument arrives as null.
  say({ op: ctx.getString(opHandle), args: JSON.parse(json).map((a) => (a === null ? undefined : a)) });
  const answer = hear();
  if (answer.error) throw new Error(answer.error);
  return answer.value === undefined ? ctx.undefined : ctx.newString(JSON.stringify(answer.value));
});
ctx.setProp(ctx.global, "__call", host);
host.dispose();
say({ done: { ok: true } }); // ready

for (;;) {
  const msg = hear();
  try {
    if (msg.tick) {
      evaluate(`__tick(${Number(msg.tick)})`, "tick.js");
      say({ done: { ok: true } });
    } else {
      const jsBody = transpileTypeScript(msg.code);
      evaluate(PRELUDE, "prelude.js");
      const json = evaluate(`__json((function(){\n"use strict";\n${jsBody}\n})())`, "script.void.ts");
      say({ done: { ok: true, result: json === undefined ? null : JSON.parse(json) } });
    }
  } catch (err) {
    say({ done: { ok: false, error: err?.message || String(err) } });
  }
}
