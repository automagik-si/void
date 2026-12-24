/**
 * What a person may change of their Void by asking: the thing `settings`, private to the owner, that their copilot
 * writes. Here is all there is to choose, with its limits, what holds when nothing is said, and one plain sentence.
 * The world itself refuses what is outside the limits or not in this list.
 */
const DAY = 86_400_000;
const choice = (standard, minimum, maximum, description) => ({ type: "integer", minimum, maximum, default: standard, description });

const CHOICES = {
  history_days: choice(null, 1, 36_500, "How many days Void remembers what happened. Nothing said: for ever. A smaller number deletes what is older, for good."),
  world_history_days: choice(null, 1, 36_500, "Only for who keeps a world: how many days that world remembers who was invited and removed, and which shares were ended and by whom. Nothing said: for ever. A smaller number deletes what is older, for good and for everybody in it."),
  run_every_minutes: choice(5, 1, 60, "How often the cost of an agent at work is noted down, in minutes. More often makes finer charts."),
  quiet_after_minutes: choice(5, 1, 60, "After how many minutes without a word an agent counts as quiet."),
  projects: { type: "object", default: {}, description: "Projects that no card names, and folders that belong to a project under another name: { project: [folder names] }. Work in any other folder counts as Other." },
  worthit: { type: "object", default: {}, description: "worthit reads the other AI tools on this computer and what each plan is worth. Only the owner decides that: { on: true } fetches the public commit Void was tested with (plugins/history/worthit.json), once, by git, and runs it. With { on: true, folder } or { on: true, repository, commit } it is another one. Nothing said: only Claude Code is counted." },
};

/** Chosen once and still written down somewhere: it does nothing, and nothing is refused because of it. */
const NO_LONGER = { finished_card_minutes: { description: "No longer used." } };

/** What holds now, from the data of the thing `settings`. */
export function settingOf(data, name) {
  const { type, minimum, maximum, default: standard } = CHOICES[name], value = data?.[name];
  if (type === "object") return value && typeof value === "object" ? value : standard;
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
  kinds: { settings: { label: "Settings", private: true, schema: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, ...CHOICES, ...NO_LONGER } } } },
  things: [{ id: "settings", kind: "settings", data: { title: "Settings" } }],
  keep: createForget(),
};
