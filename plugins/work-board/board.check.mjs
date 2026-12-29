/** Draws the board in a real Chrome, with the made-up work of preview.mjs: `bun plugins/work-board/board.check.mjs`, after `bun run build` in web/app. */
import { spawn } from "node:child_process";
import path from "node:path";
import { CHROME, openChrome } from "../../web/app/checks/chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const server = spawn(process.execPath, [path.join(import.meta.dir, "preview.mjs")], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, PORT: "0", WORD: "check" } });
process.once("exit", () => server.kill());
const base = await new Promise((done) => server.stdout.once("data", (d) => done(String(d).trim())));
const chrome = await openChrome({ width: 1400, height: 1700, args: ["--disable-features=BackForwardCache"] }) // each page left would keep its stream of events;
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const inside = async (js) => (await chrome.frames(js))[0];
const until = async (get, ok, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (ok(v) || Date.now() > end) return v; await later(100); } };
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const open = async (set, w = 1400) => { await chrome.go(`${base}?set=${set}&w=${w}`); await later(300); return until(() => inside(`document.querySelector("main")?.innerText`), (t) => t?.length > 20); };
const press = async (js) => { const [x, y] = await inside(`(() => { const r = (${js}).getBoundingClientRect(); return [r.left + 10, r.top + r.height / 2]; })()`); await chrome.click(x, y); };

try {
  let t = await open("full");
  const order = ["Waiting for you, 4", "No hurry, 5", "Being worked on", "Stuck", "Next", "Later, 9", "Done today"].map((h) => t.indexOf(h));
  check("everything stands there, in its order", order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), order);
  check("every question is whole, with the advice", t.includes("Posso rodar a segunda rodada de testes hoje à noite? Custa perto de 40 dólares.") && t.includes("Yes, both, the price holds until tomorrow"), t);
  check("a task whose agents all failed is stuck, and says why", t.indexOf("It ran out of memory at book 31") > t.indexOf("Stuck"), t);
  check("one that says now while nobody works on it is stuck too, as Void read it", t.indexOf("Its agent finished 2 h 10 min ago") > t.indexOf("Stuck") && !t.includes("Writes the second draft"), t);
  check("and one that waited for what is there now says that it can go on", t.includes("The server move is done, so this can go on") && !t.includes("Waits for the move"), t);
  check("the time left is a range, a rounded time, or not known", ["About 25 min left", "Longer than usual, 10 to 30 min left", "Too early to say how long"].every((x) => t.includes(x)), t);
  check("what is not listed is counted", t.includes("and 5 more"), t);
  await inside(`new MutationObserver((m) => { window.changes = (window.changes ?? 0) + m.length; }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })`);
  await later(1500);
  check("at rest it draws nothing", (await inside("window.changes ?? 0")) === 0);
  await press(`document.querySelector(".side .name")`);
  t = await until(() => inside(`document.querySelector(".details")?.innerText ?? ""`), Boolean);
  check("a press on a name opens its details", t.includes("Compare day and night"), t);
  // The page opens what was asked for (crew.tsx): here it is only heard.
  await chrome.run(`window.looked = []; addEventListener("void-look", (e) => window.looked.push(e.detail.agent))`);
  await press(`[...document.querySelectorAll(".agent")].find((b) => b.innerText.includes("bench-2"))`);
  const looked = await until(() => chrome.run(`JSON.stringify(window.looked)`), (x) => x !== "[]", 3000);
  check("a press on an agent asks Void to open that one", looked === '["b3"]', looked);
  const free = await inside(`[...document.querySelectorAll("button:not([aria-expanded], .agent)")].find((b) => b.querySelector(".name"))?.innerText ?? ""`);
  if (free) await press(`[...document.querySelectorAll("button:not([aria-expanded], .agent)")].find((b) => b.querySelector(".name"))`);
  const opened = await until(() => chrome.run(`JSON.stringify(window.looked)`), (x) => x !== '["b3"]', 3000);
  check("a press on work without a task opens its agent", opened === '["b3","f1"]', [free, opened]);
  check("a check that ran is one band of light", await until(() => inside(`Boolean(document.querySelector(".band"))`), Boolean, 40_000));
  check("and the light goes away", !(await until(() => inside(`Boolean(document.querySelector(".band"))`), (b) => !b, 4000)));

  for (const set of ["sixty", "full", "small", "few", "one", "empty", "idle"]) for (const w of [560, 900, 1050, 1600]) {
    await open(set, w);
    const wrong = await inside(`JSON.stringify({ wide: [...document.querySelectorAll("main *")].filter((e) => !e.matches(".band") && e.getBoundingClientRect().right > innerWidth + 1).length, small: [...document.querySelectorAll("main *")].filter((e) => e.innerText && parseFloat(getComputedStyle(e).fontSize) < 15).length, note: document.querySelector(".note").textContent })`);
    check(`${set} fits in ${w}, with nothing under 15 px`, wrong === '{"wide":0,"small":0,"note":""}', wrong);
  }
  for (const set of ["full", "sixty"]) {
    t = await open(set, 1700);
    const high = await inside(`document.querySelector("main").offsetHeight`);
    check(`all of ${set} is seen at once in 1700 x 1150`, high <= 1150, high);
  }
  check("much work: what comes later is counted, questions and work stay whole", ["and 14 more", "and 6 more", "Later, 18", "Posso apagar as cópias antigas, de antes de outubro, para liberar 400 GB no disco?", "Honest time estimates"].every((x) => t.includes(x)), t);
  await open("full", 1700);
  const soft = await inside(`JSON.stringify([...document.querySelectorAll(".soft")].map((e) => e.textContent))`);
  check("only a name with steps or an estimate has a soft end", soft === '["The work board on the canvas","Backups que voltam sozinhos depois de uma queda"]', soft);
  t = await open("few", 1050);
  check("an empty part takes no room", !/Stuck|Later|Done|Nothing/.test(t), t);
  const used = await inside(`(() => { const c = document.querySelector(".cols"); return c.lastElementChild.getBoundingClientRect().right / c.getBoundingClientRect().right; })()`);
  check("nor does an empty column", used > 0.99, used);
  await open("small", 1050);
  const large = await inside(`parseFloat(getComputedStyle(document.querySelector(".you .name")).fontSize)`);
  check("on a card about 1050 wide one question does not fill the window", large <= 44, large);
  t = await open("rest");
  const said = await inside(`JSON.stringify([...document.querySelectorAll(".agent")].map((b) => [b.innerText.trim(), b.getAttribute("aria-label")]))`);
  check("a terminal is called by its short name and rests; only a subagent finishes", /Installer resting/.test(said) && !/infra/.test(said + t) && /Notes of the install finished/.test(said) && (said.match(/finished/g) ?? []).length === 2 && !/Its agent finished/.test(t), [said, t]);
  t = await open("full&as=guest");
  check("a guest does not learn what a card waits for, only what was written down", t.includes("Take the old address down") && t.includes("Waits for the move") && !t.includes("The server move"), t);
  t = await open("empty");
  check("with nothing on it, it says so", t.includes("Nothing on the board"), t);
  t = await open("idle");
  check("with nobody at work, what comes next stands large", t.includes("Nobody is working right now.") && (await inside(`parseFloat(getComputedStyle(document.querySelector(".name")).fontSize)`)) > 40, t);
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("one");
  const light = await inside(`(() => { const i = document.createElement("i"); i.className = "band"; document.querySelector(".name").append(i); return getComputedStyle(i).display; })()`);
  check("who wants no movement sees no band", light === "none", light);
  check("no error in the page", !chrome.errors.length, chrome.errors);
} finally { await chrome.close(); server.kill(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
