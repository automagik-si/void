/**
 * What deletes for good counts only after the owner's own press. The settings that do are marked in settings.mjs (`deletes`); this is
 * the one rule for all of them. The copilot, or whatever else writes such a setting, only asks: a number that is smaller than what
 * holds, or the first one, stands as a question on the owner's page (web/app/src/forgetting.tsx) until they press it there. Until then
 * things.setting() goes on saying what holds. Larger, or for ever, holds at once. The question is no record of its own: it is the difference
 * between what the setting says and what was agreed, so no start and no timer can answer it.
 */
import fs from "node:fs";
import { CHOICES } from "./settings.mjs";
import { isOwner } from "./roles.mjs";

const DAY = 86_400_000, deletes = (name) => (Object.hasOwn(CHOICES, String(name)) ? CHOICES[name].deletes : undefined), NAMES = Object.keys(CHOICES).filter(deletes);
const fail = (status, error, message) => ({ ok: false, status, error, message });

/**
 * `wish(name)`: what the setting says now. `change(data)`: writes it. `applies(name)`: whether it does anything in this Void.
 * `file`: where the bridge alone keeps what was agreed.
 */
export function createAgreed({ file, wish, change, applies = () => true, tell = () => {}, changed = () => {}, now = Date.now }) {
  let agreed = {}; // name -> days; what is not here is for ever
  try {
    const kept = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const name of NAMES) if (Number.isInteger(kept?.[name]) && kept[name] > 0) agreed[name] = kept[name];
  } catch (err) { if (err.code !== "ENOENT") console.error(`[void-bridge] ${file} cannot be read, so the owner is asked again before anything is deleted: ${err.message}`); }
  function agree(name, days) {
    const next = { ...agreed, [name]: days ?? undefined };
    fs.writeFileSync(`${file}.next`, JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(`${file}.next`, file);
    agreed = next;
  }
  const holds = (name) => agreed[name] ?? null, less = (a, b) => a !== null && (b === null || a < b);
  const waits = (name) => less(wish(name), holds(name));
  return {
    /** What counts of a setting that says `days`. */
    of(name, days) {
      if (less(days, holds(name))) return holds(name);
      if (days !== holds(name)) agree(name, days);
      return days;
    },
    /** For who wrote it: what is only asked so far. */
    waiting() {
      const words = NAMES.filter(waits).map((name) => (applies(name) ? `${name}: ${wish(name)} is only a question so far. It stands above the line your human types in, and nothing is deleted before their own press there.` : `${name}: ${wish(name)} does nothing here: this space keeps no world.`));
      return words.length ? words.join(" ") : null;
    },
    stand: () => ({ ok: true, asks: NAMES.filter((name) => waits(name) && applies(name)).map((name) => ({ name, days: wish(name), ...deletes(name)(wish(name)) })) }),
    /** The owner's press. `before` (ms): the day their page named. What is asked and what goes has to be what they read. */
    async press({ name, days, before, yes } = {}) {
      if (typeof yes !== "boolean") return fail(400, "bad_press", "That is neither Yes nor No.");
      if (!deletes(name) || !waits(name) || !applies(name)) return fail(409, "gone", "This was decided already.");
      if (days !== wish(name)) return fail(409, "changed", "It changed a moment ago. Read it again.");
      if (yes) {
        if (!Number.isFinite(before) || before < now() - days * DAY) return fail(409, "changed", "It is another day now. Read it again.");
        agree(name, days);
      } else {
        const d = await change({ [name]: holds(name) });
        if (!d.ok) return fail(d.status ?? 503, d.error ?? "not_now", d.message);
      }
      changed(yes);
      tell(yes ? `Your human said Yes to ${name}: ${days}.` : `Your human said No to ${name}: ${days}. It is as it was before.`);
      return { ok: true };
    },
    /** /api/agree, for the owner's own page alone. */
    async handleHttp(req, url, { human, corsHeaders }) {
      if (url.pathname !== "/api/agree") return null;
      const json = ({ status = 200, ...body }) => Response.json(body, { status, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      if (!isOwner(human)) return json({ ok: false, status: 403, error: "owner_only" });
      if (req.method === "GET") return json(this.stand());
      if (req.method !== "POST") return json({ ok: false, status: 405, error: "method" });
      return json(await this.press((await req.json().catch(() => null)) ?? {}));
    },
  };
}
