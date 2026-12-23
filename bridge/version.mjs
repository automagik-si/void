// Void's version. The first two numbers are package.json's; the last counts the changes that landed, so it goes up
// by one with each and nobody writes it. A merged update from a base is one change.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The subject of a change as a person reads it: without "feat: " and the like, and without how a branch arrived. */
export function plainWords(subject) {
  const words = subject.replace(/^Merge \S.*? into \S+?: +/, "").replace(/^[a-z]+(\([^)]*\))?!?: +/, "").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const FEW = 5; // how many changes back a page can show

/** What the files in `root` are now, not what they were when this process started. */
export async function currentVersion(root) {
  const written = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  try {
    const git = async (...args) => (await run("git", ["-C", root, ...args])).stdout.trim();
    const [count, log] = await Promise.all([
      git("rev-list", "--count", "--first-parent", "HEAD"),
      git("log", `-${FEW}`, "--first-parent", "--format=%h%x00%cI%x00%s"),
    ]);
    const all = log.split("\n").map((line) => line.split("\0")), [commit, landed_at, change] = all[0];
    const named = (n) => `${written.split(".").slice(0, 2).join(".")}.${n}`;
    const changes = all.map(([, at, subject], i) => ({ version: named(count - i), words: plainWords(subject), landed_at: at })); // the newest first
    return { version: named(count), commit, landed_at, change, changes };
  } catch {
    return { version: written }; // A copy without its history.
  }
}
