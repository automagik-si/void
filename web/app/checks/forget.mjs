/**
 * What deletes for good asks first, in a real browser with two real spaces and their world (scripts/two-spaces.mjs): the copilot writes the
 * setting, the owner reads what goes and from when, and only their press lets it count. Large, then as wide as a phone. Who visits
 * sees nothing of it. SHOTS=<folder> keeps pictures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openChrome } from "./chrome.mjs";

const root = path.resolve(import.meta.dir, "../../..");
if (!fs.existsSync(path.join(root, "web/matrix/dist/chat.js"))) { console.log("run bun run build in web/app first"); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-forget-page-")), DAY = 86_400_000;
let failed = 0, hers, his;
const check = (what, ok, seen) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); if (!ok) failed++; };
async function until(get, fine = Boolean, ms = 15_000) { let v; for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(80)) { v = await Promise.resolve().then(get).catch(() => undefined); if (fine(v)) return v; } return v; }
const both = spawn(process.execPath, [path.join(root, "scripts/two-spaces.mjs"), "--dir", dir], { stdio: ["ignore", "pipe", "inherit"] }), over = new Promise((r) => both.on("exit", r));
try {
  const line = await Promise.race([new Promise((r) => both.stdout.once("data", (d) => r(String(d)))), over.then(() => null)]);
  if (!line) throw new Error("the two spaces did not start");
  const { ada, ben } = JSON.parse(line).spaces, args = ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"];
  /** What her copilot does when she says it. */
  const choose = async (data) => (await (await fetch(`http://127.0.0.1:${new URL(ada.near).port}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_view", arguments: { op: "thing_put", params: { id: "settings", data } } } }) })).json()).result?.structuredContent;
  const agreed = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "ada/state/agreed.json"), "utf8")); } catch { return {}; } };
  const day = (days) => { const d = new Date(Date.now() - days * DAY); d.setHours(24, 0, 0, 0); return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }); };
  hers = await openChrome({ width: 1280, height: 860, args, view: "" });
  const js = (page, code) => page.run(code, undefined, undefined, 8000), shot = async (page, name) => process.env.SHOTS && (await Bun.sleep(800), page.shot(path.join(process.env.SHOTS, `${name}.png`)));
  const words = () => js(hers, `(() => { const n = document.querySelector(".va-forget"); return n?.checkVisibility() ? n.innerText.replace(/\\s+/g, " ").trim() : ""; })()`);
  const where = (says) => js(hers, `(() => { const b = [...document.querySelectorAll(".va-forget button")].find((x) => x.textContent === ${JSON.stringify(says)}), r = b?.getBoundingClientRect(); return r?.width && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
  const press = async (says) => { await Bun.sleep(900); const p = await until(() => where(says)); if (p) await hers.click(p.x, p.y); return Boolean(p); };
  await hers.go(ada.enter);
  await until(() => js(hers, `Boolean(window.VoidField && window.VoidChatState?.asks)`));
  await Bun.sleep(800);
  check("nothing is asked before anybody asks", (await words()) === "", await words());

  const said = await choose({ history_days: 30 }), first = await until(words);
  check("the copilot hears that it only asked", /only a question/.test(said?.note ?? ""), said);
  check("she reads what goes, from when, and what stays", first.includes(`Forget what is older than 30 days? Everything Void remembers from before ${day(30)} goes for good: what changed, what agents did and cost, and who visited, here and in your world. What stands on your canvas now stays. From then on, what is older than 30 days goes every day.`), first);
  await shot(hers, "space");
  await js(hers, `[...document.querySelectorAll(".va-forget button")].forEach((b) => b.click())`);
  await Bun.sleep(400);
  check("a press that no person made is none", Boolean(await words()) && !("history_days" in agreed()), agreed());
  await hers.go(`${ada.at}/matrix`);
  check("it is still there after the page is loaded anew, and nothing was agreed", Boolean(await until(words)) && !("history_days" in agreed()), agreed());

  // ---- Who visits ----
  his = await openChrome({ width: 1280, height: 820, args });
  await his.go(ben.enter);
  await until(() => js(his, `Boolean(window.VoidField && window.VoidVisit)`));
  await Bun.sleep(1000);
  const door = await until(() => js(his, `(() => { const b = document.querySelector(".vd"), r = b?.getBoundingClientRect(); return r?.width && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`));
  if (door) await his.click(door.x, door.y);
  const inside = (code) => his.frames(`location.origin === ${JSON.stringify(ada.at)} && /^\\/(front|matrix)/.test(location.pathname) ? (async () => ({ v: await (${code}) }))() : undefined`).then((all) => all.find((v) => v && "v" in v)?.v);
  await until(() => inside(`window.VoidViewer?.()?.role`), (r) => r === "visitor", 30_000);
  await Bun.sleep(1000);
  const seen = await inside(`(async () => ({ role: VoidViewer().role, there: Boolean(document.querySelector(".va-forget")), get: (await fetch("/api/agree")).status, press: (await fetch("/api/agree", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "history_days", days: 30, before: Date.now(), yes: true }) })).status }))()`);
  check("who visits sees no question and can press none", JSON.stringify(seen) === '{"role":"visitor","there":false,"get":403,"press":403}' && !("history_days" in agreed()), seen);

  // ---- No, Yes, and longer ----
  await press("No, keep it");
  check("No: the question goes, and all is as before", (await until(words, (w) => !w)) === "" && !("history_days" in agreed()), agreed());
  await choose({ history_days: 30 });
  await until(words);
  await press("Delete it for good");
  check("Yes: it counts now", (await until(words, (w) => !w)) === "" && agreed().history_days === 30, agreed());
  await choose({ history_days: 90 });
  check("longer asks nothing", (await until(agreed, (a) => a.history_days === 90)).history_days === 90 && (await words()) === "", [agreed(), await words()]);

  // ---- The world she keeps, as wide as a phone ----
  await hers.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
  await choose({ world_history_days: 1 });
  await hers.go(`${ada.at}/matrix`);
  await until(() => js(hers, `Boolean(window.VoidChatState?.asks)`));
  if (!(await until(words, Boolean, 3000))) await js(hers, `document.querySelector("#btn-chat, [data-chat], .vc-open")?.click()`);
  const world = await until(words);
  check("for a world it says that it is for everybody in it", world.includes(`Let your world forget what is older than a day? Everything your world remembers from before ${day(1)} goes for good, for everybody in it: who was invited and removed, and which shares were made and ended, and by whom.`), world);
  const box = await js(hers, `(() => { const n = document.querySelector(".va-forget"), r = n?.getBoundingClientRect(); return r && { l: r.left, r: r.right, wide: n.scrollWidth <= n.clientWidth, w: innerWidth }; })()`);
  check("and it fits a phone", Boolean(box) && box.l >= 0 && box.r <= box.w && box.wide && Boolean(await where("Delete it for good")) && Boolean(await where("No, keep it")), box);
  await shot(hers, "world-phone");
  await press("No, keep it");
  check("No there, too", (await until(words, (w) => !w)) === "" && !("world_history_days" in agreed()), agreed());
  const errors = hers.errors.filter((e) => !/WebGL|jsdelivr/.test(e));
  check("her page had no errors", !errors.length, errors);
} finally {
  await hers?.close();
  await his?.close();
  both.kill("SIGTERM");
  await over;
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
