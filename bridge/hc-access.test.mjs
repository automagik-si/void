/**
 * The terminals of `hc`: only the signed-in owner gets the list or a PTY, and closing one never stops
 * the program. The real bridge, with a stand-in for `hc`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-hc-"));
const bin = path.join(dir, ".local/bin"); // the bridge looks for hc here first
fs.mkdirSync(bin, { recursive: true });
const calls = path.join(dir, "calls");
const typed = path.join(dir, "typed");
const rows = {
  terminals: [
    { address: "t01", state: "live", name: "shell", labels: { purpose: "Watch the\n logs" }, cwd: "/private" },
    { address: "t02", state: "live", name: "build" },
    { address: "t03", state: "finished", name: "over" },
    { address: "t05", state: "live", name: "bash", cwd: "/private/site" },
    { address: "t06", state: "live", name: "bash", cwd: "/private/api" },
    { address: "--help", state: "live", name: "not an id" },
  ],
};
fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify(rows));
fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh
echo "$*" >> "${calls}"
case $1 in
  ls) cat "${dir}/rows.json" ;;
  attach) stty raw -echo; printf 'attached %s' "$2"; exec tee -a "${typed}" >/dev/null ;;
esac
`, { mode: 0o755 });

const session = (role, id) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
const sids = { owner: "hcowner0000000000000000000000001", guest: "hcguest0000000000000000000000001" };
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({
  [sids.owner]: session("owner", "owner"), [sids.guest]: session("collaborator", "human-guest"),
}));
const as = (who) => ({ cookie: `void_session=${sids[who]}` });

const freePort = () => { const s = Bun.serve({ port: 0, fetch: () => new Response() }); const { port } = s; s.stop(true); return port; };
const bridges = [];
async function bridge(env = {}) {
  const port = freePort();
  const here = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
    env: {
      ...process.env, HOME: dir, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port),
      VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", ...env,
    },
    stdout: "ignore", stderr: "ignore",
  });
  bridges.push(proc);
  const end = Date.now() + 10_000;
  while (!(await fetch(`${here}/health`).catch(() => null))?.ok) {
    assert.ok(Date.now() < end, "the bridge did not start");
    await Bun.sleep(50);
  }
  return here;
}

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
async function until(check, what) {
  const end = Date.now() + 5000;
  while (!check()) {
    assert.ok(Date.now() < end, what);
    await Bun.sleep(20);
  }
}
/** What a caller gets from the PTY address: whether it opened, and what it was shown. */
function pty(here, headers) {
  const ws = new WebSocket(`${here.replace("http", "ws")}/ws/hc/t01`, { headers });
  const seen = { ws, text: "", opened: false, closed: false };
  ws.binaryType = "arraybuffer";
  ws.onopen = () => (seen.opened = true);
  ws.onmessage = (ev) => (seen.text += typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data));
  ws.onclose = () => (seen.closed = true);
  return seen;
}
const attaches = () => read(calls).split("\n").filter((l) => l.startsWith("attach"));

try {
  const here = await bridge();
  const get = (route, headers = {}) => fetch(here + route, { headers });

  // An agent with a real token of its own.
  const post = (route, body) => fetch(here + route, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
  const claim = await post("/api/agent/mint-claim", { agent_id: "scout" });
  const { token } = await post("/api/agent/claim", { code: claim.code });
  assert.ok(token, JSON.stringify(claim));
  const agent = { authorization: `Bearer ${token}` };

  // The list: the running ones, by label, and nothing else about them.
  const mine = await get("/api/hc/terminals", as("owner"));
  assert.deepEqual(await mine.json(), { ok: true, terminals: [{ id: "t01", label: "Watch the logs" }, { id: "t02", label: "build" },
    { id: "t05", label: "bash · site" }, { id: "t06", label: "bash · api" }] }); // equal names: their folder tells them apart
  // The terminals are listed by that route alone, and these ways in are gone.
  assert.ok(!("hc_terminals" in (await (await get("/api/matrix/world", as("owner"))).json())));
  for (const [method, route] of [["GET", "/api/copilot/history"], ["GET", "/api/copilot/activity"], ["POST", "/api/copilot/eject"],
    ["POST", "/api/copilot/say"], ["POST", "/api/spaces"]]) {
    assert.equal((await fetch(here + route, { method, headers: as("owner"), body: method === "POST" ? "{}" : undefined })).status, 404, `${method} ${route}`);
  }

  // Nobody else gets it, by either way.
  for (const [who, headers, status] of [["guest", as("guest"), 403], ["agent", agent, 401], ["no login", {}, 401]]) {
    const res = await get("/api/hc/terminals", headers);
    assert.equal(res.status, status, who);
    assert.doesNotMatch(await res.text(), /t01|Watch/, who);
    assert.doesNotMatch(await (await get("/api/matrix/world", headers)).text(), /t01|Watch/, who);
  }

  // Nor a PTY: `hc attach` is never run for them.
  for (const [who, headers, status] of [["guest", as("guest"), 403], ["agent", agent, 401], ["no login", {}, 401]]) {
    assert.equal((await get("/ws/hc/t01", headers)).status, status, who);
    const p = pty(here, headers);
    await until(() => p.closed, `${who} was not refused`);
    assert.deepEqual([p.opened, p.text], [false, ""], who);
  }
  assert.deepEqual(attaches(), []);

  // The owner opens one. Closing the tab sends the detach key; the program is never stopped.
  const open = pty(here, as("owner"));
  await until(() => open.text.includes("attached t01"), "the owner did not get the PTY");
  open.ws.send("hello");
  await until(() => read(typed) === "hello", "what was typed did not arrive");
  open.ws.close();
  await until(() => read(typed) === "hello\x1c", "it was not detached");

  // Signing out closes an open terminal the same way.
  fs.rmSync(typed);
  const last = pty(here, as("owner"));
  await until(() => last.text.includes("attached t01"), "the owner did not get the PTY again");
  await fetch(`${here}/auth/logout`, { method: "POST", headers: as("owner"), redirect: "manual" });
  await until(() => last.closed && read(typed) === "\x1c", "signing out did not detach it");
  assert.equal((await get("/api/hc/terminals", as("owner"))).status, 401);
  // `events` only listens: it is how the copilot and the owner hear of an agent that waits (hc-live.mjs).
  assert.deepEqual(read(calls).split("\n").filter((l) => l && !/^(ls --json|events --json|attach t01)$/.test(l)), [], "nothing but listing, listening and attaching");

  // A practice world has neither, whoever asks.
  const kernel = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ mode: "practice" }, { headers: { "Void-Guarded": "1" } }) });
  const logins = path.join(dir, "logins.json"), secret = path.join(dir, "secret");
  fs.writeFileSync(secret, "s");
  const login = "practice-login-0000000000000000000001";
  fs.writeFileSync(logins, JSON.stringify({ [login]: "ada" }));
  fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ [sids.owner]: session("owner", "owner") }));
  try {
    const practice = await bridge({ VOID_PRACTICE: "1", VOID_PRACTICE_LOGINS_FILE: logins, VOID_KERNEL_URL: kernel.url.origin, VOID_KERNEL_TOKEN_FILE: secret });
    for (const headers of [as("owner"), { authorization: `Bearer ${login}` }, {}]) {
      for (const route of ["/api/hc/terminals", "/api/matrix/world", "/ws/hc/t01"]) {
        assert.equal((await fetch(practice + route, { headers })).status, 404, route);
      }
      const p = pty(practice, headers);
      await until(() => p.closed, "practice did not refuse");
      assert.equal(p.opened, false);
    }
  } finally {
    kernel.stop(true);
  }
  assert.equal(attaches().length, 2, "only the owner's two");

  console.log("hc-access.test.mjs: all passed");
} finally {
  for (const proc of bridges) proc.kill();
  await Promise.all(bridges.map((p) => p.exited));
  fs.rmSync(dir, { recursive: true, force: true });
}
