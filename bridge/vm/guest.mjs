/**
 * Runs inside an agent's microVM, as root, and does what the host asks. One JSON line per connection:
 *
 *   {op:"pty", argv, env, cols, rows}   the agent's program on a terminal; then raw bytes both ways until it ends
 *   {op:"resize", cols, rows}
 *   {op:"log", path}                    everything written to that file, from its start, as it is written
 *   {op:"put", path, text}              a whole file, owned by the agent
 *   {op:"exec", argv, env}              answers {code, size} and then its output
 *   {op:"end"}                          writes everything to the disk; the host may switch the machine off after the answer
 *
 * The agent's programs run as another user, who cannot open this socket.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const AGENT = 1000;
const asAgent = (argv) => ["/usr/bin/setpriv", "--reuid", `${AGENT}`, "--regid", `${AGENT}`, "--clear-groups", "--no-new-privs", ...argv];
const CWD = "/data/work";
let proc = null;

const ops = {
  pty(c, { argv, env, cols, rows }, rest) {
    proc = Bun.spawn(asAgent(argv), { cwd: CWD, env, terminal: { cols, rows, data: (_t, bytes) => c.write(bytes) } });
    if (rest.length) proc.terminal.write(rest);
    c.on("data", (d) => proc.terminal.write(d));
    proc.exited.then(() => setTimeout(() => c.end(), 50));
  },
  resize(c, { cols, rows }) { proc?.terminal.resize(cols, rows); c.end("{}\n"); },
  log(c, { path: file }) {
    fs.closeSync(fs.openSync(file, "a"));
    fs.chownSync(file, AGENT, AGENT);
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(65536);
    let at = 0;
    const read = () => { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, at)) > 0; at += n) c.write(Buffer.from(buf.subarray(0, n))); };
    const timer = setInterval(read, 50);
    c.on("close", () => { clearInterval(timer); fs.closeSync(fd); });
  },
  put(c, { path: file, text }) {
    const next = `${file}.void-new`;
    fs.rmSync(next, { force: true });
    fs.writeFileSync(next, text, { mode: 0o600, flag: "wx" });
    fs.chownSync(next, AGENT, AGENT);
    fs.renameSync(next, file);
    c.end("{}\n");
  },
  exec(c, { argv, env }) {
    const r = spawnSync("/usr/bin/setpriv", asAgent(argv).slice(1), { cwd: CWD, env, maxBuffer: 1 << 30 });
    const out = r.status === 0 ? r.stdout : r.stderr;
    c.write(`${JSON.stringify({ code: r.status ?? 1, size: out.length })}\n`);
    c.end(out);
  },
  end(c) { spawnSync("/usr/bin/sync"); c.end("{}\n"); },
};

net.createServer({ allowHalfOpen: true }, (c) => {
  let head = Buffer.alloc(0);
  c.on("error", () => {});
  const first = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const nl = head.indexOf(10);
    if (nl === -1) return;
    c.off("data", first);
    try {
      const ask = JSON.parse(head.toString("utf8", 0, nl));
      ops[ask.op](c, ask, head.subarray(nl + 1));
    } catch (err) { c.end(`${JSON.stringify({ code: 1, size: 0, error: err.message })}\n`); }
  };
  c.on("data", first);
}).listen("/run/void.sock", () => fs.chmodSync("/run/void.sock", 0o600));
