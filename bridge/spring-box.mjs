/**
 * What holds a spring (springs.mjs): the command that begins its process. It sees no home folder, may write nothing, and gets only what it names:
 * programs (`uses`), files and folders (`sees`), and a way out (`net`, spring-door.mjs). Its network is its own and empty, so neither a port of
 * this computer nor a socket without a file is there. A systemd scope ends it when it takes too much.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dir, ".."), SHIPPED = path.join(ROOT, "springs"), HOME = process.env.HOME || os.homedir();
export const RUN_DIR = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;
const BINS = `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin`, DOOR = "/run/void-door.sock", PROXY = "http://127.0.0.1:3128";
export const LIMITS = { MemoryMax: "256M", MemorySwapMax: "0", CPUQuota: "100%", TasksMax: "128" };
/** Where other programs of this computer are spoken to, or where one looks into them. */
const DOORS = ["/run", "/var/run", "/proc", "/sys", "/dev", "/tmp/.X11-unix", "/var/lib/docker", "/var/lib/containers", "/var/lib/incus", "/var/lib/lxd", "/var/snap/lxd", RUN_DIR];
const PLACE = 0o10000000; // O_PATH: it names the place, and reads nothing of it
const MANY = 20_000; // entries of a folder that are looked at

/** Whether both programs that hold a spring are here and work. */
export const canHold = () => new Promise((done) => execFile("systemd-run", ["--user", "--scope", "--quiet", "--collect", "bwrap", "--ro-bind", "/", "/", "--unshare-pid", "--unshare-net", "true"], { timeout: 10_000 }, (err) => done(!err)));

/** Where it really lies. Of what is not there yet, where it would: also by a link that leads to nothing so far. */
function real(p, links = 40) {
  try { return fs.realpathSync(p); } catch { /* it is not there, or not yet */ }
  if (path.dirname(p) === p) return p;
  const at = path.join(real(path.dirname(p), links), path.basename(p));
  let to;
  try { to = fs.readlinkSync(at); } catch { return at; }
  return links ? real(path.resolve(path.dirname(at), to), links - 1) : at;
}
const within = (p, dir) => p === dir || p.startsWith(dir === "/" ? "/" : `${dir}/`);
const touch = (a, b) => within(a, b) || within(b, a);
/** Everything hidden in the home folder: there are the keys, the sign-ins and the settings of all programs. Where such a one is a link, the place it leads to. */
const hidden = () => { try { return fs.readdirSync(HOME).filter((n) => n.startsWith(".")).map((n) => real(path.join(HOME, n))); } catch { return []; } };
/** Why somebody's own spring may not see this folder or file, or null. A socket in it would be a way to a program outside. */
function doorIn(p, is) {
  const about = [p];
  for (let n = 0; about.length;) {
    const at = about.pop(), stat = at === p ? is : fs.lstatSync(at);
    if (stat.isSocket() || stat.isFIFO() || stat.isBlockDevice() || stat.isCharacterDevice()) return "has a way to another program in it";
    if (!stat.isDirectory()) continue;
    let all;
    try { all = fs.readdirSync(at, { withFileTypes: true }); } catch { return "cannot be looked through"; }
    for (const e of all) {
      if (++n > MANY) return "is too large to be looked through. Name a smaller folder";
      if (e.isDirectory() || e.isSocket() || e.isFIFO() || e.isBlockDevice() || e.isCharacterDevice()) about.push(path.join(at, e.name));
    }
  }
  return null;
}
/** The place that is meant, looked at as it really lies, or words for who wrote the spring. `own`: it is no spring that comes with Void. */
function placeOf(said, stateDir, own, fds) {
  if (!/^(~|\$RUN)?(\/|$)/.test(said) || !said) throw new Error(`“${said}” is no whole path`);
  const at = path.resolve(said.replace(/^~/, HOME).replace(/^\$RUN/, RUN_DIR)), it = real(at), no = (why) => { throw new Error(`A spring may not see “${said}”: ${why}`); };
  if ([HOME, RUN_DIR].some((d) => within(real(d), it)) || touch(it, real(stateDir))) no("it holds what is not for a spring");
  if (!own) return [it, at];
  if ([...DOORS, ...DOORS.map(real)].some((d) => touch(it, d) || touch(at, d))) no("other programs are spoken to there");
  if (hidden().some((d) => touch(it, d)) || [[at, HOME], [it, real(HOME)]].some(([p, home]) => within(p, home) && path.relative(home, p).startsWith("."))) no("keys and sign-ins stand there. A key goes into spring-secrets.env, and its name into `secrets`");
  if (!fs.existsSync(it)) return [it, at];
  // It is opened once: what is looked at here is the very one that is there for the spring, whatever takes its place meanwhile.
  const fd = fs.openSync(it, PLACE | fs.constants.O_NOFOLLOW);
  fds.push(fd);
  if (fs.readlinkSync(`/proc/self/fd/${fd}`) !== it) no("it is another one now");
  const door = doorIn(`/proc/self/fd/${fd}/`, fs.fstatSync(fd));
  if (door) no(`it ${door}`);
  return [it, at, fd];
}

/** The scopes and doors of this Void, and of no other on this computer: its state folder is in their names. */
const markOf = (stateDir) => `void-spring-${createHash("sha256").update(real(stateDir)).digest("hex").slice(0, 8)}`;
/** What a Void before this one left behind, when it was ended before it could end its springs. */
export async function sweep(stateDir) {
  const its = new RegExp(`^${markOf(stateDir)}-[a-z][a-z0-9-]{0,40}-[a-z0-9]{1,8}\\.(scope|sock)$`), ask = (...args) => new Promise((done) => execFile("systemctl", ["--user", ...args], { timeout: 10_000 }, (err, out) => done(String(out ?? ""))));
  const units = (await ask("list-units", "--type=scope", "--all", "--plain", "--no-legend", "--full", `${markOf(stateDir)}-*`)).split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((u) => its.test(u) && u.endsWith(".scope"));
  if (units.length) { await ask("kill", "--signal=SIGKILL", ...units); await ask("stop", ...units); }
  let there = [];
  try { there = fs.readdirSync(RUN_DIR).filter((n) => its.test(n) && n.endsWith(".sock")); } catch { /* there is no such folder */ }
  for (const n of there) fs.rmSync(path.join(RUN_DIR, n), { force: true });
  return { units, doors: there };
}

/**
 * { command, args, dir, at, fds }: `dir` is where its code goes, inside; `at`: the socket of its door, which goes when it ends; `fds`: the places it
 * sees, open, which its process gets as 3, 4, … and whoever starts it closes afterwards. Throws words for who wrote it.
 */
export function held(spring, how) {
  const fds = [], close = () => { for (const fd of fds.splice(0)) fs.closeSync(fd); };
  try { return { ...boxOf(spring, how, fds), fds, close }; } catch (err) { close(); throw err; }
}
function boxOf({ id, own = false, uses = [], sees = [], net = false }, { stateDir, closed = [], door: program = path.join(ROOT, "bridge/spring-door.mjs") }, fds) {
  const bun = fs.realpathSync(process.execPath), ro = [], open = [];
  for (const p of ["bridge", "web/app/src"]) ro.push([path.join(ROOT, p), path.join(ROOT, p)]); // so that a spring may use what Void has: ../bridge/hc-live.mjs
  for (const name of uses) {
    const at = /^[\w.-]+$/.test(name) && Bun.which(name, { PATH: BINS });
    if (!at) throw new Error(`There is no program “${name}” on this computer`);
    if (!at.startsWith("/usr/")) for (const p of new Set([at, fs.realpathSync(at)])) ro.push([p, p]);
  }
  for (const said of sees) { const [it, at, fd] = placeOf(said, stateDir, own, fds); if (fd !== undefined) open.push([2 + fds.length, at]); else if (!own && fs.existsSync(it)) ro.push([it, at]); } // what was not there when it was looked at is not given either
  if (typeof net !== "boolean" && !(Array.isArray(net) && net.every((n) => /^(\[[\da-f:.]+\]|[\w.-]+):\d{1,5}$/i.test(n)))) throw new Error("`net` is true, or a list of “host:port”");
  const mark = `${markOf(stateDir)}-${id}-${Math.random().toString(36).slice(2, 10)}`, at = net ? path.join(RUN_DIR, `${mark}.sock`) : null;
  const env = { HOME, PATH: BINS, LANG: "C.UTF-8", XDG_RUNTIME_DIR: RUN_DIR, NO_COLOR: "1", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", ...(net && { VOID_DOOR: DOOR, HTTP_PROXY: PROXY, HTTPS_PROXY: PROXY, http_proxy: PROXY, https_proxy: PROXY }) };
  const box = [
    "--die-with-parent", "--new-session", "--unshare-all", "--dev", "/dev", "--proc", "/proc", "--ro-bind", "/usr", "/usr", "--ro-bind", "/etc", "/etc", "--ro-bind-try", "/sys", "/sys",
    ...["bin", "sbin", "lib", "lib64"].flatMap((d) => { try { return ["--symlink", fs.readlinkSync(`/${d}`), `/${d}`]; } catch { return fs.existsSync(`/${d}`) ? ["--ro-bind", `/${d}`, `/${d}`] : []; } }),
    "--tmpfs", "/tmp", "--tmpfs", HOME, "--tmpfs", SHIPPED, "--ro-bind", bun, bun,
    ...ro.flatMap(([from, to]) => ["--ro-bind", from, to]), ...open.flatMap(([fd, to]) => ["--ro-bind-fd", String(fd), to]), ...(net ? ["--ro-bind", at, DOOR] : []),
    "--clearenv", ...Object.entries(env).flatMap(([k, v]) => ["--setenv", k, v]),
    "--chdir", "/tmp", bun, "--no-install", path.join(ROOT, "bridge/spring-run.mjs"),
  ];
  const door = net ? [bun, "--no-install", program, JSON.stringify({ at, net, closed, fds: fds.length, of: process.pid })] : [];
  return { command: "systemd-run", dir: SHIPPED, at, args: ["--user", "--scope", "--quiet", "--collect", `--unit=${mark}`, ...Object.entries(LIMITS).flatMap(([k, v]) => ["-p", `${k}=${v}`]), ...door, "bwrap", ...box] };
}
