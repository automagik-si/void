/**
 * What to change today, and whether it paid off: worthit's flow (its RFC 0012) on what Void knows. A number is the last 24 hours
 * beside the seven days before them. From a fixed list come at most three changes a day, each judged after 72 hours by the number
 * it was made for. What is not proven is not compared: a number then has `why` in place of its values.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
export const TRIAL = 72 * HOUR;
const FEW = 5; // fewer changes landed, or records at work, say nothing
const MOST = 3; // a day
export const LARGE_SHARE = "large", LANDED_COST = "landed";

/** What a number needs to have moved by before it counts: a share in points, a cost by its size. */
const STEPS = { [LARGE_SHARE]: { step: 0.03, unit: "share" }, [LANDED_COST]: { step: 0.1, relative: true, unit: "money" } };
const moved = (id, from, to) => (STEPS[id].relative ? (from > 0 ? (to - from) / from : 0) : to - from) / STEPS[id].step;

/** The fixed list. `wish` is what the copilot is asked to do, `line` what it adds to what every agent reads. */
export const LEVERS = {
  fresh: {
    number: LARGE_SHARE,
    title: "Restart long conversations sooner",
    what: "An agent whose conversation has grown very long finishes its step, writes down where it stands and goes on in a new one.",
    line: "Past 200,000 prompt tokens, finish the step, write a state file and start a new session from it.",
    fires: (n) => n[LARGE_SHARE].now > n[LARGE_SHARE].before,
  },
  wait: {
    number: LANDED_COST,
    title: "Wait without asking",
    what: "An agent that waits for something is told when it is ready, and no longer asks again and again.",
    line: "Do not poll with sleep loops; wait for a background task's notification or a monitor.",
    fires: (n) => n.tiny >= 0.2 && n[LANDED_COST].now > n[LANDED_COST].before,
  },
};

/** Costs and replies between two moments, by whole hours: the hour that `from` stands in counts, that of `until` does not. */
function sum(records, from, until) {
  const out = { cost: 0, large: 0, replies: 0, tiny: 0, unknown: false, records: 0 };
  for (const { hours } of records) {
    let some = false;
    for (const [hour, [cost, large, replies, tiny, unknown]] of Object.entries(hours)) {
      if (hour * HOUR < from || hour * HOUR >= until) continue;
      out.cost += cost; out.large += large; out.replies += replies; out.tiny += tiny; out.unknown ||= Boolean(unknown); some = true;
    }
    if (some) out.records++;
  }
  return out;
}

/** One number between two moments: { value, of }, or { why } and, when it is too early, since when it is known. `known`: { from, records, landed: { project: [ms] } }. */
export function measure(id, known, from, until) {
  if (from < known.from) return { why: "early", since: known.from };
  if (id === LARGE_SHARE) {
    const s = sum(known.records, from, until);
    return s.unknown ? { why: "price" } : s.records < FEW || !s.cost ? { why: "few", of: s.records } : { value: s.large / s.cost, of: s.records };
  }
  // Only where changes land with a receipt, and since the first of them: before it nobody knows how many there were.
  const its = Object.entries(known.landed).filter(([, all]) => all.length && Math.min(...all) <= from);
  if (!its.length) { const first = Math.min(...Object.values(known.landed).flat()); return Number.isFinite(first) ? { why: "early", since: first } : { why: "none" }; }
  const n = its.reduce((k, [, all]) => k + all.filter((t) => t >= from && t < until).length, 0), s = sum(known.records.filter((r) => its.some(([name]) => name === r.project)), from, until);
  return s.unknown ? { why: "price" } : n < FEW ? { why: "few", of: n } : { value: s.cost / n, of: n };
}

/** The numbers of today. The hour that goes on is not over, so a day ends with the last whole one. */
export function numbersOf(known, now) {
  const until = Math.floor(now / HOUR) * HOUR, out = { until };
  for (const id of [LARGE_SHARE, LANDED_COST]) {
    const today = measure(id, known, until - DAY, until), before = measure(id, known, until - DAY - WEEK, until - DAY), { why, since } = before.why === "early" ? before : today.why ? today : before;
    out[id] = { now: today.value, of: today.of, before: before.value, ...(why && { why }), ...(since && { ready_at: since + DAY + WEEK }) };
  }
  const s = sum(known.records, until - DAY, until);
  out.tiny = s.replies ? s.tiny / s.replies : 0;
  return out;
}

const day = (t) => new Date(t).toDateString();
const OPEN = new Set(["offered", "asked", "on"]);
/** Kept less than every second time, of at least four in a month: it is not offered again. */
const retired = (changes, lever, now) => {
  const its = changes.filter((c) => c.lever === lever && now - (c.ended_at ?? 0) < 30 * DAY && ["kept", "back", "undone"].includes(c.state));
  return its.length >= 4 && its.filter((c) => c.state === "kept").length < its.length / 2;
};

/** The changes to offer now, the one with the most to win first. `changes`: all there were. */
export function propose(numbers, changes, now) {
  const today = changes.filter((c) => day(c.offered_at) === day(now)).length, open = changes.filter((c) => OPEN.has(c.state));
  return Object.entries(LEVERS)
    .filter(([lever, l]) => {
      const n = numbers[l.number], last = changes.filter((c) => c.lever === lever).sort((a, b) => b.offered_at - a.offered_at)[0];
      return !n.why && l.fires(numbers) && !retired(changes, lever, now) && !open.some((c) => c.number === l.number)
        && !(last && (day(last.offered_at) === day(now) || ["kept", "back"].includes(last.state))); // it stands already, or waits to be taken back
    })
    .map(([lever, l]) => ({ lever, number: l.number, unit: STEPS[l.number].unit, title: l.title, what: l.what, before: numbers[l.number].before, now: numbers[l.number].now, gain: moved(l.number, numbers[l.number].before, numbers[l.number].now) }))
    .sort((a, b) => b.gain - a.gain)
    .slice(0, Math.max(0, MOST - Math.max(today, open.length)))
    .map(({ gain, ...c }) => ({ ...c, state: "offered", offered_at: now }));
}

/** What becomes of a change by itself, or null: nobody took it or carried it out in a day, it began, or its 72 hours are over. */
export function judge(change, known, now) {
  const { state, number, before } = change;
  if ((state === "offered" && now - change.offered_at >= DAY) || (state === "asked" && now - change.asked_at >= DAY)) return { state: "dropped", ended_at: now };
  if (state === "on" && !change.on_at) return { on_at: now, ends_at: now + TRIAL };
  if (state !== "on" || now < change.ends_at) return null;
  const after = measure(number, known, Math.ceil(change.on_at / HOUR) * HOUR, Math.floor(change.ends_at / HOUR) * HOUR);
  if (after.why) return { state: "unsure", why: after.why, ended_at: now };
  return { state: moved(number, before, after.value) <= -1 + 1e-9 ? "kept" : "back", after: after.value, ended_at: now };
}

/** A press of the owner: what changes, and what the copilot is asked, if anything. Null when that is not possible now. */
export function press(change, name, now) {
  const { title, line } = LEVERS[change.lever] ?? {};
  if (!line) return null;
  if (name === "take" && change.state === "offered") return {
    data: { state: "asked", asked_at: now },
    say: `Yes, change this: ${title}. Add this line to what every agent on this computer reads, your own user instructions: “${line}” When it stands there, set the state of this thing to "on"; Void judges it after three days. If something there already says the same, add nothing, set the state to "dropped" and tell me.`,
  };
  if (name === "leave" && change.state === "offered") return { data: { state: "dropped", ended_at: now } };
  if (name === "undo" && change.state === "back") return {
    data: { state: "undoing", asked_at: now },
    say: `Take this back: ${title}. Take this line out of your user instructions again: “${line}” Then set the state of this thing to "undone".`,
  };
  return null;
}
