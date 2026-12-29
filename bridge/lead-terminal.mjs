/**
 * The program of a lead, in an `hc` terminal that Void starts itself, on this computer or on a paired one. When, and what it means for
 * the lead, is in overseers.mjs.
 *
 * What the program may do without asking is the owner's own setup on that computer, unless the copilot said mode "auto" at the start: then it
 * does by itself what its program holds for harmless, and asks for the rest. Nothing else about permissions can come through here.
 * Only Void's own two tools are allowed beforehand. The pass goes there through a pipe into a file that only its user can read, so it
 * stands in no list of processes.
 */
import { shellsAfter } from "./at-work.mjs";

const OURS = ["void_talk", "void_project"];
/** The header of a pass, out of its file, for a program that has to call Void from its shell. */
const HEADER = (file) => `sed -n 's/.*"\\(Bearer [^"]*\\)".*/Authorization: \\1/p' '${file}'`;

/**
 * What Void can start as a lead. `shell`: it cannot be given Void's tools for one session alone, so it calls them from its shell. `efforts`: the
 * words its program has for that. `auto`: how it is told to do harmless steps by itself and to ask for the rest. Codex has no such thing: its
 * --approve-for-me gives every question to another program, and none to the owner.
 */
export const LEADS = {
  claude: {
    binary: "claude", efforts: ["low", "medium", "high", "xhigh", "max"], auto: ["--permission-mode", "auto"],
    // The two lists take all that follows them, so neither may stand last.
    argv: ({ pass, model, effort, mode, session, words }) => ["claude", "--mcp-config", pass, "--allowedTools", ...OURS.map((t) => `mcp__void__${t}`), ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...autoOf("claude", mode), "--session-id", session, words],
  },
  codex: {
    binary: "codex", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    argv: ({ pass, at, model, effort, words }) => ["sh", "-c", `VOID_PASS=$(sed -n 's/.*Bearer \\([^"]*\\)".*/\\1/p' "$0"); export VOID_PASS; exec codex "$@"`, pass, "--no-daemon",
      "-c", `mcp_servers.void.url=${JSON.stringify(`${at}/mcp`)}`, "-c", 'mcp_servers.void.bearer_token_env_var="VOID_PASS"', "-c", 'mcp_servers.void.default_tools_approval_mode="approve"', ...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []), words],
  },
  antigravity: {
    binary: "agy", shell: true, efforts: ["none", "low", "medium", "high", "xhigh", "max"], auto: ["--mode", "auto"],
    argv: ({ model, effort, mode, words }) => ["agy", "--no-server", ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...autoOf("antigravity", mode), "-i", words],
  },
};
const autoOf = (agent, mode) => (mode === "auto" ? LEADS[agent].auto : []);
const NAMES = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };
/** What is wrong with how a lead is to run, as [error, sentence], or null. Only these words ever reach a command line. */
export function wrongWith(agent, { model, effort, mode }) {
  const { efforts, auto } = LEADS[agent], name = NAMES[agent];
  if (mode !== undefined && mode !== "auto") return ["bad_mode", `mode is "auto", or it is left out, and then your human's own setup decides. Void starts no lead that skips the permission questions, and has no other mode.`];
  if (mode && !auto) return ["bad_mode", `${name} has nothing that does harmless steps by itself and asks your human for the rest. Leave mode out: your human's own setup decides then.`];
  if (model !== undefined && (typeof model !== "string" || !/^[A-Za-z0-9][\w.:/[\]-]{0,60}$/.test(model))) return ["bad_model", "model is the name of one model."];
  if (effort !== undefined && !efforts.includes(effort)) return ["bad_effort", `effort for ${name} is ${efforts.join(", ")}.`];
  return null;
}
/** How a lead runs, for people. `seat`: { model, effort, mode }. */
export const howOf = ({ model, effort, mode }) => [
  mode === "auto" ? "It works by itself on harmless steps, asks for the rest." : "What it does without asking is the owner's own setup on its computer.",
  [model && `Model ${model}`, effort && `effort ${effort}`].filter(Boolean).join(", ").replace(/^e/, "E").replace(/(.)$/, "$1."),
].filter(Boolean).join(" ");

/** What a session writes for the one after it. It is said wherever a handover is asked for. */
export const HANDOVER_FORM = `At most 120 lines, plain words, in this order: 1. Purpose: the one sentence. 2. What is live now, each with the command or page that shows it. 3. Open work: its state, the exact commit or number, the very next step, who waits for whom. 4. What the owner decided and still holds: their words, the date, where they stand; and what they did NOT decide. 5. Traps: what went wrong, and how not to repeat it. 6. What still runs in the background, and what becomes of it when this session ends: finish or hand over each one, leave none without an owner. 7. Files worth reading, and those that are out of date. No secrets, no customers' names. Check each statement now, and write "not checked" where you did not.`;

/** How a program without the tools calls them. */
export const byShell = ({ pass, at }) => `You have void_project and void_talk from your shell. For example, your cards: ${HEADER(pass)} | curl -fsS ${at}/mcp -H @- -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"void_project","arguments":{"op":"cards"}}}'  Method tools/list says all they can do.`;

// $1 the folder, $2 the program, $3 the name of the pass, which comes through the pipe. Its first line says what came of it.
const PREPARE = `f=$1; case $f in "~") f=$HOME;; "~/"*) f=$HOME/\${f#??};; esac
cd "$f" 2>/dev/null || { echo no_folder; exit 0; }
command -v "$2" >/dev/null || { echo no_program; exit 0; }
umask 077; mkdir -p "$HOME/.config/void" && cat > "$HOME/.config/void/$3" && chmod 600 "$HOME/.config/void/$3" && printf 'ok\\n%s\\n%s\\n' "$(pwd)" "$HOME/.config/void/$3"`;
const WRONG = {
  no_folder: (o) => `There is no folder ${o.folder} on ${o.computer ?? "this computer"}.`,
  no_program: (o) => `${LEADS[o.agent].binary} is not installed on ${o.computer ?? "this computer"}.`,
};

export function createLeadTerminals({ hc }) {
  const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
  /** How a terminal is: what `hc` says of it, `{ gone: true }`, or null when nobody can say. By its address, or its name on its computer. */
  async function look(address) {
    const r = await hc(["get", address, "--json"]);
    if (!r.ok) return r.kind === "not_found" ? { gone: true } : null;
    const t = parse(r.out);
    if (t?.state !== "live") return t && { gone: true };
    const opened = await openedBy(t.address);
    return opened === null ? null : { ...t, opened };
  }
  /** How many terminals it opened itself that would end with it, or null when nobody can say. */
  async function openedBy(address) {
    const all = parse((await hc(["ls", "--json"])).out)?.terminals;
    if (!all) return null;
    let n = 0;
    for (const t of all) {
      const beside = t.address.includes("/") ? `${t.address.split("/")[0]}/${t.parent}` : t.parent; // how one on its own computer names its parent
      if (!t.parent || t.state !== "live" || ![t.parent, beside].includes(address)) continue;
      if (parse((await hc(["get", t.address, "--json"])).out)?.die_with_parent !== false) n++;
    }
    return n;
  }
  const working = (t) => Object.values(t.records ?? {}).filter((r) => r?.state === "working").length;
  return {
    look,
    /** How many things run beneath it after its turn, helpers, commands and terminals that would end with it, as far as `hc` knows. */
    beneath: (t) => (t ? Math.max(shellsAfter(t), working(t)) + (t.opened ?? 0) : 0),
    /** Its turn is over, nothing runs beneath it, and nobody is asked anything there. */
    rests(t) { return ["done", "idle"].includes(t?.status?.state) && !working(t); },
    /** It can be closed: it rests, and nothing would end with it. */
    isFree(t) { return this.rests(t) && !this.beneath(t); },
    /** Puts the pass there: { ok, folder, pass }, the whole paths on that computer, or what is wrong. `o`: { agent, computer, folder }. */
    async prepare(o, name, pass) {
      const r = await hc(["exec", "-i", ...(o.computer ? [`--on=${o.computer}`] : []), "--timeout=20", "--", "sh", "-c", PREPARE, "sh", o.folder, LEADS[o.agent].binary, name], 30_000, JSON.stringify(pass));
      const [said, folder, file] = String(r.out ?? "").split("\n");
      if (r.ok && said === "ok") return { ok: true, folder, pass: file };
      return { ok: false, message: WRONG[said]?.(o) ?? `${o.computer ?? "This computer"} could not be prepared${r.message ? `: ${r.message}` : "."}` };
    },
    /** Starts it: { ok, address }. */
    async start({ agent, computer, folder, name, labels, ...more }) {
      const r = await hc(["run", "--bg", "--json", "--keep", "--rm", "--no-parent", "--outlive-parent", "--no-notify", ...(computer ? ["--on", computer] : []), "--name", name, "--cwd", folder,
        ...Object.entries(labels).flatMap(([k, v]) => ["--label", `${k}=${v}`]), "--", ...LEADS[agent].argv(more)], 30_000);
      const address = r.ok && parse(r.out)?.address;
      return address ? { ok: true, address } : { ok: false, message: r.message || "hc did not start it." };
    },
    /** Types words, only while it rests: else they could be taken for the answer to a question. Whether it took them. */
    async type(address, words) {
      const t = await look(address);
      return Boolean(t && this.rests(t) && (await hc(["send", address, words, "--json"], 90_000)).ok);
    },
    /** The same to one that is over, also while it is at work. `hc` itself types nothing over a question. */
    say: async (address, words) => (await hc(["send", address, words, "--json"], 90_000)).ok,
    /** What stands on its screen and above it. */
    read: async (address) => { const r = await hc(["read", address, "--lines", "100000"], 30_000); return r.ok ? r.out : null; },
    /** Ends the one with this address, and only when it still has the name Void gave it. */
    async end(address, name) {
      const t = await look(address);
      if (t && !t.gone && t.name === name) await hc(["kill", address, "--json"], 15_000);
      return t?.gone || (await look(address))?.gone === true;
    },
  };
}
export const passName = (id, n) => `${id}-${n % 2}.json`; // two for each lead, in turn: while one is handed over, both are needed
