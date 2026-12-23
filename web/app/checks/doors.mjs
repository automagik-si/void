/**
 * Two blank spaces and one world in a real browser (scripts/two-spaces.mjs): each has its own look and a door to the other,
 * a press goes in and Home comes back, and the space behind the door can do nothing with the one it is seen from.
 * One writes in the other's space by hand, and what is taken back ends in front of their eyes.
 * SHOTS=<folder> keeps pictures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openChrome } from "./chrome.mjs";

const root = path.resolve(import.meta.dir, "../../..");
if (!fs.existsSync(path.join(root, "web/matrix/dist/chat.js"))) { console.log("run bun run build in web/app first"); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-doors-page-"));
let failed = 0, chrome;
const check = (what, ok, seen) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); if (!ok) failed++; };
async function until(get, fine = Boolean, ms = 15_000) { let v; for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(80)) { v = await Promise.resolve().then(get).catch(() => undefined); if (fine(v)) return v; } return v; }
const both = spawn(process.execPath, [path.join(root, "scripts/two-spaces.mjs"), "--dir", dir], { stdio: ["ignore", "pipe", "inherit"] });
const over = new Promise((r) => both.on("exit", r));
try {
  const line = await Promise.race([new Promise((r) => both.stdout.once("data", (d) => r(String(d)))), over.then(() => null)]);
  if (!line) throw new Error("the two spaces did not start");
  const { spaces: { ada, ben } } = JSON.parse(line);
  chrome = await openChrome({ width: 1280, height: 820, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
  const js = (code) => chrome.run(code, undefined, undefined, 8000), shot = async (name) => process.env.SHOTS && (await Bun.sleep(2500), chrome.shot(path.join(process.env.SHOTS, `${name}.png`)));
  /** The door, once it can be pressed: a page that has just loaded takes no press while it fades in. */
  const door = () => js(`(() => { const b = document.querySelector(".vd"), r = b?.getBoundingClientRect(); return r && r.width && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { words: [...b.querySelectorAll("b, .vd-words span, em")].map((n) => n.textContent).join(" "), x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
  const enter = async (one) => { await chrome.go(one.enter); await until(() => js(`location.origin === ${JSON.stringify(one.at)} && Boolean(window.VoidField && window.VoidVisit)`)); return until(door); };
  const looks = () => js(`getComputedStyle(document.documentElement).getPropertyValue("--ground").trim()`);
  let there = ben; // whose space is visited
  /** The page that stands in the visit: what it has to say from its own side. */
  const inside = (code) => chrome.frames(`location.origin === ${JSON.stringify(there.at)} && /^\\/(front|matrix)/.test(location.pathname) ? (async () => ({ v: await (${code}) }))() : undefined`).then((all) => all.find((v) => v && "v" in v)?.v);

  // ---- Two spaces ----
  const his = await enter(ben), dark = await looks();
  await shot("ben-home");
  check("Ben has a door to Ada's space, and what he may do is on it", /Ada's space Ada shares it with you\. You can edit\./.test(his?.words), his);
  const hers = await enter(ada), bright = await looks();
  await shot("ada-home");
  check("Ada has one to his", /Ben's space Ben shares it with you\. You can look\./.test(hers?.words), hers);
  check("each space has its own look", dark === "#071a22" && bright === "#fff6ea", [dark, bright]);

  // ---- In, and home again ----
  const before = await js(`(window.stays = {}, JSON.stringify(VoidField.camera()))`);
  await chrome.click(hers.x, hers.y);
  const edge = () => js(`(() => { const d = document.querySelector("#visit")?.contentDocument; return d?.querySelector("header") ? { words: d.querySelector("header").innerText.replace(/\\s+/g, " "), here: d.querySelector("iframe").classList.contains("here"), focus: d.activeElement?.innerText } : null; })()`);
  const seen = await until(edge, (e) => e?.here);
  await Bun.sleep(700);
  await shot("visit");
  check("a press goes in: Ada's own edge says whose space it is", seen?.here && /Ben's space Ben shares it with you\. You can look\. Home/.test(seen.words), seen);
  check("in it stands Ben's space, in Ben's look", (await until(() => inside(`location.pathname === "/matrix" && getComputedStyle(document.documentElement).getPropertyValue("--ground").trim()`), (v) => v === "#071a22")) === "#071a22", await inside(`location.pathname`));
  check("who may look has nothing to write with", (await inside(`document.body.dataset.visitor + Boolean(document.querySelector("#new-note"))`)) === "seefalse", await inside(`document.body.dataset.visitor`));
  check("and meanwhile nothing behind it can be pressed", await js(`[...document.body.children].every((el) => el.id === "visit" || el.tagName === "SCRIPT" || el.inert)`));

  // ---- What the visited space tries ----
  check("it cannot read the space it is seen from", (await inside(`(() => { try { return top.document.title; } catch { return "refused"; } })()`)) === "refused");
  check("nor the edge", (await inside(`(() => { try { return parent.document.title; } catch { return "refused"; } })()`)) === "refused");
  await inside(`(() => { try { top.location = "https://elsewhere.example/"; } catch {} try { window.open("https://elsewhere.example/"); } catch {} parent.postMessage({ t: "void-home" }, "*"); top.postMessage({ t: "void-home" }, "*"); return 1; })()`);
  await Bun.sleep(600);
  check("nor lead the window away, nor end the visit", (await js("location.origin")) === ada.at && (await edge())?.here && !(await chrome.tab(/elsewhere/)));
  check("nor ask for the owner's things with her sign-in", (await inside(`fetch(${JSON.stringify(ada.at)} + "/api/things", { credentials: "include" }).then((r) => r.text()).catch(() => "refused")`)) === "refused");
  await js(`document.querySelector("#visit").contentDocument.querySelector("button").click()`);
  check("Home comes back to the same place", (await until(() => js(`!document.querySelector("#visit") && Boolean(window.stays) && JSON.stringify(VoidField.camera()) === ${JSON.stringify(before)} && !document.querySelector("[inert]")`))) === true);
  await until(door);
  const again = await door();
  await chrome.click(again.x, again.y);
  await until(edge, (e) => e?.here);
  await chrome.key("Escape");
  check("and so does Escape", (await until(() => js(`!document.querySelector("#visit")`))) === true);

  // ---- Somebody who was not invited ----
  await js(`(() => { const f = document.createElement("iframe"); f.id = "try"; f.src = "/visit/0123456789abcdef"; document.body.append(f); })()`);
  check("a door that was not given leads nowhere", /not here any more/.test(await until(() => js(`document.querySelector("#try").contentDocument?.body?.innerText`), (t) => /door/.test(t))));

  // ---- Taken back ----
  const share = await js(`fetch("/api/doors/").then((r) => r.json()).then((d) => d.shares[0].id)`);
  await enter(ben).catch(() => {}); // the link was used: he is signed in still
  await chrome.go(`${ben.at}/matrix`);
  check("Ben is still signed in, and his door is there", Boolean(await until(door)));
  const sid = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "ada/state/human_sessions.json"), "utf8")))[0];
  const adas = (route, body) => fetch(`http://127.0.0.1:${new URL(ada.at).port}/api/${route}`, { method: body ? "POST" : "GET", headers: { cookie: `void_session=${sid}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());

  // ---- He writes in her space ----
  there = ada;
  const his2 = await until(door);
  await chrome.click(his2.x, his2.y);
  check("Ben is in Ada's space, and may write there", (await until(() => inside(`Boolean(window.VoidField && document.querySelector("#new-note")) && document.body.dataset.visitor`))) === "edit");
  await until(edge, (e) => e?.here);
  await Bun.sleep(700);
  /** Where a place in her page is in the window: her page stands in the edge, the edge in his. */
  const outer = () => js(`(() => { const a = document.querySelector("#visit").getBoundingClientRect(), b = document.querySelector("#visit").contentDocument.querySelector("iframe").getBoundingClientRect(); return { x: a.x + b.x, y: a.y + b.y }; })()`);
  const button = await inside(`(() => { const r = document.querySelector("#new-note").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), at = await outer();
  await chrome.click(at.x + button.x, at.y + button.y);
  const note = () => adas("things").then((d) => d.things.find((t) => t.kind === "void-note"));
  check("New note puts one on her canvas", Boolean(await until(note)));
  /** Where something in the note's face is on the screen: the face in his frame in her page in the edge. */
  const inNote = async (what) => {
    const at = (await chrome.frames(`document.querySelector(".n") ? (() => { const r = document.querySelector(${JSON.stringify(what)})?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })() : undefined`)).find(Boolean);
    const face = at && await inside(`(() => { const f = document.querySelector('.va[data-id^="note-"] iframe'), r = f?.getBoundingClientRect(); return r?.width ? { x: r.x, y: r.y, z: r.width / f.offsetWidth } : null; })()`);
    const out = face && await outer();
    return out && { x: out.x + face.x + at.x * face.z, y: out.y + face.y + at.y * face.z };
  };
  const press = async (what) => { const at = await until(() => inNote(what)); await Bun.sleep(600); const now = (await inNote(what)) ?? at; if (now) await chrome.click(now.x, now.y); };
  await press(".row button");
  await press("textarea");
  await chrome.type("Hello from Ben");
  await shot("visit-writing");
  await press(".keep");
  const kept = await until(note, (n) => n?.data.text);
  check("his words stand in her space, with his name", kept?.data.text === "Hello from Ben" && kept.data.by.name === "Ben" && kept.data.by.visitor === true, kept?.data);
  await shot("visit-note");

  const r = await adas("doors/take_back", { share });
  check("Ada takes it back, and the door goes from his canvas by itself", r.ok && (await until(() => js(`!document.querySelector(".vd")`))) === true);
  await shot("ben-after");
  check("and his visit is over in front of his eyes", /This visit is over/.test(await until(() => inside(`document.querySelector("p")?.textContent`), (t) => /over/.test(t))), await inside(`location.pathname`));
  const errors = chrome.errors.filter((e) => !/WebGL|jsdelivr/.test(e));
  check("the pages had no errors", !errors.length, errors);
} finally {
  await chrome?.close();
  both.kill("SIGTERM");
  await over;
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
