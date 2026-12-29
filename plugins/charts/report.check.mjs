/** Draws the report in a real Chrome, with the made-up work of preview.mjs: `bun plugins/charts/report.check.mjs`, after `bun run build` in web/app. */
import { spawn } from "node:child_process";
import path from "node:path";
import { CHROME, openChrome } from "../../web/app/checks/chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const server = spawn(process.execPath, [path.join(import.meta.dir, "preview.mjs")], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, REAL: "", PORT: "0", WORD: "check" } });
process.once("exit", () => server.kill());
const base = await new Promise((done) => server.stdout.once("data", (d) => done(String(d).trim())));
const chrome = await openChrome({ width: 1100, height: 2300, args: ["--disable-features=BackForwardCache"] });
const later = (ms) => new Promise((go) => setTimeout(go, ms));
/** What the face answers. A busy machine answers late: that is not yet a fault. */
const inside = async (js) => { for (const end = Date.now() + 15_000; ;) { const v = (await chrome.frames(js))[0]; if (v !== undefined || Date.now() > end) return v; await later(100); } };
const until = async (get, ok, ms = 20_000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (ok(v) || Date.now() > end) return v; await later(100); } };
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const json = async (js) => JSON.parse(await inside(`JSON.stringify(${js})`));
const text = () => inside(`document.querySelector("main")?.innerText ?? ""`);
const settled = () => until(() => inside(`["wait", "come"].some((c) => document.querySelector("main")?.classList.contains(c))`), (v) => v === false, 40_000);
const open = async (q) => { await chrome.go("about:blank"); await chrome.go(`${base}?${q}`); await until(text, (t) => /hours of work|Nothing yet/.test(t), 30_000); if (!/Nothing yet/.test(await text())) await settled(); return text(); };
const rows = () => json(`[...document.querySelectorAll(".row")].map((r) => ({ name: r.querySelector(".name").innerText, hours: Number(r.querySelector(".time").innerText.replace(/[^\\d.]/g, "")), price: Number(r.querySelector(".price").innerText.replace(/[^\\d.]/g, "")), out: r.querySelector(".out").innerText, colour: getComputedStyle(r.querySelector(".track i")).backgroundColor, quiet: r.classList.contains("quiet") }))`);
/** The hours and the cost at the top, each by its own place: what stands between them is there only on busy days. */
const glance = () => json(`[".first .hours > b", ".first .cost > b"].map((at) => Number(document.querySelector(at).innerText.replace(/[^\\d.]/g, "")))`);
const point = async (js) => { const [x, y] = await json(`(() => { const r = (${js}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`), [l, t] = await chrome.run(`(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return [r.left, r.top]; })()`); return [x + l, y + t]; };
/** Presses until it is heard: a press before Chrome has put the frame in its place reaches nobody. */
const press = (js, get, ok) => until(async () => { await chrome.click(...await point(js)); return until(get, ok, 3000); }, ok);
const sum = (all, key) => all.reduce((n, r) => n + r[key], 0);

try {
  let t = await open("set=empty");
  check("with nothing known it says so, and shows no zero", /Nothing yet/.test(t) && !/\$0|\b0\b/.test(t.replace("30 days", "")), t);

  await chrome.go("about:blank"); await chrome.go(`${base}?set=month&days=7`);
  const stages = new Set(); await until(async () => { stages.add(await inside(`document.querySelector("main")?.className.match(/wait|come/)?.[0] ?? "there"`)); return stages; }, (s) => s.has("come"), 30_000);
  check("it arrives when it is seen", stages.has("come"), [...stages]);
  await settled();
  const week = await rows(), [hours, cost] = await glance();
  check("the hours of the projects add up to the one figure", Math.abs(sum(week, "hours") - hours) <= 1.5, [sum(week, "hours"), hours]);
  check("and so does the cost", Math.abs(sum(week, "price") - cost) <= week.length, [sum(week, "price"), cost]);
  t = await text();
  check("beside the list price stands what the plans cost for as many days", /costs at list prices\s+\$138\s+is what the plans cost for 7 days, without Small plan and Third tool/.test(t), t.slice(0, 2500));
  check("what is not proven is said to be not known", week.find((r) => r.name === "Garden")?.out === "not known" && /What came out of .*Garden.* not known here/.test(t), week);
  check("what is proven is counted", /\d+ landed/.test(week.find((r) => r.name === "Harbour").out) && week.find((r) => r.name === "Harbour").out.endsWith("7 checked"), week);
  check("one mark for each result that was checked in this time", (await json(`[...document.querySelectorAll(".marks")].at(-1).children.length`)) === 9, await json(`[...document.querySelectorAll(".marks")].map((m) => m.children.length)`));

  const its = async () => (await rows()).filter((r) => r.quiet).length;
  // The first press of all brings Chrome into the frame, and now and then the focus is lost on the way: so it goes to nothing that counts.
  await press(`document.querySelector("h2")`, () => json(`document.hasFocus()`), Boolean);
  await press(`document.querySelectorAll(".row > button")[1]`, its, (n) => n === week.length - 1);
  check("a press on a project shows its hours and its longest jobs, and quiets the others", (await its()) === week.length - 1 && /% of the time/.test(await text()) && (await json(`document.querySelectorAll(".more li").length`)) > 0, await text());
  await chrome.key("Enter", "Enter", "\r");
  check("the keyboard closes it again", (await until(its, (n) => n === 0)) === 0, await json(`[document.activeElement?.className, document.activeElement?.innerText]`));

  const tip = () => inside(`document.querySelector(".tip")?.innerText ?? ""`), [cx, cy] = await point(`document.querySelector(".over")`);
  t = await until(async () => { for (const x of [cx + 1, cx]) await chrome.mouse("mouseMoved", x, cy); return tip(); }, Boolean);
  check("the pointer on the hours says how many were at work, and when", /at work\n.*\d\d:\d\d to \d\d:\d\d/.test(t), t);

  await press(`document.querySelectorAll(".spans button")[2]`, () => inside(`document.querySelector(".spans [aria-pressed=true]").innerText`), (v) => v === "30 days");
  const month = await until(rows, (r) => sum(r, "hours") > sum(week, "hours")), colour = (all) => Object.fromEntries(all.map((r) => [r.name, r.colour])), of = colour(month);
  check("a project keeps its colour whatever the time", week.every((r) => of[r.name] === r.colour) && new Set(Object.values(of)).size === month.length, [week, month]);
  await press(`document.querySelector(".ways .as:last-child")`, () => json(`document.querySelectorAll("table").length`), (n) => n === 2);
  check("all of it can be read as a list", (await json(`document.querySelectorAll("tbody tr").length`)) >= month.length + 28, await json(`document.querySelectorAll("tbody tr").length`));

  // ---- What to change today ----
  t = await open("set=month&days=7");
  check("the top answers what to change, with its number beside the week before", /What should I change today\?\s+Restart long conversations sooner\.\s+In the last 24 hours 47 cents of every dollar went into very long conversations/.test(t) && /31 %[^]*47 %/.test(t.slice(0, 700)) && /same number decides/.test(t), t.slice(0, 700));
  check("and says when the next number is there", /The next number, “Cost of a landed change”, can be compared from \w+/.test(t), t.slice(0, 900));
  await press(`document.querySelector(".today .link")`, text, (v) => /nothing says yet which work led/.test(v));
  t = await text();
  check("what is not known says what is missing", /\$212 in the last 24 hours\. Not comparable yet: a whole week before is needed/.test(t) && /Not known yet: only what you send back is known/.test(t), t.slice(0, 1500));
  await press(`document.querySelector(".today .yes")`, text, (v) => /Your copilot has it and makes the change/.test(v));
  t = await text();
  check("a press asks for the change, once", /Your copilot has it and makes the change/.test(t) && !/Change this/.test(t), t.slice(0, 700));
  for (const [today, says] of Object.entries({ two: /Two things are worth a try/, on: /Made\. 2 days to go until the number decides/, kept: /It helped, so it stays/, back: /Take back “Restart long conversations sooner”[^]*Take it back/, good: /Nothing\. “Spent in very long conversations” is no worse/, early: /Not known yet\.[^]*The next number, “Spent in very long conversations”/ })) {
    t = await open(`set=month&days=7&today=${today}`);
    check(`today: ${today}`, says.test(t), t.slice(0, 700));
  }
  check("whether the plans are worth their price stands above the hours, with what to do about one that has room", /worth their price\?\s+Not Other plan: it gave less than it costs\.\s+Other plan still has room for \$60 of work this week\. Give it the next long job\./.test(t) && t.indexOf("worth their price") < t.indexOf("hours of work") && /Big plan\s+11 times its price/.test(t), t.slice(0, 2500));
  check("how many plans there are is asked, not guessed", /How many plans of Small plan you pay for is not known, so nothing is said/.test(t) && /Small plan\s+not known yet\s+How many\?/.test(t), t.slice(0, 2500));
  check("and so is a price that is missing", /The price of Third tool is not known/.test(t) && /No plan is known for Own models/.test(t), t.slice(0, 2500));
  const field = (n) => `document.querySelectorAll(".plans input")[${n}]`;
  await press(`[...document.querySelectorAll(".plans li .link")].find((b) => /How many/.test(b.innerText))`, () => json(`Boolean(${field(0)})`), Boolean);
  await press(field(0), () => json(`document.activeElement === ${field(0)}`), Boolean);
  await chrome.type("2"); await chrome.key("Enter", "Enter", "\r");
  t = await until(text, (v) => /Small plan 2 plans\s+[\d.]+ times their price/.test(v));
  check("what is typed counts at once", /Small plan 2 plans\s+4\.\d times their price/.test(t) && !/How many plans of/.test(t), t.slice(0, 1800));
  check("every tool and every kind of work has its models", /Own models[^]*no list price/.test(t) && /Codex[^]*gpt-6\.3-astra 100 %/.test(t) && /Reviewer\s+Sonnet 5\.6/.test(t), t);

  // ---- Without money ----
  await press(`document.querySelector(".ways .as")`, text, (v) => !v.includes("$"));
  t = await text();
  check("one press takes every sum of money away", !t.includes("$") && /Show money/.test(t), t.match(/.{40}\$.{20}/)?.[0]);
  await press(`document.querySelectorAll(".row > button")[1]`, text, (v) => /of the time/.test(v));
  check("also inside a project", !(await text()).includes("$"));
  await press(`document.querySelector(".ways .as:last-child")`, () => json(`document.querySelectorAll("table").length`), (n) => n === 2);
  check("and in the list", !(await text()).includes("$"));
  t = await open("set=month&days=7&today=early");
  check("it is remembered", !t.includes("$") && /Show money/.test(t), t.slice(0, 200));
  t = await open("set=month&days=7&today=two&as=admin");
  check("an admin is given no money, and nothing to show it with", !t.includes("$") && !/Show money|Hide money/.test(t) && /hours of work/.test(t), t);

  t = await open("set=month&days=7&today=off");
  check("the other tools are read only when the owner says so, and it says what that does", /Read my other AI tools, too\s+Void fetches worthit, open source, once, and reads the records on this computer\. Nothing leaves it\./.test(t) && !/worth their price|Which tools did it/.test(t) && !/Do not read them any more/.test(t), t.slice(0, 1500));
  await press(`document.querySelector(".offer button")`, text, (v) => /being read for the first time/.test(v));
  check("a press reads them, and it is stopped as easily", /being read for the first time/.test(await text()) && /Do not read them any more/.test(await text()), await text());
  await inside(`document.querySelector("footer button:last-child").scrollIntoView()`);
  await press(`document.querySelector("footer button:last-child")`, text, (v) => /Read my other AI tools, too/.test(v));
  check("which brings the offer back", /Read my other AI tools, too/.test(await text()), await text());
  t = await open("set=month&days=7&today=off&as=admin");
  check("an admin is not offered it", !/Read my other AI tools/.test(t) && /hours of work/.test(t), t.slice(0, 1500));

  t = await open("set=month&days=7&other=Harbour");
  const hidden = await rows();
  check("a project that shall not be named stands as Other, with all it did", !/Harbour/.test(t) && Math.abs(sum(hidden, "hours") - sum(week, "hours")) < 1.5 && /landed/.test(hidden.find((r) => r.name === "Other").out), hidden);

  // 332 is what a phone of 360 leaves inside a card.
  for (const w of [332, 360, 420, 700, 1000, 1200]) for (const days of [1, 7, 30]) {
    await open(`set=month&days=${days}&w=${w}`);
    const wrong = await inside(`JSON.stringify({ wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 1).length + [...document.querySelectorAll(".first p")].filter((e) => e.scrollWidth > e.clientWidth + 1).length, small: [...document.querySelectorAll("main *")].filter((e) => !e.children.length && e.textContent && !e.closest("void-style") && parseFloat(getComputedStyle(e).fontSize) < 15).length })`);
    check(`${days} days fit in ${w}, with nothing under 15 px`, wrong === '{"wide":0,"small":0}', wrong);
  }
  // On a phone: both answers side by side and large enough for a finger, and the end not cut off (a face may be 6000 px tall).
  await open("set=month&days=7&today=one&w=332");
  const two = JSON.parse(await inside(`JSON.stringify([...document.querySelectorAll(".do button")].map((b) => b.getBoundingClientRect()).map((r) => [Math.round(r.top), r.height]))`));
  check("on a phone both buttons stand on one line, 44 px or more", two.length === 2 && two[0][0] === two[1][0] && two.every(([, h]) => h >= 44), two);
  const tall = () => inside(`document.querySelector("main").offsetHeight`);
  check("and all of it is short enough to be shown", (await tall()) < 5200, await tall());
  check("the models wait behind a press", !/Claude Code alone/.test(await text()), "");
  await inside(`document.querySelector(".deeper button:last-child").scrollIntoView()`);
  await press(`document.querySelector(".deeper button:last-child")`, text, (v) => /Claude Code alone/.test(v));
  check("which shows them", /Claude Code alone/.test(await text()) && (await tall()) < 5900, await tall());

  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("set=month&days=7");
  check("who wants no movement sees all at once", (await json(`document.getAnimations().length`)) === 0 && (await inside(`document.querySelector("main").classList.contains("still")`)), await json(`document.getAnimations().length`));
  check("no error in the page", !chrome.errors.length, chrome.errors);
} finally { await chrome.close(); server.kill(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
