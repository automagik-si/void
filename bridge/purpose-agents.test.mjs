// Codex as a purpose's agent: found, refused, what it is given, its walls, its way out and its log.
// Neither Codex nor a microVM is needed: small programs stand in for them, and what they are given is looked at.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createCopier } from "./codex-run.mjs";
import { createProxy } from "./purpose-net.mjs";
import { createPurposeHost } from "./purpose-terminal.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "void-agents-")));
const home = path.join(root, "home");
const bin = path.join(root, "bin");
const write = (file, text, mode = 0o644) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); return file; };
const everything = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "utf8")).join("\n");
const systemPath = process.env.PATH;

try {
  const jwt = (exp) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(exp / 1000) })).toString("base64url")}.s`;
  const auth = path.join(home, ".codex", "auth.json");
  const signIn = (exp = Date.now() + 3600_000) => write(auth, JSON.stringify({
    auth_mode: "chatgpt", OPENAI_API_KEY: "API-KEY-SECRET", last_refresh: "2020-01-01T00:00:00Z",
    tokens: { id_token: "ID", access_token: jwt(exp), refresh_token: "REFRESH-SECRET", account_id: "acc" },
  }));
  const env = { PATH: bin };
  const host = createPurposeHost({ env: { ...env, VOID_VM_DIR: path.join(root, "no-vm") }, home });

  // 1. Refused with the reason: not installed, not usable, not signed in, an API key, an old sign-in
  assert.match(host.refuse("codex"), /^Codex is not installed/);
  assert.match(host.refuse("claude"), /^Claude Code is not installed/);
  const pkg = path.join(root, "lib", "@openai", "codex");
  write(path.join(pkg, "bin", "codex.js"), "#!/usr/bin/env node\n", 0o755);
  fs.mkdirSync(bin);
  fs.symlinkSync(path.join(pkg, "bin", "codex.js"), path.join(bin, "codex"));
  assert.match(host.refuse("codex"), /in a way Void cannot use/);
  const [cpu, triple] = process.arch === "arm64" ? ["arm64", "aarch64-unknown-linux-musl"] : ["x64", "x86_64-unknown-linux-musl"];
  const bundle = path.join(root, "lib", "@openai", `codex-linux-${cpu}`, "vendor", triple);
  const program = write(path.join(bundle, "codex", "codex"), "\x7fELF", 0o755);
  assert.match(host.refuse("codex"), /not signed in.*codex login/);
  write(auth, JSON.stringify({ OPENAI_API_KEY: "API-KEY-SECRET" }));
  assert.match(host.refuse("codex"), /API key/);
  write(auth, "null");
  assert.match(host.refuse("codex"), /not signed in/);
  signIn(Date.now() - 1000);
  assert.match(host.refuse("codex"), /Codex's sign-in on this computer has expired/);
  signIn();
  assert.equal(host.refuse("codex"), null);
  assert.match(host.refuse("claude"), /not installed/, "one says nothing about the other");
  write(path.join(bin, "claude"), "", 0o755);
  assert.match(host.refuse("claude"), /not signed in.*claude auth login/);

  // hc writes down what it is asked to run
  write(path.join(bin, "hc"), `#!/bin/sh\ncase $1 in\n  get) exit 1 ;;\n  run) printf '%s\\n' "$@" > "${root}/argv"; echo '{"address":"t9"}' ;;\nesac\n`, 0o755);
  const purpose = (id) => {
    const runDir = path.join(root, `${id}.run`);
    const copy = path.join(root, id);
    write(path.join(runDir, "brief.md"), "THE BRIEF");
    fs.mkdirSync(copy);
    execFileSync("git", ["init", "-q", copy], { env: { ...process.env, PATH: systemPath } });
    return { id, agent: "codex", repoRoot: path.join(root, "project"), copy, runDir, logPath: path.join(runDir, "hooks.jsonl"), briefPath: path.join(runDir, "brief.md"), logOffset: 0, termName: `t-${id}`, label: "x" };
  };
  const launch = async (h, p) => {
    fs.rmSync(path.join(root, "argv"), { force: true });
    const none = () => {};
    const t = h.terminal(p, { onRecord: none, onSession: none, onStatus: none, onOpen: none, onGone: none });
    const opening = t.open({ prompt: "--yolo", fresh: true });
    for (const end = Date.now() + 5000; !fs.existsSync(path.join(root, "argv")) && Date.now() < end; ) await Bun.sleep(20);
    await Bun.sleep(50);
    t.close();
    await opening;
    return fs.readFileSync(path.join(root, "argv"), "utf8").trim().split("\n");
  };
  const checkGiven = (dir) => {
    const given = JSON.parse(fs.readFileSync(path.join(dir, "auth.json"), "utf8"));
    assert.deepEqual([given.tokens.refresh_token, given.OPENAI_API_KEY, given.tokens.account_id], ["", null, "acc"]);
    assert.ok(Date.now() - Date.parse(given.last_refresh) < 60_000);
    assert.equal(fs.statSync(path.join(dir, "auth.json")).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), "THE BRIEF");
    return Bun.TOML.parse(fs.readFileSync(path.join(dir, "config.toml"), "utf8"));
  };

  // 2. In the jail: its own program and way out, no refresh token, nothing asked, no web, none of the person's apps
  {
    const p = { ...purpose("jailed"), model: "gpt-x" };
    await host.prepare(p);
    const config = path.join(p.runDir, "config");
    const toml = checkGiven(config);
    assert.deepEqual([toml.approval_policy, toml.web_search, toml.features.apps, toml.projects[p.copy].trust_level], ["never", "disabled", false, "trusted"]);
    signIn(Date.now() - 1000); // what is running is picked up again whatever the sign-in says
    const argv = await launch(host, p);
    signIn();
    const net = argv.indexOf(path.join(import.meta.dirname, "purpose-net.mjs"));
    assert.deepEqual(argv.slice(net + 1, net + 4), ["out", "codex", "bwrap"]);
    assert.deepEqual(argv.slice(-6), [program, "--no-daemon", "--model", "gpt-x", "--", "--yolo"]);
    assert.deepEqual(argv.slice(-8, -6), [p.logPath, path.join(p.runDir, "settings.json")]);
    assert.ok(argv.includes(bundle) && argv.includes("--unshare-net"));
    assert.equal(argv[argv.indexOf("CODEX_HOME") + 1], config);
    assert.equal(argv[argv.indexOf(path.join(home, ".codex")) - 1], "--tmpfs", "the person's Codex folder is hidden");
    signIn(Date.now() + 7200_000);
    await host.signIn(p);
    assert.equal(JSON.parse(fs.readFileSync(path.join(config, "auth.json"), "utf8")).tokens.access_token, JSON.parse(fs.readFileSync(auth, "utf8")).tokens.access_token, "a renewed sign-in is passed on");
    checkGiven(config);
    assert.doesNotMatch(everything(p.runDir) + argv.join(), /REFRESH-SECRET|API-KEY-SECRET/);
  }

  // 3. In a microVM: the same, on its own disk. The disk tools here only copy folders
  {
    const vmDir = path.join(root, "vm");
    for (const f of ["firecracker", "vmlinux", "base.sqfs"]) write(path.join(vmDir, f), "");
    write(path.join(bin, "mksquashfs"), '#!/bin/sh\ncp -r "$1" "$2"\n', 0o755);
    write(path.join(bin, "mkfs.ext4"), '#!/bin/sh\nwhile [ "$1" != -d ]; do shift; done\ncp -r "$2" "$3"\n', 0o755);
    process.env.PATH = `${bin}:${systemPath}`;
    const access = fs.accessSync;
    fs.accessSync = (f, mode) => (f === "/dev/kvm" ? undefined : access(f, mode));
    try {
      const h = createPurposeHost({ env: { PATH: `${bin}:${systemPath}`, VOID_VM_DIR: vmDir }, home });
      const p = purpose("machine");
      await h.prepare(p);
      const machine = () => JSON.parse(fs.readFileSync(path.join(p.copy, "machine.json"), "utf8"));
      const [tools, disk] = machine().disks;
      assert.equal(machine().agent, "codex", "its proxy opens Codex's hosts");
      assert.equal(checkGiven(path.join(disk, "home", ".codex")).projects["/data/work"].trust_level, "trusted");
      assert.ok(fs.existsSync(path.join(tools, "codex", "codex", "codex")) && fs.existsSync(path.join(tools, "codex-run.mjs")) && !fs.existsSync(path.join(tools, "claude")));
      const argv = await launch(h, p);
      assert.deepEqual(argv.slice(-3), ["run", p.copy, path.join(p.runDir, "settings.json")]);
      assert.deepEqual(machine().program.argv, ["/opt/void/bun", "/opt/void/codex-run.mjs", "/data/home/hooks.jsonl", "/data/home/settings.json", "/opt/void/codex/codex/codex", "--no-daemon", "--", "--yolo"]);
      assert.equal(machine().program.env.CODEX_HOME, "/data/home/.codex");
      assert.doesNotMatch(everything(p.copy) + everything(p.runDir), /REFRESH-SECRET|API-KEY-SECRET/);

      write(path.join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "A", refreshToken: "REFRESH-SECRET", expiresAt: Date.now() + 3600_000 } }));
      const c = { ...purpose("claude-machine"), agent: "claude", model: "claude-sonnet-5-6" };
      await h.prepare(c);
      await launch(h, c);
      const m = JSON.parse(fs.readFileSync(path.join(c.copy, "machine.json"), "utf8"));
      assert.deepEqual([m.agent, m.program.argv[0], m.program.env.CLAUDE_CONFIG_DIR], ["claude", "/opt/void/claude", "/data/home/.claude"]);
      assert.deepEqual(m.program.argv.slice(1, 3), ["--model", "claude-sonnet-5-6"]);
      assert.ok(fs.existsSync(path.join(m.disks[0], "claude")) && !fs.existsSync(path.join(m.disks[0], "codex")));
      assert.doesNotMatch(everything(c.copy), /REFRESH-SECRET/);
    } finally { fs.accessSync = access; process.env.PATH = systemPath; }
  }

  // 4. The way out: each agent to its own model only, and Codex not to where a sign-in is renewed
  {
    const ask = async (agent, to) => {
      const proxy = createProxy({ agent, connect: (_port, _host, then) => { const c = new net.Socket(); setTimeout(() => { then(); c.destroy(); client.end(); }, 5); return c; } });
      await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
      let got = "";
      const client = net.connect(proxy.address().port, "127.0.0.1", () => client.write(`CONNECT ${to} HTTP/1.1\r\n\r\n`));
      client.on("data", (d) => (got += d));
      await new Promise((r) => client.on("close", r));
      proxy.close();
      return /^HTTP\/1\.1 (\d+)/.exec(got)?.[1];
    };
    assert.equal(await ask("codex", "chatgpt.com:443"), "200");
    for (const to of ["chatgpt.com:80", "auth.openai.com:443", "api.openai.com:443", "evil-chatgpt.com:443", "chatgpt.com.evil.net:443", "api.anthropic.com:443"]) assert.equal(await ask("codex", to), "403", to);
    assert.equal(await ask("claude", "api.anthropic.com:443"), "200");
    assert.equal(await ask("claude", "chatgpt.com:443"), "403");
    assert.throws(() => createProxy({ agent: "constructor" }), /no hosts/);
  }

  // 5. Its log comes out whole: half a line waits for its end, and a helper agent's log stays inside
  {
    const sessions = path.join(root, "sessions");
    const log = path.join(root, "copied");
    const copy = createCopier(sessions, log);
    copy(); // nothing there yet
    const file = write(path.join(sessions, "2030", "01", "01", "rollout-a.jsonl"), '{"type":"session_meta","payload":{"id":"s1"}}\n{"type":"event');
    write(path.join(sessions, "2030", "01", "01", "rollout-b.jsonl"), '{"type":"session_meta","payload":{"id":"s2","source":{"subagent":"review"}}}\n{"type":"helper"}\n');
    copy();
    fs.appendFileSync(file, '_msg","payload":{"text":"é"}}\n');
    copy();
    copy();
    assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse), [
      { hook_event_name: "SessionStart", session_id: "s1" }, { type: "session_meta", payload: { id: "s1" } }, { type: "event_msg", payload: { text: "é" } },
    ]);

    const codexHome = path.join(root, "codex-home");
    const out = path.join(root, "out");
    const fake = write(path.join(root, "fake-codex"), '#!/bin/sh\nmkdir -p "$CODEX_HOME/sessions/1"\nprintf \'{"payload":{"id":"s3"}}\\n{"args":"%s"}\\n\' "$*" > "$CODEX_HOME/sessions/1/rollout-c.jsonl"\nexit 3\n', 0o755);
    const child = spawn(process.execPath, [path.join(import.meta.dirname, "codex-run.mjs"), out, "mark", fake, "--no-daemon", "--", "go"], { env: { ...process.env, CODEX_HOME: codexHome }, stdio: "inherit" });
    assert.equal(await new Promise((r) => child.on("exit", r)), 3, "it ends as Codex ends");
    assert.match(fs.readFileSync(out, "utf8"), /"args":"--no-daemon -- go"/, "its last lines are not lost");
  }

  console.log("purpose-agents.test.mjs: all 5 suites passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
