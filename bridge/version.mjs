// Void's version. The first two numbers are package.json's; the last counts the changes that landed, so it goes up
// by one with each and nobody writes it. A merged update from a base is one change.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** What the files in `root` are now, not what they were when this process started. */
export async function currentVersion(root) {
  const written = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  try {
    const git = async (...args) => (await run("git", ["-C", root, ...args])).stdout.trim();
    const [count, last] = await Promise.all([
      git("rev-list", "--count", "--first-parent", "HEAD"),
      git("log", "-1", "--format=%h%x00%cI%x00%s"),
    ]);
    const [commit, landed_at, change] = last.split("\0");
    return { version: `${written.split(".").slice(0, 2).join(".")}.${count}`, commit, landed_at, change };
  } catch {
    return { version: written }; // A copy without its history.
  }
}
