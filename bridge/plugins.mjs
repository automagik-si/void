/**
 * Void Modular Plugin Host (Corpo Leve)
 *
 * - Zero framework bloat: each plugin is one folder `plugins/<id>/plugin.mjs`.
 * - Single persisted state file: `<stateDir>/plugins.json`.
 * - Instant hot-toggle per plugin AND per capability (zero service restart!).
 * - A plugin may bring things: `kinds` ({ name: { label, schema, actions, private, ownersWords, cards, face: "file.tsx" } }), `things`
 *   ([{ id, kind, data }], made once), `live({ things, agents, terminals, previews, ask })`, which answers { thingId: now }: what several say of one
 *   thing is laid together; `ask`: the copilot is about to read it,
 *   `cards({ things, agents, now, since, shown })`, which answers what should stand (plugins/work-board/cards.mjs),
 *   `act({ name, args, thing, things, now, owner })`, which hears the actions its kinds declare, also from its own faces, and answers what
 *   changes in that thing's data, or null; `say` in it are words for the copilot, as an answer on the card is,
 *   `acts` ({ kind: { action: (thing, now, args) => { data to lay over it, say?: words for who works on it }, { wrong } or null } }),
 *   which only the owner does, with a button of the page, and
 *   `keep({ things, crew, agents })`, which writes to the world itself (plugins/history).
 *   It is asked every `beat` ms and by nothing else, so that what it writes never calls it again.
 * - `connect(ctx)` is called once and may keep something open outside Void; it asks `ctx.on()` before each step. `ctx.tell(text)`
 *   are words for the copilot, with the plugin's name before them.
 *   `ops` ({ name: (params) => answer }) are operations of void_view, for the owner's own copilot alone (plugins/omni).
 */

import { isOwner, manages } from "./roles.mjs";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { settings } from "./settings.mjs";

export async function createPluginHost({
  pluginsDir,
  stateDir,
  onEvent = () => {},
}) {
  const stateFile = path.join(stateDir, "plugins.json");
  const registry = new Map(); // id -> plugin module
  const folders = new Map(); // id -> its folder
  let host = null; // what bring() was given

  function readConfig() {
    try {
      if (!fs.existsSync(stateFile)) return {};
      const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeConfig(cfg) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(cfg, null, 2));
    } catch {}
  }

  // Auto-discover every `plugins/<id>/plugin.mjs`
  if (pluginsDir && fs.existsSync(pluginsDir)) {
    for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const modPath = path.join(pluginsDir, entry.name, "plugin.mjs");
      if (!fs.existsSync(modPath)) continue;
      try {
        const loaded = await import(pathToFileURL(modPath).href);
        const plugin = loaded.default || loaded.plugin;
        if (plugin?.id) { registry.set(plugin.id, plugin); folders.set(plugin.id, path.join(pluginsDir, entry.name)); }
      } catch (err) {
        console.error(`[void-plugins] failed to load ${entry.name}:`, err?.message || err);
      }
    }
  }

  function resolvePluginState(plugin, cfg) {
    const saved = cfg[plugin.id] || {};
    const enabled = typeof saved.enabled === "boolean" ? saved.enabled : plugin.defaultEnabled !== false;
    const defaultCaps = plugin.capabilities || {};
    const capabilities = {};
    for (const [capKey, capDefault] of Object.entries(defaultCaps)) {
      if (typeof saved.capabilities?.[capKey] === "boolean") {
        capabilities[capKey] = saved.capabilities[capKey];
      } else if (typeof saved[capKey] === "boolean") {
        capabilities[capKey] = saved[capKey];
      } else {
        capabilities[capKey] = Boolean(capDefault);
      }
    }
    return { enabled, capabilities };
  }

  function isEnabled(pluginId, capability = null) {
    const plugin = registry.get(pluginId);
    if (!plugin) return false;
    const st = resolvePluginState(plugin, readConfig());
    if (!st.enabled) return false;
    if (capability) return Boolean(st.capabilities[capability]);
    return true;
  }

  function list() {
    const cfg = readConfig();
    const out = [];
    for (const plugin of registry.values()) {
      const st = resolvePluginState(plugin, cfg);
      const status = typeof plugin.status === "function" ? plugin.status() : { configured: true };
      out.push({
        id: plugin.id,
        name: plugin.name || plugin.id,
        description: plugin.description || "",
        enabled: st.enabled,
        capabilities: st.capabilities,
        capabilityLabels: plugin.capabilityLabels || {},
        status,
      });
    }
    return out;
  }

  function toggle({ id, enabled, capability = null, value } = {}) {
    const plugin = registry.get(String(id || ""));
    if (!plugin) return { ok: false, status: 404, error: `unknown_plugin: ${id}` };
    const cfg = readConfig();
    const cur = resolvePluginState(plugin, cfg);
    const next = { enabled: cur.enabled, capabilities: { ...cur.capabilities } };
    if (capability) {
      if (!(capability in next.capabilities)) {
        return { ok: false, status: 400, error: `unknown_capability: ${capability}` };
      }
      next.capabilities[capability] = typeof value === "boolean" ? value : !next.capabilities[capability];
      if (next.capabilities[capability]) next.enabled = true;
    } else {
      next.enabled = typeof enabled === "boolean" ? enabled : !next.enabled;
    }
    cfg[plugin.id] = next;
    writeConfig(cfg);
    const plugins = list();
    onEvent({ type: "plugins_updated", plugins });
    void host?.setup().then(() => host.refresh());
    return { ok: true, plugin: plugins.find((p) => p.id === plugin.id), plugins };
  }

  async function handleHttp(req, url, ctx) {
    for (const plugin of registry.values()) {
      if (typeof plugin.handleHttp !== "function") continue;
      const handled = await plugin.handleHttp(req, url, {
        ...ctx,
        isEnabled: (cap = null) => isEnabled(plugin.id, cap),
      });
      if (handled) return handled;
    }
    return null;
  }

  function get(id) {
    return registry.get(id) || null;
  }

  /**
   * Gives the world what enabled plugins bring, and keeps it so: a face file that changes is defined again, and `live` is
   * told when things or agents change. Terminals are read at most every `every` ms, while somebody looks or asks. What `known()`
   * gives of them costs nothing, so it goes before; null: nothing is known without asking. `own`: what Void itself brings like a plugin, and nobody turns off.
   */
  async function bring({ things, crew = null, previews = null, own = [], terminals = async () => null, known = () => null, watched = () => false, every = 10_000, retry = 5000, settle = 150, beat = 10_000, now = Date.now }) {
    const bringing = [settings, ...own, ...[...registry.values()].filter((p) => p.kinds || p.things || p.live || p.cards || p.keep)];
    const isOn = (p) => p === settings || own.includes(p) || isEnabled(p.id);
    const since = now(); // what was over before now gets no card
    // Private from the first moment, on or off, whether or not the world answers yet.
    for (const p of bringing) for (const [kind, spec] of Object.entries(p.kinds ?? {})) { if (spec.private) things.keepPrivate(kind); if (spec.ownersWords) things.keepForOwner(kind, spec.ownersWords); if (spec.cards) things.keepCard(kind); }
    for (const p of bringing) if (p.act) for (const kind of Object.keys(p.kinds ?? {})) things.onAct(kind, async (name, args, thing, human) => {
      const out = isEnabled(p.id) ? await p.act({ name, args, thing, things, now: now(), owner: isOwner(human) }) : null;
      if (!out) return { ok: false, status: 400, error: "refused", message: "That did not work." };
      const { say, ...data } = out;
      if (say) { const told = await things.tell(thing, say, human); if (!told?.ok) return told; } // nobody heard it: nothing changes
      return things.change(thing.id, data);
    });
    for (const p of bringing) for (const [kind, acts] of Object.entries(p.acts ?? {})) for (const [name, run] of Object.entries(acts)) {
      things.onAct(kind, async (_name, args, thing, human) => {
        if (!manages(human)) return { ok: false, status: 403, error: "owner_only", message: "Only who manages this Void can do that." };
        const by = isOwner(human) ? null : { id: human.id, name: human.name }; // an admin's press is never the owner's
        for (let left = 5; ; left--) {
          const t = things.get(thing.id), out = t && isEnabled(p.id) ? run(t, now(), args, by) : null;
          if (!out || out.wrong) return { ok: false, status: out ? 400 : 409, error: out ? "bad_words" : "not_now", message: out?.wrong ?? "That is not possible now." };
          const done = await things.patch(t.id, t.kind, out.data, t.version, by?.id);
          if (done.error === "changed" && left) continue; // something else was written in between: the press still counts
          if (done.ok && out.say) await things.tell(t, out.say, human);
          return done;
        }
      }, name);
    }
    let given = new Set(); // ids that have something live
    const watching = new Set(), keeping = new Set();
    let rows = null, readAt = -Infinity, done = true;

    async function define(plugin, kind, { face: file, ...spec }) {
      let face = file === null ? "" : undefined; // null: the page draws it, also where an older version gave it a face
      if (file) try { face = fs.readFileSync(path.join(folders.get(plugin.id), file), "utf8"); } catch {}
      const want = { label: spec.label ?? kind, schema: spec.schema ?? {}, actions: spec.actions ?? [], private: Boolean(spec.private) };
      const has = things.kind(kind);
      if (has && has.registered_by === "owner" && (face === undefined || (has.face ?? "") === face)
        && isDeepStrictEqual(want, { label: has.label, schema: has.schema, actions: has.actions ?? [], private: Boolean(has.private) })) return true;
      let out = await things.define({ kind, ...want, face });
      if (!out.ok && out.error === "face_does_not_work") {
        console.error(`[void-plugins] ${plugin.id}: the face of ${kind} is refused and the last good one stays. ${out.message}`);
        out = has ? { ok: true } : await things.define({ kind, ...want });
      }
      if (!out.ok) console.error(`[void-plugins] ${plugin.id}: ${kind} was not defined: ${out.message}`);
      return out.ok;
    }

    async function apply() {
      done = true;
      for (const plugin of bringing) {
        if (!isOn(plugin)) continue;
        if (!(await things.load()).ok || !(await things.sync()).ok) { done = false; return; }
        for (const [kind, spec] of Object.entries(plugin.kinds ?? {})) done = (await define(plugin, kind, spec)) && done;
        for (const thing of plugin.things ?? []) if (!things.get(thing.id)) done = (await things.put(thing)).ok && done; // never over what is there
        watchFaces(plugin);
      }
    }
    let applying = Promise.resolve();
    const setup = () => (applying = applying.then(apply).catch((err) => { done = false; console.error(`[void-plugins] ${err.message}`); }));

    function watchFaces(plugin) {
      const files = new Set(Object.values(plugin.kinds ?? {}).map((k) => k.face).filter(Boolean));
      if (!files.size || watching.has(plugin.id)) return;
      let timer = null;
      try { // the folder, because an editor may write a new file in the old one's place
        fs.watch(folders.get(plugin.id), (_, name) => {
          if (name && !files.has(name)) return;
          clearTimeout(timer);
          timer = setTimeout(() => void setup(), settle);
        }).unref();
        watching.add(plugin.id);
      } catch (err) { console.error(`[void-plugins] ${plugin.id}: its faces are not watched: ${err.message}`); }
    }

    /** Makes things and their cards as the plugin says they should be. */
    async function arrange(plugin, agents) {
      const has = things.cards;
      if (!has || !(await things.load()).ok || Object.keys(plugin.kinds ?? {}).some((kind) => !things.kind(kind))) return;
      const of = (kind) => things.list(kind).map((t) => ({ ...t, card: has.of(t.id), dropped: has.removedBy(t.id) }));
      const before = new Map(Object.keys(plugin.kinds ?? {}).flatMap((kind) => things.list(kind)).map(({ id }) => [id, things.get(id).version]));
      for (const want of plugin.cards({ things: of, agents, now: now(), since, shown: has.shown })) {
        if (want.line) { has.line(want); continue; }
        const { id, kind, data, show, remove, ...where } = want;
        // Somebody wrote it meanwhile, as the person who just said "Not yet": the next round looks at it as it is now.
        if (things.get(id)?.version !== before.get(id)) continue;
        if (remove) { await has.remove(id); continue; }
        // A card a person or the copilot took away does not come back for the same thing, also when it went a moment ago.
        const unwanted = () => has.removedBy(id) === "person";
        if (!things.get(id) && unwanted()) continue;
        if (data && !(await things.patch(id, kind, data, before.get(id))).ok) continue;
        if (show === false) has.take(id);
        else if (show && !unwanted()) has.stand(id, where);
      }
    }

    async function tell(ask, onBeat) {
      const live = bringing.filter((p) => p.live || p.cards || p.keep);
      if (!live.length) return;
      const on = live.filter(isOn);
      const free = known();
      if (free) { rows = free; readAt = -Infinity; }
      else if (Date.now() - readAt >= every) {
        const reads = on.length && (ask || watched());
        if (reads) readAt = Date.now();
        rows = reads ? await terminals() : null; // what is older is not how they are now
      }
      const agents = on.length && crew ? await crew.list() : [];
      for (const plugin of on) if (plugin.cards) await arrange(plugin, agents);
      const loaded = previews && (await things.load()).ok; // of a world that does not answer nobody knows which tasks are gone
      const all = new Map();
      for (const plugin of on) for (const [id, now] of Object.entries((await plugin.live?.({ things: (kind) => things.list(kind), agents, terminals: rows, previews: loaded ? previews : null, ask })) ?? {})) {
        // What agents and terminals do is the owner's alone, so only a private thing may carry it.
        const t = things.get(id);
        if (now && t && things.isPrivate(t.kind)) all.set(id, { ...all.get(id), ...now });
      }
      for (const [id, now] of all) things.setLive(id, now);
      for (const id of given) if (!all.has(id)) things.setLive(id, null);
      given = new Set(all.keys());
      // It may read for long, and the cards do not wait for it.
      if (crew && onBeat) for (const plugin of on) if (plugin.keep && !keeping.has(plugin.id)) {
        keeping.add(plugin.id);
        void plugin.keep({ things, crew, agents }).catch((err) => console.error(`[void-plugins] ${plugin.id}: ${err.message}`)).finally(() => keeping.delete(plugin.id));
      }
    }
    let telling = Promise.resolve();
    const refresh = (ask = false, onBeat = false) => (telling = telling.then(() => tell(ask, onBeat)).catch((err) => console.error(`[void-plugins] ${err.message}`)));

    host = { setup, refresh };
    things.watch({ changed: () => void refresh(), reading: () => refresh(true) });
    if (bringing.some((p) => p.live || p.cards || p.keep)) crew?.watch?.();
    // A card leaves when its time is up, also with no page open and nothing happening.
    if (bringing.some((p) => p.cards || p.keep)) setInterval(() => void refresh(false, true), beat).unref?.();
    setInterval(() => { if (watched()) void refresh(); }, Math.min(every, 2000)).unref?.(); // a page that opens soon has it all
    const again = setInterval(() => { if (done) clearInterval(again); else void setup().then(() => refresh()); }, retry);
    again.unref?.();
    await setup();
    await refresh(false, true);
  }

  function connect(ctx) {
    for (const p of registry.values()) {
      try { p.connect?.({ ...ctx, tell: (text) => ctx.tell(text, p.name), stateDir, on: () => isEnabled(p.id) }); } catch (err) { console.error(`[void-plugins] ${p.id}: ${err.message}`); }
    }
  }

  /** An operation of void_view that a plugin brings, or null. `mine`: the owner's own copilot asks. */
  function tool(op, params, mine) {
    const plugin = [...registry.values()].find((p) => Object.hasOwn(p.ops ?? {}, op));
    if (!plugin) return null;
    if (!mine) return { ok: false, status: 403, error: "not_your_copilot", message: "Only your human's own copilot may do that." };
    if (!isEnabled(plugin.id)) return { ok: false, status: 403, error: "plugin_disabled", message: `${plugin.name} is turned off in this Void.` };
    return plugin.ops[op](params ?? {});
  }

  return { list, isEnabled, toggle, handleHttp, get, bring, connect, tool, refresh: () => host?.refresh() };
}
