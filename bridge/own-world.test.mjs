/** A bridge with a folder of its own, but no world named, must not start: it would write to the real one. */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-own-world-"));
const { VOID_KERNEL_URL: _, ...env } = process.env;
try {
  for (const name of ["VOID_STATE_DIR", "ARCA_VOID_STATE_DIR"]) {
    const { VOID_STATE_DIR: _1, ARCA_VOID_STATE_DIR: _2, ...rest } = env;
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
      env: { ...rest, HOME: dir, [name]: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: "0", VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1" },
      stdout: "ignore", stderr: "pipe",
    });
    const late = setTimeout(() => proc.kill(), 8000);
    const said = await new Response(proc.stderr).text();
    clearTimeout(late);
    assert.equal(await proc.exited, 1, `${name}: it started`);
    assert.match(said, /VOID_KERNEL_URL/);
  }
  console.log("ALL OWN WORLD TESTS PASSED");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
