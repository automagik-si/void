/**
 * The first round of a copilot that was never on board: its terminal and one line, why it closed, and the way to start it again,
 * in a real Chrome with a stand-in for Claude: `bun web/app/checks/first.mjs`, after `bun run build`. Without Chrome it says so and checks nothing.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0, launched = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const base = { id: "claude", name: "Claude", color: "#FF8754", status: "connecting", messages: [], hc_id: null, previous_session_id: null, paired_at: "one" };
let now = { ...base, hc_id: "t1" };
const { chrome, until, shell, push, close, url } = await openVoid({ terminal: true, answer: (at, req) => {
  if (at.pathname === "/api/copilot") return Response.json({ ok: true, paired: now, activity: { state: "working", phase: "thinking", label: "Thinking…", started_at: Date.now() }, options: [{ id: "claude", name: "Claude", subtitle: "Claude Code", color: "#FF8754" }], history: [] });
  if (at.pathname === "/api/copilot/status") return Response.json({ ok: true, session: now, hc: now.hc_id ? { id: now.hc_id, blocked: false } : null });
  if (at.pathname !== "/api/copilot/launch" || req.method !== "POST") return null;
  launched++;
  const first = (now = { ...base, paired_at: `again ${launched}` });
  tell({ hc_id: `t${launched + 1}` }); // its terminal is open before the answer is there
  return Response.json({ ok: true, session: first });
} });
const { run, click, type, key } = chrome;
const tell = (change) => { now = { ...now, ...change }; push({ type: "copilot_state", session: now }); };
const look = () => run(`(() => { const box = document.querySelector("#copilot-strip"), seen = (s) => { const e = box.querySelector(s); return e?.checkVisibility() ? e : null; }, r = box.getBoundingClientRect();
  return { say: seen("#cs-first-say")?.innerText ?? null, term: Boolean(seen("#cs-first-term .xterm")), again: seen("#cs-first-again")?.innerText ?? null, field: Boolean(seen("#cs-input")), text: box.innerText, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; })()`);
const press = async (sel) => { const [x, y] = await run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); await click(x, y); };
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);
const ASKS = "Claude asks you four things in its terminal. For the last two, choose Yes.";

try {
  await chrome.go(`${url}matrix`);
  await until(async () => shell.open === 1 && (await look()).term, "the terminal");
  shell.print("\x1b[2J\x1b[H Trust this folder?\r\n\r\n \u276f No, exit\r\n   Yes, I trust this folder\r\n");
  await Bun.sleep(400);
  let s = await look();
  await shot("first");
  check("before it is on board the page shows its terminal and one line above it", s.say === ASKS && s.term && !s.again && !s.field && s.inside, s);
  check("and nothing says that it is thinking", !/Thinking|boarding/.test(s.text), s.text);
  check("nothing is answered for the person", shell.typed === "", shell.typed);
  await press("#cs-first-term .xterm-screen");
  await type("x");
  await key("Enter", "Enter", "\r");
  await until(() => shell.typed === "x\r", "the answer in the terminal");
  tell({ label: "the same terminal, told again" });
  await Bun.sleep(200);
  check("news of the same copilot leaves the terminal as it is", shell.opened === 1 && shell.open === 1, shell);

  tell({ hc_id: null, closed_at: "now" });
  await until(async () => (await look()).again, "the button");
  s = await look();
  await shot("first-closed");
  check("when it closes the page says why, keeps what stood there, and has one button", /^Claude closed before it was on board\..*No, exit/.test(s.say) && s.again === "Start again" && s.term && await run(`document.querySelectorAll("#copilot-strip button").length`) === 1, s);

  await press("#cs-first-again");
  await until(async () => launched === 1 && shell.to.at(-1) === "t2" && (await look()).term, "the new terminal");
  await Bun.sleep(300);
  s = await look();
  check("the button starts it again, with its terminal and the line", s.say === ASKS && !s.again && s.term && shell.open === 1, { s, shell });

  tell({ hc_id: null, closed_at: "now" });
  await chrome.go(`${url}matrix`);
  await until(async () => (await look()).again, "the button after the page came again");
  s = await look();
  check("a page opened later says it too, without a terminal", /^Claude closed/.test(s.say) && !s.term, s);

  await press("#cs-first-again");
  await until(async () => (await look()).term, "the terminal once more");
  tell({ status: "connected", messages: [{ id: "a", from: "copilot", author: "Claude", text: "Welcome aboard." }] });
  await until(async () => (await look()).field, "the line to write in");
  s = await look();
  check("on board, the line and the terminal are gone and the person can write", !s.say && !s.term && s.field && shell.open === 0, { s, shell });

  now = { ...base, id: "claude", previous_session_id: "older", hc_id: "t9", paired_at: "later" };
  const opened = shell.opened;
  await chrome.go(`${url}matrix`);
  await until(async () => /boarding/.test((await look()).text), "a copilot that was here before");
  check("one that was on board before comes as it did, without the terminal", !(await look()).say && shell.opened === opened, await look());
} finally { close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
