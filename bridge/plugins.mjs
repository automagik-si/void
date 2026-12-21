/**
 * Void Modular Plugin Host (Corpo Leve)
 *
 * - Zero framework bloat: each plugin is one folder `plugins/<id>/plugin.mjs`.
 * - Single persisted state file: `<stateDir>/plugins.json`.
 * - Instant hot-toggle per plugin AND per capability (zero service restart!).
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function createPluginHost({
  pluginsDir,
  stateDir,
  onEvent = () => {},
}) {
  const stateFile = path.join(stateDir, "plugins.json");
  const registry = new Map(); // id -> plugin module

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
        if (plugin?.id) registry.set(plugin.id, plugin);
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

  return { list, isEnabled, toggle, handleHttp, get };
}
