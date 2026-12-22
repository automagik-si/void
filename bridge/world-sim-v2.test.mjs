/**
 * Isolated Void v0.2 World-Simulator Tests:
 * 1. Live Station Workspace context & collision radar (station-context.mjs)
 * 2. Spatial Work Artifacts drop/list/resolve & safe URL sanitization (world-artifacts.mjs)
 * 3. Sandboxed `void_script` ("free the model") execution, sandbox escape blocking,
 *    reactive tick + stop, trace JSONL persistence, and Rust `void-kernel` live fork!
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStationsSnapshot, clearStationGitCacheForTests } from "./station-context.mjs";
import { createArtifactStore } from "./world-artifacts.mjs";
import { createScriptEngine } from "./world-script.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-v02-test-"));

try {
  // 1. Station context + git collision radar
  clearStationGitCacheForTests();
  const beings = [
    {
      card: {
        id: "builder-1",
        name: "Builder",
        role: "Coding Agent",
        office_zone: "Design Studio",
        default_room: "design-studio",
        home_pos: [-560, 455],
      },
      runtime: { hc_id: "t01", status: "working" },
    },
  ];
  const actors = [{ id: "builder-1", name: "Builder", pose: "working", status: "working", hc_id: "t01" }];
  const stations = buildStationsSnapshot({ beings, actors });
  const studio = stations.find((s) => s.id === "design-studio");
  assert.ok(studio, "station derived from Being card");
  assert.equal(studio.x, -560);
  assert.equal(studio.y, 455 - 166);
  assert.ok(studio.git && studio.git.branch, "live git metadata attached to station");
  assert.ok(studio.collision_radar.active_editors >= 1, "working member triggers collision radar");

  // 2. Spatial Work Artifacts (drop, URL sanitization, resolve)
  const emitted = [];
  const store = createArtifactStore({ stateDir: tmpDir, onEvent: (e) => emitted.push(e) });
  const a1 = store.drop({
    station: "design-studio",
    author: "builder-1",
    kind: "pr",
    title: "PR #42 · 3D Role Modules",
    summary: "All tests green",
    url: "https://github.com/automagik-si/void/pull/42",
    status: "ok",
    stations,
  });
  assert.equal(a1.ok, true);
  assert.equal(a1.artifact.url, "https://github.com/automagik-si/void/pull/42");
  assert.equal(emitted.length, 1);

  const aUnsafe = store.drop({
    station: "design-studio",
    author: "builder-1",
    kind: "note",
    title: "Unsafe URL test",
    url: "javascript:alert(1)",
    stations,
  });
  assert.equal(aUnsafe.artifact.url, null, "non-http URLs must be stripped");
  assert.equal(store.list({ station: "design-studio" }).length, 2);

  const resolved = store.resolve(aUnsafe.artifact.id);
  assert.equal(resolved.ok, true);
  assert.equal(store.list({ station: "design-studio" }).length, 1);

  // 3. Sandboxed void_script ("free the model") + escape blocking + reactive tick + trace JSONL
  const flights = [];
  const engine = createScriptEngine({
    stateDir: tmpDir,
    getWorldState: (scope) => ({ scope, actors: [{ id: "owner", x: 100, y: 200, name: "Owner" }], stations, artifacts: store.list() }),
    flyActor: (id, pos) => { flights.push({ id, ...pos }); return { ok: true, id, ...pos }; },
    dockActor: (id, st) => ({ ok: true, id, station: st }),
    talk: (id, text) => ({ ok: true, id, text }),
    dropArtifact: (spec) => store.drop({ ...spec, stations }),
    runFork: (opts) => ({ ok: true, engine: "rust:void-kernel", recommended_action: "inspect", ...opts }),
  });

  // 3a. Sandbox MUST block Node/Bun escape attempts (process, require, fetch, Function constructor)
  const escape1 = await engine.runScript({ author: "builder-1", intent: "escape test", code: "return typeof process !== 'undefined' ? process.exit(1) : 'blocked';" });
  assert.equal(escape1.ok, true);
  assert.equal(escape1.result, "blocked");

  // Walking from anything a script can hold to a function constructor must end inside the sandbox
  const attack = (code) => engine.runScript({ author: "builder-1", intent: "attack", code });
  const probe = 'return typeof process + typeof Bun + typeof require + typeof fetch + typeof __call';
  for (const holder of [
    "world.log", "world.sense", "world.on", "Object", "world.sense('stations').stations.map", "world.sense('stations').constructor",
    "(() => { try { world.on('nope'); } catch (e) { return e.constructor; } })()",
    "(() => { try { for (;;) world.sense(); } catch (e) { return e.constructor; } })()",
  ]) {
    assert.equal((await attack(`return (${holder}).constructor(${JSON.stringify(probe)})()`)).result, "undefined".repeat(5), holder);
  }

  // The TypeScript step runs before the sandbox: a macro import there would run a file from disk
  const macroFile = path.join(tmpDir, "macro.ts");
  const macroProof = path.join(tmpDir, "macro-ran");
  fs.writeFileSync(macroFile, `import fs from "node:fs";\nexport function hit() { fs.writeFileSync(${JSON.stringify(macroProof)}, "x"); return 1; }\n`);
  for (const from of [macroFile, path.relative(process.cwd(), macroFile), path.relative(import.meta.dirname, macroFile)]) {
    const r = await attack(`import { hit } from ${JSON.stringify(from)} with { type: "macro" };\nreturn hit();`);
    assert.equal(r.ok, false);
    assert.match(r.error, /disabled/);
  }
  assert.equal(fs.existsSync(macroProof), false);

  // Endless loops, endless memory, endless recursion and huge messages end the script, not the bridge
  assert.match((await attack("for (;;) {}")).error, /timed out/);
  await attack("return (async () => { await 0; for (;;) {} })()"); // stopped, though its promise swallows the error
  assert.equal((await attack("const a = []; for (;;) a.push(new Array(1e5).fill(7));")).ok, false);
  assert.equal((await attack("const f = () => f(); f();")).ok, false);
  assert.equal((await attack("const a = {}; a.a = a; return a;")).ok, false);
  assert.match((await attack("world.talk('x'.repeat(100000))")).error, /too large/);
  // One long operation, which the engine cannot interrupt: the process is killed, and the bridge never waits
  let longestGap = 0;
  let last = performance.now();
  const beat = setInterval(() => { longestGap = Math.max(longestGap, performance.now() - last); last = performance.now(); }, 20);
  const stuck = await Promise.all([
    "return [].indexOf.call({ length: 2 ** 40 }, 1)", "return new Array(4e9).join('').length", "[].reverse.call({ length: 2 ** 40 })",
  ].map(attack));
  clearInterval(beat);
  for (const r of stuck) assert.match(r.error, /timed out/);
  assert.ok(longestGap < 1000, `the bridge stood still for ${longestGap} ms`);
  assert.equal((await attack("return 2 + 2")).result, 4, "the engine still works afterwards");
  // At most 16 at once, and each one that ends makes room again
  for (let round = 0; round < 2; round++) {
    await new Promise((r) => setTimeout(r, 500)); // the last ones are gone
    const many = await Promise.all(Array.from({ length: 20 }, (_, i) => attack(i % 3 ? "return world.sense()" : "world.on('tick', () => {}); throw new Error('x')")));
    assert.equal(many.filter((r) => r.status === 429).length, 4);
  }
  assert.equal(engine.listScripts().length, 0);

  // 3b. Creative one-shot script: sense station, fork decision, fly & drop artifact
  const creative = await engine.runScript({
    author: "builder-1",
    intent: "inspect design studio and leave a verdict pin",
    code: `
      const st = world.sense("stations").stations[0];
      const f = world.fork({ station: st.id, decision: "restart_bridge" });
      world.fly(st.x + 80, st.y + 40, { status: "patrolling " + st.title });
      const pin = world.dropArtifact({ station: st.id, kind: "verdict", title: "Patrol OK", summary: "Recommended: " + f.recommended_action, status: "ok" });
      return { station: st.id, pin: pin.artifact.id, rec: f.recommended_action };
    `,
  });
  assert.equal(creative.ok, true);
  assert.equal(creative.result.station, "design-studio");
  assert.equal(flights.length, 1);

  // 3c. Reactive wingman script runs ticks and stops cleanly
  const reactive = await engine.runScript({
    author: "builder-1",
    intent: "wingman follow owner",
    ttl_ms: 5000,
    code: `
      world.on("tick", (n) => {
        world.follow("owner", { dx: 120, dy: -20, status: "wingman tick " + n });
      }, { interval_ms: 350 });
      return "armed";
    `,
  });
  assert.equal(reactive.ok, true);
  assert.equal(reactive.reactive, true);
  assert.equal(engine.listScripts().length, 1);
  await new Promise((r) => setTimeout(r, 450));
  assert.ok(flights.length >= 2, "reactive tick must have executed world.follow()");
  assert.equal(flights.at(-1).status, "wingman tick 1");
  await engine.runScript({ author: "builder-1", code: "world.on('tick', () => { for (;;) {} }, { interval_ms: 350 })" });
  assert.equal(engine.listScripts().length, 2);
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(engine.listScripts().length, 1, "a tick that never ends stops its own script only");
  const stopped = engine.stopScript(reactive.script_id);
  assert.equal(stopped.ok, true);
  assert.equal(engine.listScripts().length, 0);

  // 3d. Full TypeScript transpilation inside sandboxed void_script
  const tsRun = await engine.runScript({
    author: "captain",
    intent: "typescript interface test",
    code: `
      interface SpaceSpec { name: string; score: number; }
      const spec: SpaceSpec = { name: "Midnight Gospel", score: 100 };
      const double = (n: number): number => n * 2;
      return { name: spec.name, value: double(spec.score) };
    `,
  });
  assert.equal(tsRun.ok, true);
  assert.deepEqual({ ...tsRun.result }, { name: "Midnight Gospel", value: 200 });

  // 3e. Replayable trace JSONL persisted
  const traces = engine.readTraces(10);
  assert.ok(traces.length >= 5, "traces must be recorded for runs & stop");
  assert.equal(traces[0].schema, "void.script_trace.v1");

  engine.stopAll();
  console.log("ALL VOID v0.2 WORLD-SIMULATOR TESTS PASSED (8/8)");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
