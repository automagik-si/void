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
const glance = () => json(`[...document.querySelectorAll(".first p > b")].slice(0, 3).map((b) => Number(b.innerText.replace(/[^\\d.]/g, "")))`);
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
  const week = await rows(), [hours, , cost] = await glance();
  check("the hours of the projects add up to the one figure", Math.abs(sum(week, "hours") - hours) <= 1.5, [sum(week, "hours"), hours]);
  check("and so does the cost", Math.abs(sum(week, "price") - cost) <= week.length, [sum(week, "price"), cost]);
  t = await text();
  check("it says that the cost is not what was paid", /Not what was paid/.test(t), t);
  check("what is not proven is said to be not known", week.find((r) => r.name === "Garden")?.out === "not known" && /What came out of .*Garden.* not known here/.test(t), week);
  check("what is proven is counted", /\d+ landed/.test(week.find((r) => r.name === "Harbour").out) && week.find((r) => r.name === "Harbour").out.endsWith("7 checked"), week);
  check("one mark for each result that was checked in this time", (await json(`[...document.querySelectorAll(".marks")].at(-1).children.length`)) === 9, await json(`[...document.querySelectorAll(".marks")].map((m) => m.children.length)`));

  const its = async () => (await rows()).filter((r) => r.quiet).length;
  await press(`document.querySelectorAll(".row > button")[1]`, its, (n) => n === week.length - 1);
  check("a press on a project shows its hours and its longest jobs, and quiets the others", (await its()) === week.length - 1 && /% of the time/.test(await text()) && (await json(`document.querySelectorAll(".more li").length`)) > 0, await text());
  await chrome.key("Enter", "Enter", "\r");
  check("the keyboard closes it again", (await until(its, (n) => n === 0)) === 0);

  const tip = () => inside(`document.querySelector(".tip")?.innerText ?? ""`), [cx, cy] = await point(`document.querySelector(".over")`);
  t = await until(async () => { for (const x of [cx + 1, cx]) await chrome.mouse("mouseMoved", x, cy); return tip(); }, Boolean);
  check("the pointer on the hours says how many were at work, and when", /at work\n.*\d\d:\d\d to \d\d:\d\d/.test(t), t);

  await press(`document.querySelectorAll(".spans button")[2]`, () => inside(`document.querySelector(".spans [aria-pressed=true]").innerText`), (v) => v === "30 days");
  const month = await until(rows, (r) => sum(r, "hours") > sum(week, "hours")), colour = (all) => Object.fromEntries(all.map((r) => [r.name, r.colour])), of = colour(month);
  check("a project keeps its colour whatever the time", week.every((r) => of[r.name] === r.colour) && new Set(Object.values(of)).size === month.length, [week, month]);
  await press(`document.querySelector(".as")`, () => json(`document.querySelectorAll("table").length`), (n) => n === 2);
  check("all of it can be read as a list", (await json(`document.querySelectorAll("tbody tr").length`)) >= month.length + 28);

  t = await open("set=month&days=7&other=Harbour");
  const hidden = await rows();
  check("a project that shall not be named stands as Other, with all it did", !/Harbour/.test(t) && Math.abs(sum(hidden, "hours") - sum(week, "hours")) < 1.5 && /landed/.test(hidden.find((r) => r.name === "Other").out), hidden);

  for (const w of [420, 700, 1000, 1200]) for (const days of [1, 7, 30]) {
    await open(`set=month&days=${days}&w=${w}`);
    const wrong = await inside(`JSON.stringify({ wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 1).length, small: [...document.querySelectorAll("main *")].filter((e) => !e.children.length && e.textContent && !e.closest("void-style") && parseFloat(getComputedStyle(e).fontSize) < 15).length })`);
    check(`${days} days fit in ${w}, with nothing under 15 px`, wrong === '{"wide":0,"small":0}', wrong);
  }
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("set=month&days=7");
  check("who wants no movement sees all at once", (await json(`document.getAnimations().length`)) === 0 && (await inside(`document.querySelector("main").classList.contains("still")`)), await json(`document.getAnimations().length`));
  check("no error in the page", !chrome.errors.length, chrome.errors);
} finally { await chrome.close(); server.kill(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
