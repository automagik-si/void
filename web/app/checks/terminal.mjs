/**
 * The chat in its terminal view gets small like the chat does, and its program does not notice, in a real Chrome:
 * `bun web/app/checks/terminal.mjs`, after `bun run build`. Without Chrome on this computer it says so and checks nothing.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const { chrome, open, until, shell, sent, close } = await openVoid({ terminal: true, answer: (url) => (url.pathname === "/api/crew" ? Response.json({ ok: true, agents: [{ id: "a1", title: "Sign-in", state: "working", started_at: new Date().toISOString(), waiting: [] }] }) : null), messages: [{ id: "a", from: "human", text: "How is it going?" }, { id: "b", from: "copilot", author: "Claude", text: "All is well." }] });
const { run, click, key, type } = chrome;
const rest = () => Bun.sleep(350);
const look = () => run(`(() => { const box = document.querySelector("#copilot-strip"), r = box.getBoundingClientRect(), shown = (s) => Boolean(box.querySelector(s)?.checkVisibility()), rows = box.querySelector(".xterm-viewport");
  return { h: Math.round(r.height), foot: Math.round(innerHeight - r.bottom), terminal: shown(".xterm"), words: Boolean(document.querySelector(".ow:not(.ow-gone)")?.checkVisibility()), field: shown("#cs-input"), line: shown(".cs-line") ? box.querySelector(".cs-line").innerText.trim() : null, end: rows ? Math.round(rows.scrollHeight - rows.scrollTop - rows.clientHeight) < 4 : null, keys: Boolean(document.activeElement.closest(".xterm")) }; })()`);
const press = async (sel) => { const [x, y] = await run(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? [r.x + r.width / 2, r.y + r.height / 2] : [0, 0]; })()`); if (x) await click(x, y); await rest(); };
const outside = async () => { await click(700, 200); await rest(); };
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);

try {
  await open();
  await run(`localStorage.setItem("void.chat.view", "terminal")`);
  await open();
  await until(async () => shell.open === 1 && (await look()).terminal, "the terminal");
  // First of all, on the page as it came: what a card shows stands in a frame, and a press in there is not told to the page.
  await run(`document.body.insertAdjacentHTML("beforeend", '<iframe id="face" style="position:fixed;z-index:99;left:40px;top:120px;width:300px;height:200px" srcdoc="<p>a card</p>"></iframe>')`);
  await rest();
  await press("#face");
  check("a press on what a card shows makes the terminal small", !(await look()).terminal, await look());
  await run(`document.querySelector("#face").remove()`);
  await press(".cs-line");
  shell.print(Array.from({ length: 120 }, (_, i) => `line ${i + 1}\r\n`).join(""));
  await rest();
  const big = await look(), size = shell.sizes.at(-1);
  await shot("terminal");
  check("open, the terminal takes at most 45 parts of 100 of the window", big.terminal && big.h <= 0.45 * 900 + 1, big);
  await press(".xterm-screen");
  await type("half a com");
  await until(() => shell.typed === "half a com", "the typing");

  await outside();
  let now = await look();
  await shot("terminal-small");
  check("a press outside makes it one line and the line to write in, as the chat", !now.terminal && !now.words && now.field && now.line === "All is well." && now.h <= 100 && now.foot === big.foot, now);
  const sizes = shell.sizes.length;
  shell.print("still running\r\n");
  await run(`document.querySelector(".xterm textarea")?.focus()`);
  await rest();
  now = await look();
  check("the program goes on, is not told of another size, and moving the focus does not open it", shell.open === 1 && shell.opened === 1 && shell.sizes.length === sizes && now.line !== null && !now.terminal, { now, shell });

  await press("#cs-input");
  await type("a word for Claude");
  await key("Enter", "Enter", "\r");
  await rest();
  now = await look();
  check("the line to write in still writes to Claude", sent.at(-1)?.text === "a word for Claude" && !now.terminal && now.field, { now, sent });

  await press(".cs-line");
  now = await look();
  check("a press on the line brings the terminal back, as large, at its end, with the keyboard in it", now.terminal && now.h === big.h && now.end && now.keys, now);
  const last = shell.sizes.at(-1);
  check("it is the same terminal, and nothing typed is lost", shell.opened === 1 && shell.typed === "half a com" && last.cols === size.cols && last.rows === size.rows, { shell, size });
  await key("Escape");
  await rest();
  check("Escape in the terminal is the terminal's", (await look()).terminal && shell.typed.endsWith("\u001b"), shell.typed);

  await outside();
  await open();
  now = await look();
  check("small after the page loads again, too", now.line !== null && !now.terminal, now);
  await press(".cs-line");
  check("and a press brings the terminal", (await look()).terminal, await look());
  await run(`VoidUnit.go({ to: "agent", id: "a1", title: "Sign-in" })`);
  await rest();
  now = await look();
  check("somebody else's tab shows their conversation, not the terminal", now.words && now.field && !now.terminal, now);
  await press("[role=tab]");
  now = await look();
  check("Claude's tab has the terminal again, with the tabs above it", now.terminal && now.keys && await run(`document.querySelectorAll("[role=tab]").length === 2 && document.querySelector("[role=tab]").checkVisibility()`), now);
  await shot("terminal-tabs");
  await press(".cs-term-back");
  now = await look();
  check("its own button goes back to the canvas", now.words && !now.terminal, now);
  check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
