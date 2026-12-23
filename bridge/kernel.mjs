/**
 * The one way from this bridge to its world. Every request shows the world's secret: a file the kernel makes at its first
 * start, which only this account can read (kernel/src/secret.rs). It is read when it is needed, because the kernel may
 * start later, and it goes nowhere but into that header.
 *
 * A kernel from before that rule gets nothing from this bridge: what fails says so, here and in the log.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const GUARDED = "void-guarded"; // on every answer of a kernel that asks for the secret
const TOO_OLD = "This world's kernel is older than the bridge, so the bridge does not use it. Build the kernel and restart it (arca-void-kernel).";

export function createKernel({ url, tokenFile, fetch: ask = fetch, log = console.error }) {
  let token = "", sure = false; // sure: this kernel has said that it asks for the secret
  const said = new Set();
  const noSecret = `The bridge has no secret for this world: ${tokenFile} cannot be read. The kernel makes it when it starts; VOID_KERNEL_TOKEN_FILE says where it is.`;
  const wrong = `This world does not take the secret in ${tokenFile}. VOID_KERNEL_TOKEN_FILE must name the file of the kernel at ${url}.`;
  function refusal(error, message) {
    if (!said.has(message)) { said.add(message); log(`[void-bridge] ${message}`); }
    return { ok: false, error, message };
  }
  const read = () => { try { return fs.readFileSync(tokenFile, "utf8").trim(); } catch { return ""; } };
  const refuse = (error, message) => Response.json(refusal(error, message), { status: 503 });

  /** `fetch` for an address of this world. What cannot be asked is answered with 503 and one clear sentence. */
  async function go(address, init = {}) {
    if (new URL(address).origin !== new URL(url).origin) throw new Error("not an address of this world");
    try {
      if (!sure) {
        const there = await ask(`${url}/health`, { signal: init.signal });
        await there.body?.cancel();
        if (!there.headers.has(GUARDED)) return refuse("kernel_too_old", TOO_OLD);
        sure = true;
      }
      for (let again = false; ; again = true) {
        token ||= read();
        if (!token) return refuse("no_kernel_secret", noSecret);
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${token}`);
        const out = await ask(address, { ...init, headers, redirect: "error" });
        if (!out.headers.has(GUARDED)) { sure = false; return refuse("kernel_too_old", TOO_OLD); }
        if (out.status !== 401) { said.clear(); return out; }
        await out.body?.cancel();
        token = "";
        if (again) return refuse("wrong_kernel_secret", wrong); // it was read anew, and still is not the one
      }
    } catch (err) {
      sure = false; // another kernel may stand there next
      throw err;
    }
  }

  /** The same, waited for: a script in the world gets its answer at once. */
  function now(endpoint, payload, again = false) {
    token ||= read();
    if (!token) return refusal("no_kernel_secret", noSecret);
    // The secret goes in by the input, where no list of running programs shows it.
    const args = ["-sS", "-i", "--max-time", "0.8", "-H", "@-", `${url}${endpoint}`, ...(payload === undefined ? [] : ["-X", "POST", "-H", "Content-Type: application/json", "-d", JSON.stringify(payload || {})])];
    try {
      const r = spawnSync("curl", args, { encoding: "utf8", timeout: 1200, input: `Authorization: Bearer ${token}\n` });
      const end = r.stdout?.indexOf("\r\n\r\n") ?? -1;
      if (r.status === 0 && end > 0) {
        const head = r.stdout.slice(0, end), status = Number(head.split(" ")[1]);
        if (!new RegExp(`^${GUARDED}:`, "im").test(head)) return refusal("kernel_too_old", TOO_OLD);
        if (status === 401) { token = ""; return again ? refusal("wrong_kernel_secret", wrong) : now(endpoint, payload, true); }
        return JSON.parse(r.stdout.slice(end + 4));
      }
    } catch {}
    return { ok: false, error: "void_kernel_server_offline" };
  }
  return { fetch: go, now };
}
