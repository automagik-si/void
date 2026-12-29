/**
 * What a person may change of their Void by asking: the thing `settings`, private to the owner, that their copilot
 * writes. Here is all there is to choose, with its limits, what holds when nothing is said, and one plain sentence.
 * The world itself refuses what is outside the limits or not in this list.
 */
const DAY = 86_400_000;
const choice = (standard, minimum, maximum, description) => ({ type: "integer", minimum, maximum, default: standard, description });

const last = (days) => (days === 1 ? "a day" : `${days} days`);
/**
 * One that deletes for good. `deletes` marks it, and says for a number of days what the owner reads before their press; the page puts the
 * day in for {day}. Without the press such a number counts nowhere (agreed.mjs). Every setting that deletes is made with this.
 */
const deleting = (description, deletes) => ({ ...choice(null, 1, 36_500, `${description} Nothing said: for ever. A smaller number deletes what is older, for good, so it only asks: it counts after your human's own press.`), deletes });

export const CHOICES = {
  history_days: deleting("How many days Void remembers what happened.", (days) => ({
    ask: `Forget what is older than ${last(days)}?`,
    goes: "Everything Void remembers from before {day} goes for good: what changed, what agents did and cost, and who visited, here and in your world.",
    stays: `What stands on your canvas now stays. From then on, what is older than ${last(days)} goes every day.`,
  })),
  world_history_days: deleting("Only for who keeps a world: how many days that world remembers who was invited and removed, and which shares were made and ended, and by whom. It is for everybody in it.", (days) => ({
    ask: `Let your world forget what is older than ${last(days)}?`,
    goes: "Everything your world remembers from before {day} goes for good, for everybody in it: who was invited and removed, and which shares were made and ended, and by whom.",
    stays: `The people, spaces and shares that are there now stay. From then on, what is older than ${last(days)} goes every day.`,
  })),
  run_every_minutes: choice(5, 1, 60, "How often the cost of an agent at work is noted down, in minutes. More often makes finer charts."),
  quiet_after_minutes: choice(5, 1, 60, "After how many minutes without a word an agent counts as quiet."),
  question_after_minutes: choice(3, 1, 60, "After how many minutes that your copilot stands still at a question you hear of it, in Void and in your own WhatsApp chat."),
  copilot_renews: { type: "string", enum: ["by itself", "when asked"], default: "by itself", description: "Whether your copilot hands over to a fresh session by itself, when its time is over or it is full, or only when you ask it to. The leads always do it by themselves." },
  session_hours: choice(24, 1, 8760, "After how many hours at most each ship, your copilot's and every lead's, hands over to a fresh session."),
  session_tokens: choice(250_000, 100_000, 100_000_000, "How full a session may get, in tokens, before its ship hands over at its next stop, also when its time is not over. It counts once a session is an hour old, and not for one that began as full as that. Void knows it for a ship on its own computer that runs Claude Code, and for your copilot also with Codex."),
  projects: { type: "object", default: {}, description: "Projects that no card names, and folders that belong to a project under another name: { project: [folder names] }. Work in any other folder counts as Other." },
  worthit: { type: "object", default: {}, description: "worthit reads the other AI tools on this computer and what each plan is worth. Only the owner decides that: { on: true } fetches the public commit Void was tested with (plugins/history/worthit.json), once, by git, and runs it. With { on: true, folder } or { on: true, repository, commit } it is another one. Nothing said: only Claude Code is counted." },
};

/** Chosen once and still written down somewhere: it does nothing, and nothing is refused because of it. */
const NO_LONGER = { finished_card_minutes: { description: "No longer used." } };

/** What the thing `settings` says, from its data. Of one that deletes, things.setting() says what counts. */
export function settingOf(data, name) {
  const { type, minimum, maximum, enum: words, default: standard } = CHOICES[name], value = data?.[name];
  if (type === "object") return value && typeof value === "object" ? value : standard;
  if (words) return words.includes(value) ? value : standard;
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : standard;
}

/** What is older than the person wants to keep goes: at the start, when they choose, and once a day. */
export function createForget({ now = Date.now } = {}) {
  let applied = null, at;
  return async function keep({ things }) {
    const days = things.setting("history_days");
    if (days === null || (days === applied && now() - at < DAY)) { if (days === null) applied = null; return; }
    const before = now() - days * DAY;
    for (const t of things.list("visit")) if (t.data.until < before) { const d = await things.remove(t.id); if (!d.ok) throw new Error(`A visit from more than ${days} days ago could not be forgotten: ${d.message}`); } // who was here is a thing (record.mjs)
    const out = await things.forget(before);
    if (!out.ok) throw new Error(`What is older than ${days} days could not be forgotten: ${out.message}`);
    applied = days;
    at = now();
  };
}

/** Brought to the world like what a plugin brings, but nobody can turn it off. */
export const settings = {
  id: "settings",
  kinds: { settings: { label: "Settings", private: true, schema: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, ...Object.fromEntries(Object.entries(CHOICES).map(([name, { deletes, ...c }]) => [name, c])), ...NO_LONGER } } } },
  things: [{ id: "settings", kind: "settings", data: { title: "Settings" } }],
  keep: createForget(),
};
