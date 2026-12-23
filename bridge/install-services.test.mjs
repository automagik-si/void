// scripts/install-services.sh, with a stand-in systemctl and a HOME of its own: no real unit is read or touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "void-services-")));
try {
  const home = path.join(tmp, "home");
  const repo = path.join(tmp, "my repo");
  const bin = path.join(tmp, "bin");
  const stub = path.join(tmp, "stub");
  const unitDir = path.join(home, ".config/systemd/user");
  const settings = path.join(home, ".config/void/services.env");
  for (const d of [home, bin, stub, path.join(repo, "scripts"), path.join(repo, "bridge"), path.join(repo, "kernel/target/release")]) fs.mkdirSync(d, { recursive: true });

  const exe = (file, body) => fs.writeFileSync(file, body, { mode: 0o755 });
  const script = path.join(repo, "scripts/install-services.sh");
  fs.copyFileSync(path.join(import.meta.dirname, "../scripts/install-services.sh"), script);
  const kernel = path.join(repo, "kernel/target/release/void-kernel");
  exe(kernel, "#!/bin/sh\n");
  fs.writeFileSync(path.join(repo, "bridge/void-bridge.mjs"), "");
  exe(path.join(bin, "bun"), "#!/bin/sh\n");
  exe(path.join(bin, "systemctl"), `#!/bin/sh
echo "$*" >> "$STUB/log"
case "$2" in
  show) if [ -f "$STUB/$3.transient" ]; then echo Transient=yes; else echo Transient=no; fi ;;
  is-active) [ -f "$STUB/$4.active" ] ;;
  enable) shift 3; for u in "$@"; do : > "$STUB/$u.active"; done ;;
esac
`);
  exe(path.join(bin, "loginctl"), '#!/bin/sh\ncat "$STUB/linger"\n');
  fs.writeFileSync(path.join(stub, "linger"), "no\n");

  const run = (...args) => spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { HOME: home, STUB: stub, PATH: `${bin}:/usr/bin:/bin`, GIT_CEILING_DIRECTORIES: tmp },
  });
  const ok = (r) => (assert.equal(r.status, 0, r.stderr), r);
  const refused = (r, why) => { assert.notEqual(r.status, 0, r.stdout); assert.match(r.stderr, why); return r; };
  const calls = () => { try { return fs.readFileSync(path.join(stub, "log"), "utf8").trim().split("\n"); } catch { return []; } };
  const forget = () => fs.rmSync(path.join(stub, "log"), { force: true });
  const unit = (name) => path.join(unitDir, `${name}.service`);
  const read = (name) => fs.readFileSync(unit(name), "utf8");
  const write = (text) => { fs.mkdirSync(path.dirname(settings), { recursive: true }); fs.writeFileSync(settings, text, { mode: 0o600 }); fs.chmodSync(settings, 0o600); };
  const nothingDone = () => { assert.equal(fs.existsSync(unitDir), false); assert.deepEqual(calls(), []); };

  // Missing settings: an example on stdout, and the example itself is accepted.
  const missing = refused(run(), /is missing.*chmod 600/);
  assert.match(missing.stdout, /^KERNEL_STATE_DIR=/m);
  assert.equal(fs.existsSync(settings), false);
  nothingDone();
  write(missing.stdout);
  ok(run("--dry-run"));

  // Settings others can read, or that would start an empty world, are refused.
  fs.chmodSync(settings, 0o644);
  refused(run(), /chmod 600/);
  write("KERNEL_STATE_DIR=/s\n");
  refused(run(), /needs KERNEL_NODE_ID/);
  write(`${missing.stdout}KERNEL_STAEDY=x\n`);
  refused(run(), /no setting KERNEL_STAEDY/);
  write(`${missing.stdout}just words\n`);
  refused(run(), /is not KEY=value/);
  nothingDone();

  // Values with spaces and with what a unit file would read differently. No REPO: the checkout that holds the script.
  const odd = 'a "quoted" 100% %h $HOME back\\slash';
  const good = [
    "# comment",
    `KERNEL_STATE_DIR=${tmp}/kernel state`,
    "KERNEL_PORT=7801",
    "KERNEL_NODE_ID=home",
    'KERNEL_NAME="My own Void"',
    "KERNEL_STEWARD=owner",
    `export VOID_STATE_DIR='${tmp}/void state'`,
    `VOID_ASSISTED_LABEL=${odd}`,
    `VOID_OWNER_NAME=50%h`,
    "",
  ].join("\n");
  write(good);

  const dry = ok(run("--dry-run")).stdout;
  assert.match(dry, /arca-void-kernel\.service[\s\S]*arca-void-mcp\.service/);
  nothingDone();

  // First install.
  const first = ok(run()).stdout;
  assert.match(first, /Lingering is off.*loginctl enable-linger/);
  const k = read("arca-void-kernel");
  const b = read("arca-void-mcp");
  for (const name of ["arca-void-kernel", "arca-void-mcp"]) {
    assert.equal(fs.statSync(unit(name)).mode & 0o777, 0o600);
    assert.ok(dry.includes(read(name)), "the dry run shows what is written");
    for (const line of ["Restart=on-failure", "StartLimitBurst=5", "StartLimitIntervalSec=5min", "WantedBy=default.target"]) assert.ok(read(name).split("\n").includes(line), line);
  }
  assert.ok(k.includes(`ExecStart=:"${kernel}" serve --state-dir "${tmp}/kernel state" --port 7801 --node-id "home" --name "My own Void" --steward "owner"`), k);
  assert.ok(b.includes(`ExecStart=:"${bin}/bun" "${repo}/bridge/void-bridge.mjs"`), b);
  assert.match(b, /^After=arca-void-kernel\.service$/m);
  assert.match(b, /^Wants=arca-void-kernel\.service$/m);
  assert.doesNotMatch(b, /^(Requires|BindsTo)=/m);
  // A lone % would be read as a specifier: %h is the home folder.
  for (const text of [k, b]) assert.doesNotMatch(text.replace(/%%/g, ""), /%/);
  // Read the environment back the way systemd does: unquote, then %% is %.
  const env = Object.fromEntries([...b.matchAll(/^Environment="(.*)"$/gm)].map(([, s]) => {
    const text = s.replace(/\\(.)/g, "$1").replace(/%%/g, "%");
    return [text.slice(0, text.indexOf("=")), text.slice(text.indexOf("=") + 1)];
  }));
  assert.equal(env.VOID_ASSISTED_LABEL, odd);
  assert.equal(env.VOID_STATE_DIR, `${tmp}/void state`);
  assert.equal(env.VOID_HOST, "127.0.0.1");
  assert.equal(env.VOID_KERNEL_URL, "http://127.0.0.1:7801");
  assert.equal(env.VOID_KERNEL_TOKEN_FILE, `${tmp}/kernel state/void-kernel.token`);
  assert.ok(env.PATH.startsWith(`${bin}:`));
  assert.deepEqual(Object.keys(env).filter((key) => key.startsWith("KERNEL_")), []);
  assert.ok(calls().includes("--user daemon-reload"));
  assert.ok(calls().includes("--user enable --now arca-void-kernel.service arca-void-mcp.service"));

  // systemd itself reads both units, where it is here and can run without a session.
  const verify = spawnSync("systemd-analyze", ["--user", "verify", unit("arca-void-kernel"), unit("arca-void-mcp")], {
    encoding: "utf8",
    env: { HOME: home, XDG_RUNTIME_DIR: stub, PATH: "/usr/bin:/bin" },
  });
  if (verify.error || /Failed to (initialize|connect|create)/i.test(verify.stderr)) console.log("skipped: systemd-analyze cannot run here");
  else {
    assert.equal(verify.status, 0, verify.stderr);
    assert.doesNotMatch(verify.stderr, /arca-void/);
  }

  // Second install: the same files, nothing stopped or restarted.
  forget();
  const second = ok(run()).stdout;
  assert.equal(second.match(/^unchanged:/gm).length, 2);
  assert.doesNotMatch(second, /old settings/);
  assert.equal(read("arca-void-mcp"), b);
  assert.deepEqual(calls().filter((c) => / (stop|restart|start) /.test(c)), []);

  // A change while they run: written, and the person is told what to restart.
  write(`${good}VOID_PORT=7802\n`);
  fs.writeFileSync(path.join(stub, "linger"), "yes\n");
  const changed = ok(run()).stdout;
  assert.match(changed, /old settings: systemctl --user restart arca-void-mcp\.service$/m);
  assert.doesNotMatch(changed, /Lingering/);
  assert.deepEqual(calls().filter((c) => / (stop|restart) /.test(c)), []);
  assert.deepEqual(fs.readdirSync(unitDir).sort(), ["arca-void-kernel.service", "arca-void-mcp.service"]);

  // A transient unit of either name: nothing changes, and the steps are there.
  const before = [read("arca-void-kernel"), read("arca-void-mcp")];
  write(`${good}VOID_PORT=7803\n`);
  fs.writeFileSync(path.join(stub, "arca-void-mcp.service.transient"), "");
  forget();
  const held = refused(run(), /Nothing was changed/);
  assert.match(held.stderr, /systemctl --user stop arca-void-mcp\.service\n/);
  assert.match(held.stderr, /install-services\.sh --dry-run/);
  assert.match(held.stderr, /tr '\\0' '\\n' < \/proc\/\$\(systemctl/);
  assert.deepEqual([read("arca-void-kernel"), read("arca-void-mcp")], before);
  assert.deepEqual(calls().filter((c) => !c.startsWith("--user show ")), []);
  fs.rmSync(path.join(stub, "arca-void-mcp.service.transient"));

  // A unit somebody else wrote is left alone, and so is its neighbour.
  fs.writeFileSync(unit("arca-void-mcp"), "[Service]\nExecStart=/bin/true\n");
  refused(run(), /was not written by this script/);
  assert.equal(read("arca-void-kernel"), before[0]);
  assert.equal(read("arca-void-mcp"), "[Service]\nExecStart=/bin/true\n");

  // No kernel build: said, with the command, and nothing written.
  fs.rmSync(unitDir, { recursive: true });
  fs.rmSync(kernel);
  refused(run(), /cargo build --release/);
  assert.equal(fs.existsSync(unitDir), false);

  console.log("install-services: ok");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
