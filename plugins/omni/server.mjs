/**
 * The Omni server, as the omni CLI is signed in to it. Its address and key are read from the CLI's own file for every call
 * and stay there: nothing of Void's keeps, shows or writes down the key.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const bare = (url) => String(url ?? "").trim().replace(/\/+$/, "");

/** `status` 0: nobody answered. `unsure`: it may have been done all the same. */
export class OmniError extends Error {
  constructor(message, { status = 0, unsure = false } = {}) { super(message); this.status = status; this.unsure = unsure; }
}

export function createServer({ dir = process.env.OMNI_CONFIG_DIR || path.join(os.homedir(), ".omni"), fetch: ask = fetch } = {}) {
  function known() {
    let c;
    try { c = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8")); } catch { return { list: [] }; }
    const list = Object.values(c.servers?.list ?? { it: { url: c.apiUrl, apiKey: c.apiKey } }).filter((s) => s?.url && s.apiKey);
    return { list, active: c.servers ? c.servers.list?.[c.servers.active] : list[0] };
  }

  /** The bare answer. `url`: which server, as `current()` gave it, whichever one the CLI uses now. */
  async function raw(url, method, route, { body, wait = 15_000 } = {}) {
    const server = known().list.find((s) => bare(s.url) === url);
    if (!server) throw new OmniError("Omni is not set up on this computer.", { status: 401 });
    try {
      return await ask(`${url}/api/v2${route}`, {
        method, redirect: "error", signal: AbortSignal.timeout(wait),
        headers: { "x-api-key": server.apiKey, ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body),
      });
    } catch (err) {
      throw new OmniError("The Omni server does not answer.", { unsure: err?.code !== "ConnectionRefused" });
    }
  }

  return {
    current: () => { const { active } = known(); return active?.apiKey ? bare(active.url) : null; },
    raw,
    async call(url, method, route, options) {
      const r = await raw(url, method, route, options);
      const text = await r.text().catch(() => { throw new OmniError("The Omni server does not answer.", { unsure: true }); });
      let d = null;
      try { d = JSON.parse(text); } catch { /* a page of something in between */ }
      if (r.ok && d) return d;
      if (r.status === 401 || r.status === 403) throw new OmniError("Omni does not let this Void in any more.", { status: r.status });
      if (r.status >= 500 && !d?.error) throw new OmniError("The Omni server does not answer.", { status: r.status, unsure: true });
      throw new OmniError(String(d?.error?.message ?? d?.error ?? `Omni answered ${r.status}.`).slice(0, 300), { status: r.status, unsure: r.status === 504 });
    },
  };
}
