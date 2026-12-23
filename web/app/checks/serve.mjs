/**
 * A stand-in for `tailscale serve`: https on a port of this computer, passed on to Void as Tailscale passes it on. It
 * takes away the headers only it may write, writes its own, and leaves the caller's Host. `who()` says whose device asks: a login, or `{ address }` for one that carries a tag and so names nobody.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";

export async function serve({ name, to, who, dir }) {
  const [key, cert] = ["key.pem", "cert.pem"].map((f) => path.join(dir, f));
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=DNS:${name}`, "-keyout", key, "-out", cert]);
  if (made.status) throw new Error(`openssl: ${made.stderr}`);
  const open = new Set();
  const server = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), ALPNProtocols: ["http/1.1"] }, (from) => {
    let head = Buffer.alloc(0);
    open.add(from);
    from.on("error", () => {}).on("close", () => open.delete(from));
    const hear = (part) => {
      head = Buffer.concat([head, part]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      from.off("data", hear);
      from.pause();
      const [first, ...lines] = head.subarray(0, end).toString("latin1").split("\r\n"), named = (l) => l.slice(0, l.indexOf(":")).toLowerCase().replaceAll("_", "-");
      const kept = lines.filter((l) => !/^(tailscale-|x-forwarded-|forwarded$)/.test(named(l))), upgrade = kept.some((l) => named(l) === "upgrade");
      const device = who(), login = typeof device === "string" && device, host = kept.find((l) => named(l) === "host")?.slice(5).trim();
      const more = [`X-Forwarded-Host: ${host}`, "X-Forwarded-Proto: https", `X-Forwarded-For: ${device.address ?? "100.64.0.9"}`, ...(login ? [`Tailscale-User-Login: ${login}`, "Tailscale-Headers-Info: https://tailscale.com/s/serve-headers"] : [])];
      // One request for each connection, so that no later one slips by unread.
      const out = [first, ...(upgrade ? kept : [...kept.filter((l) => named(l) !== "connection"), "Connection: close"]), ...more];
      const back = net.connect(to, "127.0.0.1", () => { back.write(`${out.join("\r\n")}\r\n\r\n`, "latin1"); back.write(head.subarray(end + 4)); from.pipe(back); back.pipe(from); });
      back.on("error", () => from.destroy()).on("close", () => from.end());
      from.on("close", () => back.destroy());
    };
    from.on("data", hear);
  });
  await new Promise((up) => server.listen(0, "127.0.0.1", up));
  return { port: server.address().port, close: () => { server.close(); for (const s of open) s.destroy(); } };
}
