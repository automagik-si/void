/**
 * The jail's only way out. It has its own network, so it cannot reach this computer's services or
 * desktop (the X server listens on a socket that belongs to the network). The agent still needs
 * its model, through a proxy that opens connections to that model's hosts and nowhere else.
 *
 *   bun purpose-net.mjs out AGENT bwrap … -- …   outside: AGENT's proxy, on a socket put inside the jail
 *   bun purpose-net.mjs in  claude …             inside: a local port that leads to that socket
 *
 * Both run in the purpose's terminal, so they live as long as the agent, not as long as the server.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const SOCKET_DIR = "/tmp/.void-net"; // as seen inside the jail
// Codex's model answers at chatgpt.com. Where it would renew its sign-in (auth.openai.com) is left out on purpose.
const HOSTS = {
  claude: /^([a-z0-9-]+\.)*(anthropic\.com|claude\.com|claude\.ai)$/,
  codex: /^chatgpt\.com$/,
};

const join = (a, b) => {
  a.pipe(b).pipe(a);
  a.on("error", () => b.destroy());
  b.on("error", () => a.destroy());
};

export function createProxy({ agent = "claude", connect = net.connect } = {}) {
  if (!Object.hasOwn(HOSTS, agent)) throw new Error(`no hosts are known for the agent ${agent}`);
  const allowed = (host, port) => port === 443 && HOSTS[agent].test(host);
  return net.createServer((client) => {
    let head = Buffer.alloc(0);
    client.on("error", () => {});
    const read = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return void (head.length > 16_384 && client.destroy());
      client.off("data", read);
      const [, host, port] = /^CONNECT ([^\s:]+):(\d+) /.exec(head.toString("latin1")) || [];
      if (!host || !allowed(host.toLowerCase(), Number(port))) return void client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      const rest = head.subarray(end + 4);
      client.pause();
      const upstream = connect(Number(port), host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length) upstream.write(rest);
        join(client, upstream);
      });
      upstream.on("error", () => client.destroy());
    };
    client.on("data", read);
  });
}

// Runs the program on this terminal and ends as it ends.
function run([file, ...args], env = process.env) {
  process.on("SIGINT", () => {}); // meant for the program
  const child = spawn(file, args, { stdio: "inherit", env });
  for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  return new Promise((resolve) => {
    child.on("error", (err) => { console.error(err.message); resolve(1); });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

if (import.meta.main) {
  const [side, ...command] = process.argv.slice(2);
  if (side === "out") {
    const agent = command.shift();
    const dir = fs.mkdtempSync("/tmp/void-net-"); // short: a socket's path has a small limit
    const proxy = createProxy({ agent }).listen(path.join(dir, "s"));
    const end = command.indexOf("--"); // bwrap's own arguments stop here
    command.splice(end, 0, "--ro-bind", dir, SOCKET_DIR);
    const code = await run(command);
    proxy.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(code);
  } else {
    const relay = net.createServer((client) => join(client, net.connect(path.join(SOCKET_DIR, "s"))));
    await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve));
    const proxy = `http://127.0.0.1:${relay.address().port}`;
    process.exit(await run(command, { ...process.env, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1" }));
  }
}
