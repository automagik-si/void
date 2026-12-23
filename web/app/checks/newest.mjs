/**
 * An agent's words open at the newest, Claude's answer at its beginning, and both leave a reader where they read, in a real Chrome:
 * `bun web/app/checks/newest.mjs`, after `bun run build`. Without Chrome on this computer it says so and checks nothing.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const at = "2030-01-01T10:00:00Z";
const lines = (of, n = 40) => Array.from({ length: n }, (_, i) => `Line ${i + 1} of ${of}.`).join("\n\n");
const messages = [
  { id: "a", from: "human", text: "The first question" }, { id: "b", from: "copilot", author: "Claude", text: lines("the first answer") },
  { id: "c", from: "human", text: "The last question" }, { id: "d", from: "copilot", author: "Claude", text: `${lines("the last answer")}\n\n\`\`\`js\n${"const made = 'by the check';\n".repeat(12)}\`\`\`\n\nThe newest words.` },
];
const log = [{ kind: "heard", from: "you", text: "How far are you?" }, { kind: "say", text: lines("the agent", 60).slice(0, 390) }, ...Array.from({ length: 12 }, (_, i) => [{ kind: "heard", from: "you", text: `And ${i}?` }, { kind: "say", text: `Yes, ${i}.` }]).flat()];
const agents = [{ id: "a1", title: "Sign-in", state: "working", started_at: at, ended_at: null, last_at: at, doing: "", tool_calls: 1, steps: [], now: "I am at it.", news: "1", color: "#35AEEF" }];
let late = {}; // address -> ms: what the server is slow with
const voice = { id: "alexandria-voice", enabled: false, capabilities: {} };
const answer = async (url) => {
  if (late[url.pathname]) await Bun.sleep(late[url.pathname]);
  if (url.pathname === "/api/crew") return Response.json({ ok: true, agents });
  if (url.pathname === "/api/plugins") return Response.json({ ok: true, plugins: [voice] });
  if (url.pathname === "/api/crew/a1/log") return Response.json({ ok: true, at: log.length, waiting: [], entries: url.searchParams.get("after") === "0" ? log.map((e, i) => ({ n: i + 1, at, ...e })) : [] });
};
const { chrome, open, until, push, say, close } = await openVoid({ messages, answer });
const { run, click, mouse } = chrome;
const rest = () => Bun.sleep(500);
const look = () => run(`(() => { const b = document.querySelector(".ow-scroll"); return { top: Math.round(b.scrollTop), under: Math.round(b.scrollHeight - b.scrollTop - b.clientHeight), long: b.scrollHeight > b.clientHeight + 200 }; })()`);
const newest = async (what) => { await rest(); const now = await look(); check(what, now.long && now.under <= 2, now); };
const middle = (sel) => run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const up = async (by = 300) => { await mouse("mouseWheel", ...(await middle(".ow-scroll")), { deltaX: 0, deltaY: -by }); await rest(); return look(); };
const stays = async (what, was) => { await rest(); const now = await look(); check(what, was.under > 100 && Math.abs(now.top - was.top) <= 2, [was, now]); };
const fold = async () => { await chrome.key("Escape"); await rest(); };
const begins = async (what) => { await rest(); const now = await look(); check(what, now.long && now.top === 0, now); };
const unfold = async () => { await click(...(await middle(".cs-line"))); };
/** The frame of the chat is made again, as when its buttons change. */
const again = async () => { await run(`document.querySelector("#cs-form").dataset.look = ""`); say("copilot", "Words with a new frame."); };

try {
  await open();
  await begins("the page opens at the beginning of the last answer");
  await mouse("mouseWheel", ...(await middle(".ow-scroll")), { deltaX: 0, deltaY: 400 });
  await rest();
  const at = await look();
  check("a wheel over the words goes on in them", at.top > 200, at);
  say("copilot", lines("one more answer"));
  await rest();
  check("more words leave a reader where they are", Math.abs((await look()).top - at.top) <= 2, [at, await look()]);

  await run(`VoidUnit.go({ to: "agent", id: "a1", title: "Sign-in" })`);
  await newest("an agent's words open at the newest");
  await fold(); await unfold();
  await newest("put away and back, too");
  await run(`document.documentElement.style.setProperty("--chat-text", "21px")`);
  await newest("and it stays there when the words get taller by themselves");
  await run(`VoidUnit.home()`); await rest();
  check("nor is Claude's answer moved by that", Boolean(await run(`document.querySelector(".ow-turns").innerText.includes("Line 1 of the last answer")`)));
  await run(`VoidUnit.go({ to: "agent", id: "a1", title: "Sign-in" })`); await rest();

  let read = await up();
  say("copilot", "Something new.");
  await stays("new words do not pull a reader down who went up", read);
  await again();
  await stays("nor does a new frame move them", read);
  await fold(); await unfold();
  await stays("nor making it small for a moment", read);
  check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
