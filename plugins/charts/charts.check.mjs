/** Draws the charts in a real Chrome, with the made-up work of preview.mjs: `bun plugins/charts/charts.check.mjs`, after `bun run build` in web/app. */
import { spawn } from "node:child_process";
import path from "node:path";
import { CHROME, openChrome } from "../../web/app/checks/chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const server = spawn(process.execPath, [path.join(import.meta.dir, "preview.mjs")], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, REAL: "", PORT: "0", WORD: "check", EVERY: "1500" } });
process.once("exit", () => server.kill());
const base = await new Promise((done) => server.stdout.once("data", (d) => done(String(d).trim())));
const chrome = await openChrome({ width: 1100, height: 1900, args: ["--disable-features=BackForwardCache"] });
const later = (ms) => new Promise((go) => setTimeout(go, ms));
/** What the face answers. A busy machine answers late: that is not yet a fault. */
const inside = async (js) => { for (const end = Date.now() + 15_000; ;) { const v = (await chrome.frames(js))[0]; if (v !== undefined || Date.now() > end) return v; await later(100); } };
const until = async (get, ok, ms = 20_000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (ok(v) || Date.now() > end) return v; await later(100); } };
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const text = () => inside(`document.querySelector("main")?.innerText ?? ""`);
const open = async (q) => { await chrome.go("about:blank"); await chrome.go(`${base}?thing=all-charts&${q}`); await until(() => inside(`Boolean(document.querySelector("main:not(.loading)"))`), Boolean, 30_000); return text(); };
const figures = async () => JSON.parse(await inside(`JSON.stringify([...document.querySelectorAll(".figure")].map((e) => Number(e.innerText.replace(/[^\\d.]/g, ""))))`));
const count = (css) => inside(`document.querySelectorAll(${JSON.stringify(css)}).length`);
const at = async (js) => inside(`(() => { const r = (${js}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const frame = () => chrome.run(`(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return [r.left, r.top]; })()`);
const point = async (js) => { const [x, y] = await at(js), [l, t] = await frame(); return [x + l, y + t]; };
const tip = () => inside(`document.querySelector(".tip")?.innerText ?? ""`);

const pressed = () => inside(`document.querySelector("[aria-pressed=true]")?.innerText ?? ""`);
/** Presses until it is heard: a press before Chrome has put the frame in its place reaches nobody. */
const press = (js, get, ok) => until(async () => { await chrome.click(...await point(js)); return until(get, ok, 3000); }, ok);

try {
  let t = await open("set=empty");
  check("with no data it says so, and shows no figure and no zero", /Nothing yet/.test(t) && (await count(".figure")) === 0 && !/\$0|\b0\b/.test(t.replace(/30 days/, "")), t);

  t = await open("set=day&days=30");
  check("one day of a month: it says where its memory starts", /Void remembers from here/.test(t) && /Void remembers from \w+ \d/.test(t), t);
  check("and earlier days are not drawn as quiet ones", (await count("svg text.date")) <= 2, await count("svg text.date"));
  const wide = await inside(`(() => { const p = document.querySelectorAll(".plot")[1], r = p.getBoundingClientRect(); return [...p.querySelectorAll(".beam")].every((b) => b.getBoundingClientRect().left > r.left + r.width * 0.6); })()`);
  check("its columns stand only where there is something", wide === true, wide);

  const all = async (set) => { await open(`set=${set}&days=7`); const own = await figures(); await press(`document.querySelector(".as")`, () => count("table"), (n) => n === 3); return JSON.stringify([own, await inside(`[...document.querySelectorAll("table")].slice(1).map((e) => e.innerText).join()`)]); };
  const [once, again, right] = [await all("month"), await all("again"), await all("right")];
  check("a job that was written down again and again counts once, in its own time", once.length > 500 && once === again, [once.slice(0, 400), again.slice(0, 400)]);
  check("a figure that was too large and put right counts as it is now", once === right, [once.slice(0, 400), right.slice(0, 400)]);

  t = await open("set=month&days=30");
  check("a month: thirty days stand under each other", (await count("svg text.date")) === 30, await count("svg text.date"));
  const month = await figures();
  const sum = await inside(`[...document.querySelectorAll(".parts b")].reduce((n, b) => n + Number(b.innerText.replace(/[^\\d.]/g, "")), 0)`);
  check("what the money went to adds up to the whole", Math.abs(sum - month[3]) <= 6, [sum, month[3]]);

  await press(`document.querySelectorAll(".spans button")[1]`, pressed, (v) => v === "7 days");
  const week = await until(figures, (f) => f[0] < month[0] && f[3] < month[3]);
  await until(() => count("svg text.date"), (n) => n === 7);
  check("the switch moves every figure and chart together", (await count("svg text.date")) === 7 && (await pressed()) === "7 days" && week[0] < month[0], week);
  await chrome.go("about:blank");
  await chrome.go(`${base}?thing=all-charts&set=month&days=30`);
  check("and it is remembered when the page opens again", (await until(pressed, (v) => v === "7 days")) === "7 days", await pressed());

  const [cx, cy] = await point(`document.querySelectorAll(".plot")[1].querySelectorAll(".beam")[2]`);
  t = await until(async () => { for (const to of [cx + 1, cx]) await chrome.mouse("mouseMoved", to, cy); return tip(); }, Boolean);
  check("the pointer on a column gives its exact figure, its day and its largest job", /^\$\d+(\.\d\d)?\n.*\n(Most: )?\w/.test(t), t);
  await chrome.click(...await point(`document.querySelectorAll(".over")[2]`)); // so that the keys go there
  await chrome.key("Home"); await until(tip, (v) => /Finished/.test(v));
  await chrome.key("ArrowRight"); const one = await until(tip, Boolean);
  await chrome.key("ArrowRight"); const two = await until(tip, (v) => v && v !== one);
  check("the arrow keys go from job to job", /min|h/.test(one) && /Finished/.test(one) && two !== one, [one, two]);
  await chrome.key("Escape");
  check("and Escape lets go", (await until(tip, (v) => !v)) === "");
  check("every chart can be read as a list", (await press(`document.querySelector(".as")`, () => count("table"), (n) => n === 3)) === 3 && (await count("table tr")) > 50);

  await open("set=day&days=1");
  const length = () => inside(`(() => { const h = document.querySelector(".head"); return Number(h.previousSibling.getAttribute("width")); })()`);
  const before = [await length(), (await figures())[3]];
  check("a job at work has its name", (await text()).includes("Fix the sign-in"));
  const after = await until(async () => [await length(), (await figures())[3]], ([l, c]) => l > before[0] && c > before[1], 40_000);
  check("a job at work grows, and so does what it cost", after[0] > before[0] && after[1] > before[1], [before, after]);

  await open("set=month&days=7");
  await until(figures, (f) => f.length === 4); await later(1500);
  for (const w of [560, 1000, 1200]) for (const days of [1, 7, 30]) {
    await open(`set=month&days=${days}&w=${w}`);
    await later(300);
    const wrong = await inside(`JSON.stringify({ wide: [...document.querySelectorAll("main *")].filter((e) => !e.closest("defs") && e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 1).length, small: [...document.querySelectorAll("main *, svg text")].filter((e) => !e.children.length && e.textContent && !e.closest("void-style") && parseFloat(getComputedStyle(e).fontSize) < 15).length, note: document.querySelector(".note").textContent })`);
    check(`${days} days fit in ${w}, with nothing under 15 px`, wrong === '{"wide":0,"small":0,"note":""}', wrong);
  }
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("set=month&days=7");
  const calm = await inside(`getComputedStyle(document.querySelector(".fill")).transitionDuration`);
  check("who wants no movement sees none", calm === "0s", calm);
  check("no error in the page", !chrome.errors.length, chrome.errors);
} finally { await chrome.close(); server.kill(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
