/**
 * A time limit on a child process, counted in the processor time it has had: on a busy computer most of what the clock
 * counts is waiting for a processor. The clock still ends one that only waits. Where /proc cannot be read, the clock alone.
 */
import fs from "node:fs";

/** Milliseconds of processor time, all threads, or null. */
function spent(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return (Number(fields[11]) + Number(fields[12])) * 10; // utime and stime, in hundredths of a second
  } catch {
    return null;
  }
}

/** Calls `end` once the process has had `ms` more of processor time, or `ceiling` has passed on the clock. Returns how to stop looking. */
export function limit(pid, ms, end, ceiling = 60_000) {
  const from = spent(pid), last = Date.now() + ceiling;
  let timer = setTimeout(look, ms);
  function look() {
    const now = spent(pid), left = from === null || now === null ? 0 : ms - (now - from);
    if (left <= 0 || Date.now() >= last) return end();
    timer = setTimeout(look, Math.min(left, last - Date.now()));
  }
  return () => clearTimeout(timer);
}
