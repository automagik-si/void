#!/usr/bin/env bun
/**
 * Two blank spaces and one world on this computer, to try visits: `bun scripts/two-spaces.mjs --dir DIR`. Each has a state
 * folder, ports, a name of its own under .localhost and a look of its own, and nobody real in it. Runs until SIGTERM or
 * SIGINT; the same folder goes on where it was. It prints one line of JSON, with a link for each person that signs them in
 * once in this browser. With --by-hand Ben is not in the world yet: his invitation is in the line, too. With --private
 * Ada's space is as one on its owner's own computer: others know only the address of its private door (bridge/away.mjs). This is a rehearsal, not a fence: programs of one account can read each other's files.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({ options: { dir: { type: "string" }, "by-hand": { type: "boolean" }, private: { type: "boolean" } } });
if (!opt.dir) { console.error("Say where: --dir DIR"); process.exit(2); }
const root = path.resolve(import.meta.dirname, ".."), dir = path.resolve(opt.dir), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
if (!fs.existsSync(kernelBin)) { console.error("Build the kernel first: npm run kernel:build"); process.exit(1); }
const PEOPLE = [
  { id: "ada", name: "Ada", space: "Ada's space", look: { "--ground": "#fff6ea", "--space-ink": "#33241a", "--space-muted": "#8a6f5c", "--space-accent": "#e8743b", "--sky-glow-a": "rgba(255, 168, 94, 0.38)", "--sky-glow-b": "rgba(255, 214, 120, 0.34)" } },
  { id: "ben", name: "Ben", space: "Ben's space", look: { "--space-mode": "dark", "--ground": "#071a22", "--surface": "rgba(10, 34, 44, 0.90)", "--surface-raised": "rgba(18, 54, 66, 0.80)", "--space-ink": "#e4f7f4", "--space-muted": "#8fb7b8", "--space-accent": "#35d0ba", "--sky-glow-a": "rgba(53, 208, 186, 0.24)", "--sky-glow-b": "rgba(70, 120, 255, 0.20)", "--hair": "rgba(140, 220, 215, 0.20)" } },
];
const free = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const portsFile = path.join(dir, "ports.json"), write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o600 }); };
let ports;
try { ports = JSON.parse(fs.readFileSync(portsFile, "utf8")); } catch { ports = {}; for (const name of ["world", "worldKernel", "ada", "adaKernel", "ben", "benKernel", "enter"]) ports[name] = await free(); write(portsFile, JSON.stringify(ports)); }

// Nothing of the person who starts this comes along.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ARCA_|VOID_|WORLD_|HC_|CLAUDE)/.test(k)));
const running = [];
let ending = false;
function run(what, cmd, args, env = {}) {
  const log = fs.openSync(path.join(dir, `${what}.log`), "a"), child = spawn(cmd, args, { stdio: ["ignore", log, log], env: { ...clean, ...env } });
  child.done = new Promise((r) => child.on("exit", (code) => { r(); if (!ending) { console.error(`${what} has ended (${code}), see ${dir}/${what}.log`); void stop(1); } }));
  running.push(child);
}
async function stop(code = 0) {
  if (ending) return;
  ending = true;
  for (const c of running) c.kill("SIGTERM");
  await Promise.race([Promise.all(running.map((c) => c.done)), Bun.sleep(5000)]);
  for (const c of running) c.kill("SIGKILL");
  process.exit(code);
}
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => void stop());
async function up(url) {
  for (let i = 0; i < 600; i++) { if ((await fetch(`${url}/health`).catch(() => null))?.ok) return; await Bun.sleep(100); }
  console.error(`${url} did not start, see the logs in ${dir}`);
  await stop(1);
}
const kernel = (what, port, state) => run(what, kernelBin, ["serve", "--bind", `127.0.0.1:${port}`, "--state-dir", state, "--steward", "owner"]);

const world = `http://127.0.0.1:${ports.world}`, worldState = path.join(dir, "world");
const worldEnv = { WORLD_ADDRESS: world, WORLD_KERNEL_URL: `http://127.0.0.1:${ports.worldKernel}`, WORLD_KERNEL_TOKEN_FILE: path.join(worldState, "void-kernel.token") };
fs.mkdirSync(dir, { recursive: true });
kernel("world-kernel", ports.worldKernel, worldState);
await up(worldEnv.WORLD_KERNEL_URL);

const tickets = new Map();
for (const p of PEOPLE) {
  const home = path.join(dir, p.id), state = path.join(home, "state");
  Object.assign(p, { port: ports[p.id], near: opt.private && p.id === "ada" ? `http://127.0.0.1:${ports.ada}` : `http://${p.id}.localhost:${ports[p.id]}`, at: opt.private && p.id === "ada" ? "https://ada.example.test:7443" : `http://${p.id}.localhost:${ports[p.id]}`, sid: crypto.randomBytes(24).toString("hex"), born: !fs.existsSync(path.join(state, "world.json")) });
  write(path.join(state, "human_sessions.json"), JSON.stringify({ [p.sid]: { id: "owner", name: p.name, role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 30 * 86_400_000 } }));
  write(path.join(home, "spaces/home/space.json"), JSON.stringify({ slug: "home", name: p.space, vibe: "clean", lens: "sky", theme_name: p.id, tokens: p.look, created_at: new Date().toISOString() }));
  write(path.join(state, "active_space.json"), JSON.stringify({ slug: "home" }));
  // Their copilot is chosen, so that the canvas is there, and none of this computer runs: it has no sign-in in this home.
  if (p.born) write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", role: "builder", color: "#E08462", status: "connected", messages: [], conversation_id: "rehearsal" }));
  write(path.join(home, "bin/hc"), "#!/bin/sh\nexit 1\n"); // no terminal of this computer is in either space
  fs.chmodSync(path.join(home, "bin/hc"), 0o755);
  kernel(`${p.id}-kernel`, ports[`${p.id}Kernel`], path.join(state, "kernel"));
  await up(`http://127.0.0.1:${ports[`${p.id}Kernel`]}`);
  p.env = {
    HOME: home, PATH: `${path.join(home, "bin")}:/usr/local/bin:/usr/bin:/bin`, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), HC_TERMINAL_SOCKET: path.join(home, "no.sock"), VOID_STATE_DIR: state, VOID_SPACES_DIR: path.join(home, "spaces"), VOID_BEINGS_DIR: path.join(home, "beings"),
    VOID_PORT: String(p.port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_PUBLIC_ORIGIN: p.near, ...(p.near !== p.at && { VOID_AWAY_ORIGIN: p.at, VOID_AWAY_LOGIN: `${p.id}@example.org` }), VOID_KERNEL_URL: `http://127.0.0.1:${ports[`${p.id}Kernel`]}`, VOID_EMPTY: "1", VOID_OWNER_NAME: p.name, ARCA_VOID_DISABLE_WATCH: "1",
  };
  tickets.set(crypto.randomBytes(16).toString("hex"), p);
}
// A code is written into the world by its own keeper, before it opens its door to the spaces.
async function keeper(...command) {
  const child = spawn(process.execPath, [path.join(root, "world/world.mjs"), ...command], { env: { ...clean, ...worldEnv }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  for await (const d of child.stdout) out += d;
  return out.trim();
}
for (const p of PEOPLE) if (p.born) p.code = await keeper("invite", p.name, `${p.id}@example.org`);
await keeper("keeper", "ada@example.org"); // the world is Ada's to keep
run("world", process.execPath, [path.join(root, "world/world.mjs")], worldEnv);
await up(world);
for (const p of PEOPLE) { run(p.id, process.execPath, [path.join(root, "bridge/void-bridge.mjs")], p.env); await up(`http://127.0.0.1:${p.port}`); }
const as = async (p, op, body) => {
  const d = await (await fetch(`http://127.0.0.1:${p.port}/api/doors/${op}`, { method: "POST", headers: { cookie: `void_session=${p.sid}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  if (!d.ok) { console.error(`${p.name}, ${op}: ${d.message}`); await stop(1); }
  return d;
};
const [ada, ben] = PEOPLE;
for (const p of PEOPLE) if (p.born && !(p === ben && opt["by-hand"])) await as(p, "join", { world, code: p.code, name: p.space });
if (ada.born) await as(ada, "share", { handle: "ben@example.org", may: "edit" });
if (ben.born && !opt["by-hand"]) await as(ben, "share", { handle: "ada@example.org", may: "see" });

// The browser gives a cookie to every port of a name, so one small server can sign in both.
Bun.serve({ hostname: "127.0.0.1", port: ports.enter, fetch(req) {
  const ticket = new URL(req.url).pathname.slice(1), p = tickets.get(ticket);
  if (!p) return new Response("This link was used. Start the two spaces again for a new one.\n", { status: 404 });
  tickets.delete(ticket);
  return new Response(null, { status: 302, headers: { Location: `${p.near}/matrix`, "Set-Cookie": `void_session=${p.sid}; Path=/; HttpOnly; SameSite=Lax`, "Cache-Control": "no-store" } });
} });
console.log(JSON.stringify({ ready: true, dir, world, ...(opt["by-hand"] && ben.born && { invitation: `${world}/#${ben.code}` }), spaces: Object.fromEntries([...tickets].map(([ticket, p]) => [p.id, { at: p.at, near: p.near, enter: `http://${new URL(p.near).hostname}:${ports.enter}/${ticket}` }])) }));
