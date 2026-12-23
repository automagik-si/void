import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-telemetry-"));
const file = path.join(dir, "telemetry.jsonl");
const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }), port = free.port;
await free.stop(true);
const base = `http://127.0.0.1:${port}`;
const limit = 10 * 1024 * 1024;

function seed(bytes) {
  const row = '{"op":"old","data":"' + "é".repeat(49988) + '"}\n';
  const count = Math.floor(bytes / Buffer.byteLength(row)) - 1;
  fs.writeFileSync(file, '{"op":"oldest"}\n');
  for (let i = 0; i < count; i++) fs.appendFileSync(file, row);
  const remaining = bytes - fs.statSync(file).size;
  fs.appendFileSync(file, '{"op":"latest"}'.padEnd(remaining - 1) + "\n");
}

seed(73_000_000);
const before = fs.statSync(file).size;
const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "void-bridge.mjs")], {
  env: {
    ...process.env, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"),
    VOID_HOST: "127.0.0.1", VOID_PORT: String(port),
    VOID_KERNEL_URL: "http://127.0.0.1:1", // no world
    VOID_EMPTY: "1", VOID_MCP_REQUIRE_AUTH: "0", ARCA_VOID_DISABLE_WATCH: "1",
  },
  stdout: "ignore", stderr: "inherit",
});

try {
  const deadline = Date.now() + 10000;
  while (!(await fetch(base + "/health").catch(() => null))?.ok) {
    assert.ok(Date.now() < deadline && proc.exitCode === null, "bridge failed to start");
    await Bun.sleep(50);
  }
  const after = fs.statSync(file).size;
  console.log(`Startup telemetry: ${before} → ${after} bytes`);
  const stream = await fetch(base + "/mcp");
  assert.equal(stream.status, 200);
  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.sse_clients, 1);
  assert.equal("sock" in health, false);
  await Bun.sleep(950);
  await stream.body.cancel();
  const idleSize = fs.statSync(file).size;
  assert.deepEqual({
    noIdleWrites: idleSize === after,
    boundedAtStartup: after <= limit,
  }, { noIdleWrites: true, boundedAtStartup: true });

  const records = () => fs.readFileSync(file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const startup = records();
  assert.equal(startup[0].op, "old");
  assert.equal(startup.at(-1).op, "latest");
  seed(limit);
  const world = await fetch(base + "/api/matrix/world");
  assert.equal(world.status, 200);
  assert.ok(fs.statSync(file).size <= limit);
  const kept = records();
  assert.equal(kept[0].op, "old");
  assert.equal(kept.at(-2).op, "latest");
  assert.equal(kept.at(-1).op, "api_read:/api/matrix/world");
} finally {
  proc.kill();
  await proc.exited;
  fs.rmSync(dir, { recursive: true, force: true });
}
