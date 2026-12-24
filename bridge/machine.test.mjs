/**
 * deploy/machine/void-machine: what a copy holds, and how it comes back, with stand-ins for systemd, Tailscale and age, and a HOME of
 * its own. No service and no real machine is touched.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "void-machine-")));
const source = fs.readFileSync(path.join(import.meta.dirname, "../deploy/machine/void-machine"), "utf8");
/** A machine with the Tailscale name `name`. `world`: it was turned into one. Its programs only write down how they are called. */
function machine(name, { world = false } = {}) {
  const home = path.join(tmp, name), bin = path.join(home, ".local/bin"), data = path.join(home, "void-data"), log = path.join(home, "log"), at = (...p) => path.join(home, ...p);
  for (const d of [bin, at("void/scripts"), at("void/deploy/machine"), at(".config/void"), path.join(data, "state/kernel"), path.join(data, "state/machine")]) fs.mkdirSync(d, { recursive: true });
  const script = at("void/deploy/machine/void-machine"), exe = (file, body) => fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  fs.writeFileSync(script, source.replace("home=/home/workspace", `home='${home}'`), { mode: 0o755 });
  for (const unit of ["void-world.service", "void-world-kernel.service"]) fs.writeFileSync(at("void/deploy/machine", unit), "");
  exe(at("void/scripts/install-services.sh"), "");
  exe(path.join(bin, "id"), "echo 1000");
  exe(path.join(bin, "hostname"), `echo ${name}`);
  exe(path.join(bin, "curl"), "exit 0");
  exe(path.join(bin, "systemctl"), `echo "systemctl $*" >>'${log}'`);
  exe(path.join(bin, "bun"), `echo "bun $*" >>'${log}'; echo a-code`);
  exe(path.join(bin, "sudo"), `echo "sudo $*" >>'${log}'; case "$*" in "tailscale set --hostname="*) all="$*"; n="\${all##*=}"; [ -e '${tmp}/taken-'"$n" ] && n="$n-1"; echo "$n" >'${home}/ts';; esac`);
  exe(path.join(bin, "tailscale"), `echo "{\\"Self\\":{\\"DNSName\\":\\"$(cat '${home}/ts').net.example.org.\\"}}"`);
  exe(path.join(bin, "sleep"), "");
  // The key of the stand-in stands in the copy's first line, so another key does not open it.
  exe(path.join(bin, "age-keygen"), `sed s/SECRET/PUBLIC/ "$2"`);
  exe(path.join(bin, "age"), `if [ "$1" = -e ]; then { echo "$3"; cat; } >"$5"; else k=$(sed s/SECRET/PUBLIC/ "$3"); [ "$(head -n 1 "$4")" = "$k" ] || exit 1; tail -n +2 "$4"; fi`);
  fs.writeFileSync(at("ts"), name);
  fs.writeFileSync(path.join(data, "copies.key"), `AGE-SECRET-${name}\n`);
  fs.writeFileSync(at(".config/void/services.env"), `KERNEL_NODE_ID=node-${name}\nKERNEL_NAME=${name}\nVOID_OWNER_NAME=Owner\nVOID_PUBLIC_ORIGIN=https://${name}.net.example.org\n`);
  if (world) { fs.writeFileSync(at(".config/void/world.env"), ""); fs.writeFileSync(path.join(data, "world"), ""); fs.mkdirSync(path.join(data, "state/world")); }
  const run = (args, input = "") => spawnSync("bash", [script, ...args], { encoding: "utf8", input, env: { PATH: `${bin}:/usr/bin:/bin` } });
  const ok = (args, input) => { const r = run(args, input); assert.equal(r.status, 0, `${args[0]}: ${r.stdout}${r.stderr}`); return r.stdout; };
  return { home, data, run, ok, put: (file, text) => { fs.mkdirSync(path.dirname(path.join(data, file)), { recursive: true }); fs.writeFileSync(path.join(data, file), text); }, has: (file) => fs.existsSync(path.join(data, file)), read: (file) => fs.readFileSync(path.join(data, file), "utf8"),
    says: (what) => { try { return fs.readFileSync(path.join(data, "state/machine", what), "utf8"); } catch { return null; } }, setting: (key) => new RegExp(`^${key}=(.*)$`, "m").exec(fs.readFileSync(at(".config/void/services.env"), "utf8"))[1],
    calls: () => { const all = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""; fs.writeFileSync(log, ""); return all; } };
}
const keyOf = (m) => m.read("copies.key"), taken = (name) => path.join(tmp, `taken-${name}`), beforeOf = (m) => fs.readdirSync(m.home).filter((f) => f.startsWith("void-data.before-"));

try {
  // A world: a code needs no restart; who visited whom is not in its copy, all else is
  const world = machine("old-world", { world: true });
  assert.equal(world.ok(["invite", "Ada", "ada@example.org"]).trim(), "a-code");
  assert.match(world.calls(), /^bun .*world\/world\.mjs invite Ada ada@example\.org\n$/, "nothing starts anew");
  world.put("state/world/world-key.json", "the key"); world.put("state/kernel/log", "people, spaces, shares"); world.put("state/world/visits/1.json", "Ben was there"); world.put("state/machine/copy", "old words");
  const worldCopy = world.ok(["backup"]).split("\n")[0];
  assert.ok(world.has("state/world/visits/1.json"), "in the world itself they stay");
  const inside = fs.readFileSync(worldCopy, "latin1");
  assert.deepEqual(["the key", "people, spaces, shares", "Ben was there", "old words", "AGE-SECRET"].map((t) => inside.includes(t)), [true, true, false, false, false]);

  // A wrong key changes nothing, and a new machine becomes that world under its name, so its spaces find it
  const next = machine("new-world"), was = keyOf(world);
  next.put("state/kernel/log", "nothing yet");
  assert.match(next.run(["restore", worldCopy], "AGE-SECRET-other\n").stderr, /Nothing was changed/);
  assert.deepEqual([next.read("state/kernel/log"), next.has("world"), beforeOf(next), next.calls()], ["nothing yet", false, [], ""]);
  next.ok(["restore", worldCopy], was);
  assert.deepEqual([next.read("state/world/world-key.json"), next.read("state/kernel/log"), next.has("state/world/visits"), keyOf(next)], ["the key", "people, spaces, shares", false, "AGE-SECRET-new-world\n"]);
  assert.equal(next.setting("VOID_PUBLIC_ORIGIN"), "https://old-world.net.example.org");
  assert.match(fs.readFileSync(path.join(next.home, ".config/void/world.env"), "utf8"), /^WORLD_ADDRESS=https:\/\/old-world\.net\.example\.org$/m);
  let calls = next.calls();
  assert.match(calls, /systemctl --user disable -q arca-void-kernel arca-void-mcp\n/, "it is no space any more, also after a restart");
  assert.match(calls, /sudo timeout 20 tailscale serve --bg --yes http:\/\/127\.0\.0\.1:17777\n/);
  assert.equal(next.says("address"), null);

  // The old machine still has the name: the world says so, and takes it when that one is gone
  const late = machine("late-world");
  fs.writeFileSync(taken("old-world"), "");
  late.ok(["restore", worldCopy], was);
  assert.equal(late.setting("VOID_PUBLIC_ORIGIN"), "https://late-world.net.example.org");
  assert.match(late.says("address"), /^This world was at https:\/\/old-world\S+ and is at https:\/\/late-world\S+ now\. Its spaces look for it at the old address/);
  assert.match(late.run(["name"]).stderr, /Another machine still has that name.*Nothing was changed/);
  assert.equal(late.setting("VOID_PUBLIC_ORIGIN"), "https://late-world.net.example.org");
  fs.renameSync(taken("old-world"), taken("nobody"));
  late.ok(["name"]);
  assert.deepEqual([late.setting("VOID_PUBLIC_ORIGIN"), late.says("address")], ["https://old-world.net.example.org", null]);
  assert.match(late.run(["name"]).stderr, /already/);

  // A space at a new address tells its world so, and what was moved aside is said until its owner lets it go
  const space = machine("old-space"), home = machine("new-space");
  space.put("state/world.json", JSON.stringify({ world: "https://old-world.net.example.org", address: "https://old-space.net.example.org", secret: "s" })); space.put("state/kernel/log", "a note");
  fs.writeFileSync(taken("old-space"), "");
  home.ok(["restore", space.ok(["backup"]).split("\n")[0]], keyOf(space));
  assert.deepEqual([home.read("state/kernel/log"), JSON.parse(home.read("state/world.json"))], ["a note", { world: "https://old-world.net.example.org", address: "https://new-space.net.example.org", secret: "s" }]);
  assert.match(home.says("address"), /^This space was at .* its world learns it by itself/);
  const [before, ...more] = beforeOf(home);
  assert.equal(more.length, 0);
  assert.ok(home.says("before").includes(path.join(home.home, before)) && /not encrypted.*until the owner says/.test(home.says("before")));
  assert.ok(home.ok(["status"]).includes(before));
  fs.renameSync(path.join(home.home, before), path.join(tmp, "let-go"));
  home.ok(["status"]);
  assert.equal(home.says("before"), null);
  console.log("machine.test.mjs: all passed");
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
