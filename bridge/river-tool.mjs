/** The river for agents: op `river` of void_view, and what whoever writes a spring hears of it. */
import { PRIVATE } from "../web/app/src/lease.ts";

const OWNER = { role: "owner" }, MOST = 300, SHORT = 400;
const fail = (status, error, message) => ({ ok: false, status, error, message });
const time = (at) => (at ? new Date(at).toISOString() : undefined);
const cut = (v) => { const text = JSON.stringify(v) ?? "null"; return text.length > SHORT ? `${text.slice(0, SHORT)}…` : v; };

export function createRiverTool({ river, springs, bed = null }) {
  const first = (name) => name.split("/")[0];
  function say(name, s, mine = true) {
    if (s.known) return { value: s.value, read_at: time(s.at) };
    const { why: trouble } = (mine && springs.trouble(first(name))) || {}; // what is wrong inside is for who wrote it
    return { unknown: s.why, ...(s.at && { known_until: time(s.at) }), ...(trouble && { trouble }) };
  }
  return {
    /** `mine`: the owner's own copilot asks. Anybody else gets what is for everybody, and wakes nothing else. */
    async tool({ names, name, wait } = {}, mine) {
      const who = mine ? OWNER : null, may = (n) => river.mayRead(n, who);
      const asked = names ?? (name === undefined ? undefined : [name]);
      if (asked === undefined) return {
        ok: true,
        springs: springs.list().filter((s) => mine || s.for === "everybody"),
        now: Object.fromEntries(river.list().filter((s) => may(s.name) && s.known).slice(0, MOST).map((s) => [s.name, { value: cut(river.seenBy(s.name, who).value), read_at: time(s.at) }])),
        ...(bed && mine && { nats: { ...bed.how(), names: bed.names().slice(0, MOST) } }),
        note: "Any name works on a card, in a sentence as {name} or {name | part}, in facts and waits_for, and in a face with useLive(name). What is missing you write: thing_put with kind spring.",
      };
      if (!Array.isArray(asked) || !asked.length || asked.length > 50 || !asked.every(river.isName)) return fail(400, "bad_names", "names is a list of 1 to 50 names, as river({}) shows them.");
      await river.read(asked.filter(may), Math.min(30_000, Math.max(0, Number(wait) || 10_000)));
      return { ok: true, now: Object.fromEntries(asked.map((n) => [n, may(n) ? say(n, river.seenBy(n, who), mine) : { unknown: PRIVATE }])) };
    },
    /** A spring was written: it is tried at once with its first example, so that who wrote it hears whether it works. */
    async tried({ id, data }) {
      springs.sync();
      if (data.off) return { note: "It is off." };
      const name = data.examples?.find((n) => river.isName(n) && first(n) === id) ?? id, s = (await river.read([name], 12_000))[name];
      return s.known ? { works: true, name, ...say(name, s) } : { ...fail(422, "spring_gives_nothing", `It is saved, but “${name}” is not known: ${s.why}.`), works: false, name, ...say(name, s) };
    },
  };
}
