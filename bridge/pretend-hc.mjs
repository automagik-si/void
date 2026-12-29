/**
 * An `hc` for tests: it starts nothing, and keeps what it was asked in a folder. A command for a computer without a terminal
 * (`hc exec`) is really run, with a home folder of that computer inside the folder.
 *
 * `hc.json`: { terminals: { address: what `hc get` says }, next: [the address of the next one started], fail: { run: "why" }, wrong: { get: true }, machines }.
 * `hc.jsonl`: each call. A test writes the first with `set` and reads both.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function pretendHc(dir) {
  const at = path.join(dir, "hc.json"), log = path.join(dir, "hc.jsonl"), programs = path.join(dir, "programs"); // what is installed there
  if (!fs.existsSync(programs)) { fs.mkdirSync(programs, { recursive: true }); for (const p of ["claude", "codex", "agy"]) fs.writeFileSync(path.join(programs, p), "#!/bin/sh\n", { mode: 0o755 }); }
  const state = () => ({ terminals: {}, next: [], fail: {}, wrong: {}, machines: [], count: 0, ...(fs.existsSync(at) && JSON.parse(fs.readFileSync(at, "utf8"))) });
  const set = (change) => { const s = state(); change(s); fs.writeFileSync(`${at}.half`, JSON.stringify(s)); fs.renameSync(`${at}.half`, at); };
  const home = (computer) => { const h = computer ? path.join(dir, `home-${computer}`) : dir; fs.mkdirSync(h, { recursive: true }); return h; };
  const no = (kind, message = kind) => ({ ok: false, kind, message });
  /** One call, as `askHc` of computers.mjs answers it. */
  function ask(args, _timeout, input = "") {
    fs.appendFileSync(log, `${JSON.stringify(args)}\n`);
    const [what, ...rest] = args, value = (flag) => { const i = rest.findIndex((a) => a === flag || a.startsWith(`${flag}=`)); return i < 0 ? null : rest[i].includes("=") ? rest[i].slice(flag.length + 1) : rest[i + 1]; };
    const s = state(), find = (who) => { const [name, computer = ""] = who.split("/").reverse(); return Object.values(s.terminals).find((t) => t.address === who || (t.name === name && (t.address.includes("/") ? t.address.split("/")[0] : "") === computer)); };
    if (s.wrong[what]) return no("failed", s.wrong[what]);
    if (what === "machine") return { ok: true, out: JSON.stringify({ machines: s.machines }) };
    if (what === "ls") return { ok: true, out: JSON.stringify({ machines: s.machines, terminals: Object.values(s.terminals).map(({ status, ...t }) => ({ ...t, status: status?.state ?? null })) }) };
    if (what === "exec") {
      const argv = rest.slice(rest.indexOf("--") + 1), r = spawnSync(argv[0], argv.slice(1), { input, encoding: "utf8", env: { PATH: `${programs}:/usr/bin:/bin`, HOME: home(value("--on")) } });
      return r.status === 0 ? { ok: true, out: r.stdout } : no("failed", r.stderr);
    }
    if (what === "run") {
      if (s.fail.run) return no("spawn_failed", s.fail.run);
      const computer = value("--on"), short = s.next[0] ?? `t9${s.count}x`, address = computer ? `${computer}/${short}` : short, cut = rest.indexOf("--");
      const labels = Object.fromEntries(rest.slice(0, cut).flatMap((a, i, all) => (a === "--label" ? [[all[i + 1].split("=")[0], all[i + 1].split("=").slice(1).join("=")]] : [])));
      set((x) => { x.count++; x.next.shift(); x.terminals[address] = { address, name: value("--name"), cwd: value("--cwd"), labels, state: "live", turn: 1, argv: rest.slice(cut + 1), records: null, status: { app: "claude-code", state: "working" } }; });
      return s.fail.said ? no("too_long") : { ok: true, out: JSON.stringify({ address }) };
    }
    const t = rest[0] && find(rest[0]);
    if (!t) return ["get", "kill", "send", "read"].includes(what) ? no("not_found") : { ok: true, out: "" };
    if (what === "get") return { ok: true, out: JSON.stringify(t) };
    if (what === "read") return { ok: true, out: `What ${t.address} showed\n` };
    if (what === "kill") { set((x) => { delete x.terminals[t.address]; }); return { ok: true, out: "" }; }
    if (what === "send") return t.status?.state === "blocked" ? no("blocked") : { ok: true, out: "{}" };
    return { ok: true, out: "" };
  }
  return {
    ask: async (...a) => ask(...a), now: ask, set, state, home, programs,
    calls: (...what) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).filter((a) => !what.length || what.includes(a[0])),
    /** How a terminal is from now on. */
    is: (address, status, records = null) => set((s) => { Object.assign(s.terminals[address], { status: { app: "claude-code", ...(typeof status === "string" ? { state: status } : status) }, records }); }),
    /** The pass that the newest session of this lead was given, as the header it sends. */
    pass(id, computer) {
      const files = [0, 1].map((n) => path.join(home(computer), ".config/void", `${id}-${n}.json`)).filter((f) => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      return JSON.parse(fs.readFileSync(files[0], "utf8")).mcpServers.void.headers.Authorization;
    },
    /** The same as a program, for a bridge that runs by itself. `events` is what `hc events` does, in sh. A spring that asks sees the program and not this folder: `machines` are what it says to that one. */
    install(bin, { events = "exit 0", machines = null } = {}) {
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh\nif [ "$1" = events ]; then ${events}\nfi\n${machines ? `[ -e ${at} ] || { echo '${JSON.stringify({ machines })}'; exit; }\n` : ""}exec ${process.execPath} ${import.meta.filename} ${dir} "$@"\n`, { mode: 0o755 });
    },
  };
}
if (import.meta.main) {
  const [dir, ...args] = process.argv.slice(2), r = pretendHc(dir).now(args, 0, args[0] === "exec" && args.includes("-i") ? fs.readFileSync(0, "utf8") : "");
  if (r.ok) process.stdout.write(r.out);
  else { console.error(JSON.stringify({ error: { kind: r.kind, message: r.message, hint: "" } })); process.exit(3); }
}
