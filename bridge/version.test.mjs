import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { currentVersion } from "./version.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-version-"));
try {
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
  const land = (message) => git("commit", "-q", "--allow-empty", "-m", message);
  fs.writeFileSync(path.join(dir, "package.json"), '{"version":"3.7.0"}');
  assert.deepEqual(await currentVersion(dir), { version: "3.7.0" });

  git("init", "-q", "-b", "dev");
  git("add", "-A");
  land("one");
  land("two");
  let now = await currentVersion(dir);
  assert.equal(now.version, "3.7.2");
  assert.equal(now.change, "two");
  assert.match(now.commit, /^[0-9a-f]{7,}$/);

  // Three commits of a base arrive as one change.
  git("switch", "-q", "-c", "base", "HEAD^");
  for (const message of ["a", "b", "c"]) land(message);
  git("switch", "-q", "dev");
  git("merge", "-q", "--no-ff", "-m", "Update from the base", "base");
  now = await currentVersion(dir);
  assert.equal(now.version, "3.7.3");
  assert.equal(now.change, "Update from the base");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("ALL VERSION TESTS PASSED");
