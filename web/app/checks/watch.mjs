/**
 * The small icon on a card opens a terminal where Claude's own stands, in a real Chrome: `bun web/app/checks/watch.mjs`,
 * after `bun run build`. SHOTS=<folder> keeps pictures. Without Chrome on this computer it says so and checks nothing.
 */
import { CHROME } from "./chrome.mjs";
import { openHelper } from "./helper.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const { chrome, open, until, shell, helper, close } = await openHelper({ messages: [{ id: "b", from: "copilot", author: "Claude", text: "All is well." }] });
const { run, click, key, type } = chrome;
const rest = (ms = 400) => Bun.sleep(ms);
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);
const press = async (sel) => { const at = await run(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility())?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`); if (at) await click(...at); await rest(); return Boolean(at); };
const look = () => run(`(() => { const box = document.querySelector("#copilot-strip"), term = [...box.querySelectorAll(".cs-term")].find((e) => e.checkVisibility()), r = term?.getBoundingClientRect(), rows = [...term?.querySelectorAll(".xterm-rows > div") ?? []].map((d) => d.textContent.replace(/\\u00a0/g, " ").trimEnd());
  return { box: r && [r.x, r.width, r.bottom].map(Math.round), text: rows.join("\\n").trimEnd(), note: term?.querySelector(".cs-term-note")?.textContent ?? null, cursor: Boolean(term?.querySelector(".xterm-cursor")), keys: Boolean(term?.contains(document.activeElement)), field: box.querySelector("#cs-input").checkVisibility(), to: box.dataset.to, panel: Boolean(document.querySelector("dialog[open]")), sheet: document.getElementById("term-sheet")?.hidden === false, tab: document.querySelector("[role=tab][aria-selected=true]")?.title ?? null }; })()`);
const reads = async (what, words) => { let now; await until(async () => words.test((now = await look()).text), what, 5000).catch(() => {}); check(what, words.test(now?.text), now); return now; };
const icon = (card) => `.va[data-id="${card}"] .vt-term`;

try {
  helper.says("I look at **the door** first.");
  helper.runs("ls doors")("front\nback\nside\ngarden\nattic");
  await open();
  await until(() => run(`document.querySelectorAll(".vt-term").length === 2`), "the cards");
  await run(`document.querySelector("#cs-input").focus()`);
  await rest();
  // Where Claude's own terminal stands, to compare.
  await run(`localStorage.setItem("void.chat.view", "terminal")`);
  await open();
  await until(async () => (await look()).box, "Claude's terminal");
  const claude = await look();
  await press(".cs-term-back");

  await run(`(() => { const make = VoidWorkbench.mountScreen; if (make) VoidWorkbench.mountScreen = (...a) => { const m = make(...a); window.watched = m.term; return m; }; })()`);
  await press(icon("door"));
  await reads("the icon of a card opens a terminal that shows what its agent did, as Claude Code prints it", /^> Paint the front door blue\.\n\n● I look at the door first\.\n\n● Bash\(ls doors\)\n  ⎿  front\n     back\n     side\n     … \+2 lines\n\n✻ Working…$/);
  let now = await look();
  check("no other panel opens", !now.panel && !now.sheet, now);
  check("it stands where Claude's own terminal stands, as wide", now.box?.[0] === claude.box[0] && now.box[1] === claude.box[1] && now.box[2] === claude.box[2], [now.box, claude.box]);
  await shot("watch");

  const done = helper.runs("paint --blue door");
  await reads("what it does next comes by itself", /● Bash\(paint --blue door\)\n  ⎿  Running…\n\n✻ Runs .+…$/);
  done("The door is blue");
  await reads("and the same lines change when it is done", /● Bash\(paint --blue door\)\n  ⎿  The door is blue\n\n✻/);
  check("nothing is printed twice", (await look()).text.split("paint --blue").length === 2, await look());

  now = await look();
  check("it says that one can only watch, and has no cursor", /only watch/.test(now.note) && !now.cursor, now);
  check("the keyboard is in it", now.keys, now);
  await type("hello");
  await key("Enter", "Enter", "\r");
  await rest();
  check("typing there writes nothing", !(await look()).text.includes("hello") && shell.typed === "", shell);

  // Somebody reads further up while it goes on.
  for (let i = 0; i < 30; i++) helper.says(`Coat ${i + 1} is on.`);
  await reads("it stays at the newest line", /Coat 30 is on\.\n\n✻/);
  await key("Home");
  await rest();
  const top = await look();
  check("the keys go up in it", /^> Paint the front door blue\./.test(top.text), top);
  helper.says("One more coat.");
  await rest(1500);
  now = await look();
  check("who reads further up stays there when more comes", now.text === top.text, now);
  await key("End");
  await reads("and finds the new lines at the end", /One more coat\.\n\n✻/);

  // A command that ends long after others began, above what is on the screen.
  const slow = helper.runs("dry --slowly");
  for (let i = 0; i < 30; i++) helper.says(`Minute ${i + 1}.`);
  await reads("more goes on under a slow command", /Minute 30\.\n\n✻/);
  const all = () => run(`(() => { const t = window.watched; return Array.from({ length: t.buffer.active.length }, (_, i) => t.buffer.active.getLine(i).translateToString(true)).join("\\n"); })()`);
  slow("dry");
  await until(async () => /dry --slowly\)\n  ⎿  dry\n/.test(await all()), "the end of the slow command", 5000).catch(() => {});
  const whole = await all();
  check("when it ends its own lines change, and nothing is there twice", /dry --slowly\)\n  ⎿  dry\n/.test(whole) && whole.split("dry --slowly").length === 2 && whole.split("Minute 7.").length === 2, whole.slice(-900));
  helper.says("A long sentence that says at some length how the paint dries in the sun, in the wind, and in the shade of the old tree beside the house.");
  await rest(1000);
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: 600, height: 900, deviceScaleFactor: 1, mobile: false });
  await reads("in a narrow window its lines break at words, further in", /● A long sentence .+\n  \S.+\n/);
  check("and nothing is there twice", (await all()).split("Minute 7.").length === 2, (await all()).slice(-900));
  await shot("watch-narrow");
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await rest(800);
  await key("Tab");
  check("Tab leaves it", !(await run(`Boolean(document.activeElement.closest(".xterm"))`)), await run("document.activeElement.className"));

  await press(".cs-term-back");
  now = await look();
  check("its button goes back to the chat with that agent, to write to it", !now.box && now.field && now.to === "agent" && now.tab === "Paint the door", now);
  await press(icon("door"));
  check("the icon brings it again", Boolean((await look()).box), await look());
  await click(700, 40);
  await rest();
  check("a press elsewhere makes it small, as Claude's", !(await look()).box && (await look()).field, await look());
  await press(".cs-line");
  now = await look();
  check("and a press on the line brings it back", Boolean(now.box) && now.keys, now);
  await run(`document.documentElement.dataset.theme = document.documentElement.dataset.theme === "day" ? "" : "day"`);
  await shot("watch-other-light");

  await press("[role=tab]");
  now = await look();
  check("Claude's own tab still has its words", !now.box && now.to === "claude", now);
  await run(`window.VoidField.show({ card: "shed" })`);
  await rest(1500);
  const before = shell.to.length;
  await press(icon("shed"));
  await until(() => shell.to.length > before, "the terminal of the other card", 5000).catch(() => {});
  shell.print("tidy the shed\r\n$ ");
  now = await reads("the icon of a card with a terminal opens that terminal, in the same place", /tidy the shed\n\$/);
  check("which is the real one: no note, and typing reaches it", now.note === null && !now.sheet && shell.to.at(-1) === "t7", [now, shell.to]);
  await type("ls");
  await rest();
  check("what is typed there arrives", shell.typed === "ls", shell.typed);
  await shot("terminal-of-a-card");

  await run(`window.VoidField.show({ card: "door" })`);
  await rest(1500);
  await press(icon("door"));
  helper.says("The door is blue.", true);
  await reads("when the agent ends, the terminal says so", /The door is blue\.\n\n✻ Finished$/);
  await open();
  await reads("it is still there when the page loads again", /✻ Finished$/);
  await run(`document.querySelector(".un-tab[data-open] .un-close").click()`);
  await rest();
  now = await look();
  check("when its tab closes, the next one has its own terminal still", now.tab === "A tidy shed" && now.note === null && Boolean(now.box), now);
  check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
