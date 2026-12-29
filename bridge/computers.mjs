/**
 * The owner's other computers: those paired in `hc` right now, and which of them an address belongs to.
 *
 * `hc` reaches them by ssh, so what a computer says there about its own Tailscale addresses is known to come from it. That is
 * kept while it is paired, because it may be out of `hc`'s reach and still ask. Whether it is paired is asked every time, and
 * when `hc` says nothing, none is. A computer is its id: one that is removed and another one that gets its name are two.
 */
import { execFile } from "node:child_process";
import os from "node:os";
import { deviceAddress } from "./away.mjs";

const HOME = process.env.HOME || os.homedir();
const env = {
  ...process.env,
  PATH: `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
  HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET || `/run/user/${process.getuid?.() ?? 1000}/herdr-core/default.sock`,
};
/** What `hc` answers: { ok, out }, or what it says is wrong, { ok: false, kind, message }. It is never asked by a shell, and asks nothing back. `input` is what it reads. */
export const askHc = (args, timeout = 8000, input) => new Promise((done) => {
  const its = execFile("hc", args, { env, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, out, bad) => {
    if (!err) return done({ ok: true, out });
    let said = {};
    try { said = JSON.parse(bad).error ?? {}; } catch {}
    done({ ok: false, kind: said.kind ?? (err.killed ? "too_long" : err.code === "ENOENT" ? "no_hc" : "failed"), message: String(said.message ?? "") });
  }).stdin;
  its?.on("error", () => {}); // it ended before it read everything
  its?.end(input);
});
const ask = async (args) => (await askHc(args)).out ?? null;

const AGAIN = 30_000, OLD = 600_000; // ms after which a computer is asked again: when an address is nobody's, and in any case
/** On a Mac it is often not where programs are looked for. */
const TAILSCALE = 'for t in tailscale /usr/local/bin/tailscale /opt/homebrew/bin/tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale; do "$t" ip 2>/dev/null && exit 0; done; exit 1';

export function createComputers({ hc = ask, now = Date.now } = {}) {
  const known = new Map(); // id -> { asked, addresses }

  async function paired() {
    let list = null;
    try { list = JSON.parse(await hc(["machine", "ls", "--json"])).machines; } catch {}
    if (!Array.isArray(list)) return [];
    const there = list.filter((m) => m?.id && m.name);
    for (const id of known.keys()) if (!there.some((m) => m.id === id)) known.delete(id);
    return there;
  }
  async function learn({ id, name }) {
    const was = known.get(id)?.addresses ?? [];
    known.set(id, { asked: now(), addresses: was });
    const said = await hc(["exec", `--on=${name}`, "--timeout=5", "sh", "-c", TAILSCALE]);
    if (said !== null && known.has(id)) known.set(id, { asked: now(), addresses: said.split("\n").map((l) => deviceAddress(l.trim())).filter(Boolean) });
  }

  return {
    /** The ids of the paired computers with this address, exactly as Tailscale writes it. */
    async at(address) {
      if (!address) return [];
      const there = await paired(), has = ({ id }) => known.get(id)?.addresses.includes(address);
      const since = now() - (there.some(has) ? OLD : AGAIN);
      await Promise.all(there.filter((m) => m.state === "connected" && (known.get(m.id)?.asked ?? 0) <= since).map(learn));
      return there.filter(has).map((m) => m.id);
    },
    /** The one that `hc` calls so, or null. */
    find: async (name) => (await paired()).find((m) => m.name === name) ?? null,
  };
}
