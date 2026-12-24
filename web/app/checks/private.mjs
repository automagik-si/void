/**
 * Invited only to visit, in a real browser: Ada's space has only its private address, and Ben's browser reaches it over https
 * through a stand-in for `tailscale serve` (serve.mjs), with Ben's login. Ada reads on her page how that differs from an admin,
 * invites him by hand, he goes in and only looks, and when she takes it back he is out. SHOTS=<folder> keeps pictures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openChrome } from "./chrome.mjs";
import { serve } from "./serve.mjs";

const root = path.resolve(import.meta.dir, "../../..");
if (!fs.existsSync(path.join(root, "web/matrix/dist/chat.js"))) { console.log("run bun run build in web/app first"); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-private-page-"));
let failed = 0, hers, his, outside;
const check = (what, ok, seen) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); if (!ok) failed++; };
async function until(get, fine = Boolean, ms = 15_000) { let v; for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(80)) { v = await Promise.resolve().then(get).catch(() => undefined); if (fine(v)) return v; } return v; }
const both = spawn(process.execPath, [path.join(root, "scripts/two-spaces.mjs"), "--private", "--dir", dir], { stdio: ["ignore", "pipe", "inherit"] }), over = new Promise((r) => both.on("exit", r));
try {
  const line = await Promise.race([new Promise((r) => both.stdout.once("data", (d) => r(String(d)))), over.then(() => null)]);
  if (!line) throw new Error("the two spaces did not start");
  const { ada, ben } = JSON.parse(line).spaces, away = new URL(ada.at);
  outside = await serve({ name: away.hostname, to: Number(new URL(ada.near).port), who: () => "ben@example.org", dir });
  const args = ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader", "--ignore-certificate-errors", `--host-resolver-rules=MAP ${away.host} 127.0.0.1:${outside.port}`];
  hers = await openChrome({ width: 1280, height: 900, args });
  his = await openChrome({ width: 1280, height: 820, args });
  const js = (page, code) => page.run(code, undefined, undefined, 8000), shot = async (page, name) => process.env.SHOTS && (await Bun.sleep(1500), page.shot(path.join(process.env.SHOTS, `${name}.png`)));
  const words = () => js(hers, `document.querySelector("#add-panel").innerText.replace(/\\s+/g, " ")`), stand = () => js(hers, `fetch("/api/doors/").then((r) => r.json()).then((d) => d.shares)`);
  const middle = (page, get) => js(page, `(() => { const n = ${get}, r = n?.getBoundingClientRect(); return r?.width && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
  const press = async (page, get) => { const p = await until(() => middle(page, get)); if (p) await page.click(p.x, p.y); return Boolean(p); };

  // ---- Her page: the two ways beside each other ----
  await hers.go(ada.enter);
  await until(() => js(hers, `VoidAdd.show("person")`));
  await until(() => js(hers, `document.querySelector("#share").checkVisibility()`));
  await Bun.sleep(500);
  const page = await words();
  check("one way says it is only for visits, and what stays closed", /Invite somebody only to visit They see your canvas and the Void chat, without what is private, and do there what you choose here, nothing else\. Your terminals, files, computers and Claude stay closed to them\./.test(page) && /Invite to visit/.test(page), page);
  check("the other says beside its button what an admin can do, before any press", /Invite an admin An admin can open the terminals of this computer and act there as you\./.test(page), page);
  check("and a share from before opens no door: it says so", /Ben · Can edit, not invited to visit/.test(page), page);
  await shot(hers, "two-ways");
  const kept = () => js(hers, `[...document.querySelectorAll("#add-panel p")].find((p) => p.textContent.startsWith("Who visits"))?.textContent`), COPIES = /Copies you made of your space still have it until you delete them\./;
  check("what is kept for ever says nothing about copies", /for ever/.test(await kept()) && !COPIES.test(await kept()), await kept());
  await js(hers, `(() => { const real = window.fetch; window.fetch = async (url, more) => { const r = await real(url, more); return url === "/api/doors/" ? Response.json({ ...(await r.json()), remembers: 30 }) : r; }; dispatchEvent(new Event("matrix-viewer-ready")); })()`);
  check("what is forgotten after a time says that her own copies still have it", COPIES.test(await until(kept, (t) => /for 30 days/.test(t))), await kept());
  await press(hers, `document.querySelector("#share li button")`);
  await until(stand, (s) => s?.length === 0);

  // ---- She invites him ----
  await press(hers, `document.querySelector("#share input")`);
  await hers.type("ben@example.org");
  await press(hers, `document.querySelector("#share form button")`);
  const share = await until(stand, (s) => s?.length === 1);
  check("a press invites him to visit and to look, which is what stands there first", share?.[0]?.visits === true && share[0].may === "see", share);
  check("he is nobody's admin", (await js(hers, `fetch("/api/people").then((r) => r.json()).then((d) => d.people.length)`)) === 0);
  check("the list says it, too", /Ben · Can look, only visits/.test(await until(words, (t) => /only visits/.test(t))), await words());
  await shot(hers, "invited");

  // ---- His browser: in by the door, and nowhere else ----
  await his.go(ben.enter);
  await until(() => js(his, `Boolean(window.VoidField && window.VoidVisit)`));
  await Bun.sleep(1000);
  await press(his, `document.querySelector(".vd")`);
  const inside = (code) => his.frames(`location.origin === ${JSON.stringify(ada.at)} && /^\\/(front|matrix)/.test(location.pathname) ? (async () => ({ v: await (${code}) }))() : undefined`).then((all) => all.find((v) => v && "v" in v)?.v);
  check("a press on his door shows her space, through her private door", (await until(() => inside(`Boolean(window.VoidField) && window.VoidViewer?.()?.role`), (r) => r === "visitor", 30_000)) === "visitor", await inside(`document.body.innerText.slice(0, 200)`));
  check("he has nothing to write with", await inside(`!document.querySelector("#new-note")?.checkVisibility() && document.body.dataset.visitor === "see"`));
  check("and what an admin has is closed to him from there", JSON.stringify(await inside(`Promise.all(["/api/hc/terminals", "/api/people", "/api/crew", "/api/computers", "/api/questions"].map((r) => fetch(r).then((a) => a.status)))`)) === "[403,403,403,403,403]");
  await shot(his, "visit");
  const alone = await openChrome({ width: 900, height: 600, args });
  await alone.go(`${ada.at}/matrix`);
  check("her address opened by hand says in one line what is open to him", /^You can visit this space from your own: press its door there\. Nothing else here is open to you\.$/.test((await until(() => js(alone, `document.body.innerText.trim()`))) ?? ""), await js(alone, `document.body.innerText`));
  await alone.close();

  // ---- And out ----
  await press(hers, `document.querySelector("#share li button")`);
  check("she takes it back, and his visit is over in front of his eyes", /This visit is over|This is not open to you/.test(await until(() => inside(`document.body.innerText`), (t) => /over|not open/.test(t))), await inside(`document.body.innerText`));
  await shot(his, "over");
  const errors = hers.errors.filter((e) => !/WebGL|jsdelivr/.test(e));
  check("her page had no errors", !errors.length, errors);
} finally {
  await hers?.close();
  await his?.close();
  outside?.close();
  both.kill("SIGTERM");
  await over;
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
