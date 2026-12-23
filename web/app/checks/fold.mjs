/**
 * Claude's words on the canvas are put away by Escape and come back when they are wanted, in a real Chrome: `bun web/app/checks/fold.mjs`,
 * after `bun run build`. Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const LONG = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of the **answer**.`).join("\n\n");
const { chrome, open, until, push, say, close } = await openVoid({ messages: [{ id: "a", from: "human", text: "How is it going?" }, { id: "b", from: "copilot", author: "Claude", text: `# All is well\n\n${LONG}` }] });
const { run, click, key, type } = chrome;
const rest = () => Bun.sleep(300);
const look = () => run(`(() => { const box = document.querySelector("#copilot-strip"), shown = (s) => Boolean(box.querySelector(s)?.checkVisibility()), r = box.getBoundingClientRect(), cam = VoidField.camera();
  return { h: Math.round(r.height), bottom: Math.round(innerHeight - r.bottom), words: Boolean(document.querySelector(".ow:not(.ow-gone)")?.checkVisibility()), line: shown(".cs-line") ? box.querySelector(".cs-line").innerText.trim() : null, more: Boolean(box.querySelector(".cs-line[data-more]")), field: shown("#cs-input"), draft: box.querySelector("#cs-input").value, cam: [cam.x, cam.y, cam.z].map((n) => Math.round(n * 100) / 100) }; })()`);
const middle = (sel) => run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const press = async (sel) => { await click(...(await middle(sel))); await rest(); };
const outside = async () => { await click(700, 200); await rest(); };
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);

try {
  await open();
  const big = await look();
  await shot("open");
  check("the words stand on the canvas, and below is one line of at most 60 px", big.words && !big.line && big.h <= 60, big);

  await type("half a sen");
  await outside();
  let now = await look();
  check("a press on the canvas leaves them: they are in nobody's way", now.words, now);
  await key("Escape");
  await rest();
  now = await look();
  await shot("small");
  check("Escape leaves the line to write in and the start of the last words", !now.words && now.field && now.line === "All is well" && !now.more, now);
  check("then it is at most 100 px high, at the same foot", now.h <= 100 && now.bottom === big.bottom, now);
  check("what was half written is still there", now.draft === "half a sen", now);
  check("the canvas did not move by itself", String(now.cam) === String(big.cam), [big.cam, now.cam]);

  await press("#cs-input");
  await type("t");
  await rest();
  now = await look();
  check("who types goes on without them", !now.words && now.draft.length === 11, now);
  await press(".cs-line");
  check("a press on it brings them back", (await look()).words);

  await key("Escape");
  await rest();
  push({ type: "copilot_activity", activity: { state: "working", label: "Running cat /tmp/plan", steps: [], started_at: Date.now(), streaming_text: "" } });
  await until(async () => (await look()).line === "Working…", "that it works").catch(() => {});
  now = await look();
  check("while it works the line says so in a plain word, never with a command", now.line === "Working…" && !now.words, now);
  push({ type: "copilot_activity", activity: { state: "working", label: "Running cat /tmp/plan", steps: [], started_at: Date.now(), streaming_text: "I look for the plan.\n\nI **read** it now." } });
  await until(async () => (await look()).line === "I read it now.", "its latest words").catch(() => {});
  now = await look();
  check("and once it speaks, its latest words", now.line === "I read it now." && !now.words, now);
  await press(".cs-line");
  const whole = await run(`document.querySelector(".ow").innerText`);
  check("on the canvas it says that it works, without any command", whole.includes("Working") && whole.includes("Stop") && !whole.includes("/tmp/plan"), whole);
  await key("Escape");
  await rest();
  push({ type: "copilot_activity", activity: { state: "idle", steps: [] } });
  say("copilot", "The plan is ready. It has three parts.\n\nThe first one is short.");
  await until(async () => (await look()).more, "the sign").catch(() => {});
  now = await look();
  await shot("more");
  check("a new answer changes the line, shows that there is more, and does not open it", now.line?.startsWith("The plan is ready.") && now.more && !now.words && now.h <= 100, now);

  await open();
  now = await look();
  check("it is as it was after the page loads again, with the sign", !now.words && now.more, now);
  await run(`dispatchEvent(new Event("blur")); document.querySelector("#cs-input").blur(); document.querySelector("#cs-input").focus(); dispatchEvent(new Event("focus"))`);
  await rest();
  check("coming back to the window is no reason to open", !(await look()).words);
  await press(".cs-line");
  now = await look();
  check("a press on the line shows them, and then nothing more is new", now.words && !now.more, now);

  await press("#btn-theme");
  check("a press anywhere does its own thing, and the words stay", (await run(`document.querySelector("#btn-theme").textContent`)) === "Day" && (await look()).words);
  await run(`VoidChatState.asks.insertAdjacentHTML("beforeend", '<p id="yes">May I?</p>')`);
  await key("Escape");
  await rest();
  check("what waits for the person's yes stays in sight", await run(`document.querySelector("#yes").checkVisibility()`));
  await run(`document.querySelector("#yes").remove()`);

  const moves = () => run(`document.querySelector("#copilot-strip").getAnimations().map((a) => a.effect.getTiming().duration)`);
  await click(...(await middle(".cs-line")));
  check("it opens in a quick, calm movement", String(await moves()) === "180", await moves());
  await rest();
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await key("Escape");
  await Bun.sleep(80);
  check("and without one for who wants none", !(await moves()).length && !(await look()).words);

  await run(`localStorage.clear(); localStorage.setItem("void.chat.layout.2", JSON.stringify({ chatWidth: 620, textSize: 15, chatHeight: 50 }))`);
  await open();
  check("a height somebody chose stays", (await run(`getComputedStyle(document.documentElement).getPropertyValue("--chat-height")`)) === "50vh");
  await run(`localStorage.clear(); localStorage.setItem("void.chat.layout.2", JSON.stringify({ chatWidth: 620, textSize: 15, chatHeight: 30 }))`);
  await open();
  check("the old standard height was nobody's choice", (await run(`getComputedStyle(document.documentElement).getPropertyValue("--chat-height")`)) === "24vh");
  check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
