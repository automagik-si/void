/**
 * Who and what is in the owner's Tailscale network, for picking instead of knowing a login or an ssh name. Asked anew each
 * time, given to the owner's page alone, and kept nowhere. An agent never gets a name of it.
 */
import { execFile } from "node:child_process";

const ask = () => new Promise((done) => execFile("tailscale", ["status", "--json"], { timeout: 5000, maxBuffer: 64 * 1024 * 1024 }, (err, out) => done(err ? "" : out)));
const byName = (a, b) => a.name.localeCompare(b.name);

/** `known`: false when Tailscale does not say, so that nobody is called unknown for it. */
export async function network(status = ask) {
  let d;
  try { d = JSON.parse(await status()); } catch {}
  if (d?.BackendState !== "Running" || !d.Self) return { ok: true, known: false, people: [], computers: [] };
  const me = d.Self.UserID, users = Object.values(d.User ?? {}), peers = Object.values(d.Peer ?? {});
  return {
    ok: true, known: true,
    people: users.filter((u) => u.ID !== me && u.LoginName?.includes("@")).map((u) => ({ name: u.DisplayName || u.LoginName, login: u.LoginName })).sort(byName),
    // Only what is the owner's own, or belongs to nobody because it carries a tag: agents do not work on somebody else's laptop.
    computers: peers.filter((p) => (p.UserID === me || p.Tags?.length) && /^(linux|macOS)$/.test(p.OS) && p.DNSName)
      .map((p) => ({ name: p.DNSName.split(".")[0], on: Boolean(p.Online), own: !p.Tags?.length })).sort((a, b) => b.on - a.on || b.own - a.own || byName(a, b)).map(({ own, ...c }) => c),
  };
}
