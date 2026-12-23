/** For tests: what a busy computer does to a child process. Stops those of this process for `ms`, then lets them go on. */
import fs from "node:fs";

export function hold(ms) {
  for (const thread of fs.readdirSync("/proc/self/task")) {
    for (const pid of fs.readFileSync(`/proc/self/task/${thread}/children`, "utf8").split(" ").filter(Boolean)) {
      process.kill(Number(pid), "SIGSTOP");
      setTimeout(() => { try { process.kill(Number(pid), "SIGCONT"); } catch {} }, ms); // it may have been ended
    }
  }
}
