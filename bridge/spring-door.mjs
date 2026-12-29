/**
 * The only way out of a spring that says `net` (spring-box.mjs). The spring has a network of its own with nothing in it; this program stands outside,
 * begins it, and listens on one socket that the spring sees. It speaks what every program knows as a proxy: CONNECT, or a request for a whole
 * http address. It looks up the name itself and connects to the very address it looked at.
 *
 * `net: true`: the open internet, and never this computer, its networks or its tailnet. `net: ["attic:8080"]`: only what stands there, which
 * may be on this computer, but never Void itself. `bun spring-door.mjs '{"at":socket,"net":…,"closed":[ports of Void],"of":its pid}' program args…`
 *
 * It ends, and what it holds with it, when the Void that began it is gone, however that one ended.
 */
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { isPublic } from "./page.mjs";

const HEAD = 16 * 1024, WAIT = 10_000;
const no = (code) => Object.assign(new Error(code), { code });
/** What this computer is called in all its networks, each with how large that network is: "192.0.2.7/24". */
const ours = () => Object.values(os.networkInterfaces()).flat().map((a) => a.cidr ?? a.address);
/** An address of the older kind that is written in the newer one, as ::ffff:192.0.2.7, is what it carries inside. */
const bare = (a) => { const m = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(net.isIP(a) === 6 ? URL.parse(`http://[${a}]`)?.hostname ?? "" : ""); return m ? [m[1], m[2]].flatMap((x) => { const n = parseInt(x, 16); return [n >> 8, n & 255]; }).join(".") : a; };
/** Whether an address stands in one of these networks ([address, size]). Each kind is only compared with its own: a list that holds both finds every older address in ::/64. */
const inside = (address, all) => {
  const kind = net.isIP(address), family = `ipv${kind}`, list = new net.BlockList();
  for (const [a, size] of all) if (net.isIP(a) === kind) list.addSubnet(a, size, family);
  return Boolean(kind) && list.check(address, family);
};
const whole = (a) => (net.isIP(a) === 4 ? 32 : 128);
const TAILNET = [["100.64.0.0", 10], ["fd7a:115c:a1e0::", 48]], ITSELF = [["127.0.0.0", 8], ["169.254.0.0", 16], ["::1", 128], ["fe80::", 10]];
/**
 * The network around one address of this computer. With IPv6 every neighbour at home has a public address, and one network there is a /64, also when
 * this computer only knows its own address in it. What is no network with neighbours counts as that address alone: the computer itself and one cable
 * (page.mjs closes those), an address in the other way of writing, and a VPN that calls everything its network.
 */
function around(said) {
  const [written, bits] = said.split("/"), a = bare(written), four = net.isIP(a) === 4, size = Number(bits ?? (four ? 32 : 64));
  return [a, a !== written || inside(a, ITSELF) || !(size >= (four ? 8 : 32)) ? whole(a) : four ? size : Math.min(64, size)];
}

/** "host:port" in the one way an address reads after all its other ways of writing were understood. */
const plain = (n) => `${URL.parse(`http://${n}`)?.hostname}:${/:(\d+)$/.exec(n)?.[1]}`;

/** The one address to connect to, or an error whose `code` says why not. All addresses of a name have to be allowed, or none is taken. */
export async function wayTo(host, port, { net: may = true, closed = [], resolve = (name) => dns.lookup(name, { all: true }), own = ours } = {}) {
  const name = host.replace(/^\[|\]$/g, "").toLowerCase(), kind = net.isIP(name), named = Array.isArray(may) && may.some((n) => plain(n) === plain(`${host}:${port}`));
  if (Array.isArray(may) && !named) throw no("NOT_NAMED");
  if (!(port > 0 && port < 65_536)) throw no("PRIVATE");
  const all = kind ? [{ address: name, family: kind }] : await resolve(name), here = own().map(around), mine = here.map(([a]) => [a, whole(a)]);
  if (!all.length) throw no("ENOTFOUND");
  for (const { address } of all) {
    if (isPublic(address) && !inside(address, here)) continue;
    // What was named may be on this computer. Void is not, by whatever address: nor is what stands before it in the tailnet.
    if (!named || closed.includes(port) || (inside(bare(address), mine) && inside(bare(address), TAILNET))) throw no("PRIVATE");
  }
  return all.find((a) => a.family === 4) ?? all[0];
}

/** One connection from the spring. `connect`: how the way goes on, which tests replace. */
export function serve(client, rules) {
  let head = Buffer.alloc(0), up = null;
  const timer = setTimeout(() => client.destroy(), WAIT), refuse = (code) => { clearTimeout(timer); client.end(`HTTP/1.1 502 ${code}\r\nX-Void-Door: ${code}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`); };
  client.on("error", () => up?.destroy());
  client.on("close", () => { clearTimeout(timer); up?.destroy(); });
  client.on("data", function hear(part) {
    head = Buffer.concat([head, part]);
    const end = head.indexOf("\r\n\r\n");
    if (end < 0) { if (head.length > HEAD) client.destroy(); return; }
    client.off("data", hear); client.pause();
    const [first, ...lines] = head.subarray(0, end).toString("latin1").split("\r\n"), rest = head.subarray(end + 4), [, method, target] = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(first) ?? [];
    const tunnel = method === "CONNECT", url = tunnel ? URL.parse(`http://${target}`) : URL.parse(target ?? "");
    if (!url || url.protocol !== "http:") return refuse("NO_ADDRESS");
    const port = Number(tunnel ? /:(\d+)$/.exec(target)?.[1] : url.port || 80);
    const { connect = net.connect } = rules;
    void wayTo(url.hostname, port, rules).then(({ address }) => {
      if (client.destroyed) return;
      up = connect({ host: address, port });
      up.setTimeout(WAIT, () => up.destroy(no("ETIMEDOUT")));
      up.once("error", (err) => { if (client.writableEnded) return; if (up.connected) client.destroy(); else refuse(err.code ?? "ECONNRESET"); });
      up.once("connect", () => {
        up.connected = true;
        clearTimeout(timer); up.setTimeout(0);
        if (tunnel) client.write("HTTP/1.1 200 OK\r\n\r\n");
        // Each request looks up its own way, so this connection is for one only.
        else up.write([`${method} ${url.pathname}${url.search} HTTP/1.1`, ...lines.filter((l) => !/^(proxy-[\w-]*|connection):/i.test(l)), "Connection: close", "", ""].join("\r\n"), "latin1");
        if (rest.length) up.write(rest);
        client.pipe(up); up.pipe(client);
      });
      up.on("close", () => client.destroySoon?.() ?? client.end());
    }, (err) => refuse(err.code ?? "ENOTFOUND"));
  });
}

/** The door itself, from what stands behind its name when it is begun. `more`: rules that only a test has. */
export async function hold([how, program, ...args], more = {}) {
  const { at, fds = 0, of, ...said } = JSON.parse(how), rules = { ...said, ...more };
  // Its Void began it, by way of systemd-run, which becomes this program. Once that one is gone, it is somebody else's.
  const alone = () => { try { return Number(/^\d+ \(.*\) \S (\d+)/s.exec(fs.readFileSync("/proc/self/stat", "latin1"))[1]) !== of; } catch { return true; } };
  const door = net.createServer({ allowHalfOpen: true }, (client) => serve(client, rules));
  await new Promise((done, failed) => { door.once("error", failed); door.listen(at, done); });
  fs.chmodSync(at, 0o600);
  const child = spawn(program, args, { stdio: ["inherit", "inherit", "inherit", ...Array.from({ length: fds }, (_, i) => i + 3)] }), end = (code) => { fs.rmSync(at, { force: true }); process.exit(code); };
  if (of) setInterval(() => { if (alone()) { child.kill("SIGKILL"); end(1); } }, 1000);
  child.on("error", () => end(1)); child.on("exit", (code) => end(code ?? 1));
}
if (import.meta.main) await hold(process.argv.slice(2));
