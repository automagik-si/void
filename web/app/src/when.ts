/** Days and times as one says them: "today", "Tuesday", "3 December". */
const DAY = 86_400_000;
const start = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
export function dayOf(ms: number, now = Date.now()) {
  const back = Math.round((start(now) - start(ms)) / DAY);
  return back === 0 ? "today" : back === 1 ? "yesterday" : back > 0 && back < 7 ? new Date(ms).toLocaleDateString("en", { weekday: "long" }) : new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}
/** "at 14:20", "yesterday at 14:20", "on Tuesday at 14:20". */
export function timeOf(ms: number, now = Date.now()) {
  const day = dayOf(ms, now), time = new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return day === "today" ? `at ${time}` : `${day === "yesterday" ? "" : "on "}${day} at ${time}`;
}
