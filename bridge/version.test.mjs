import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { currentVersion, plainWords } from "./version.mjs";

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
  assert.deepEqual(now.changes.map((c) => [c.version, c.words]), [["3.7.3", "Update from the base"], ["3.7.2", "Two"], ["3.7.1", "One"]]);

  // A page shows the last few, in plain words.
  for (const message of ["feat: ships fly home", "fix(chat)!: words stay", "x", "y", "Merge feat/first-space into dev: practice worlds"]) land(message);
  now = await currentVersion(dir);
  assert.deepEqual(now.changes.map((c) => [c.version, c.words]), [["3.7.8", "Practice worlds"], ["3.7.7", "Y"], ["3.7.6", "X"], ["3.7.5", "Words stay"], ["3.7.4", "Ships fly home"]]);
  assert.equal(now.changes[0].landed_at, now.landed_at);
  assert.equal(plainWords("Open the door: it is late"), "Open the door: it is late", "only a kind of change is taken off");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("ALL VERSION TESTS PASSED");
