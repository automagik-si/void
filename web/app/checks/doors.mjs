/**
 * Two blank spaces and one world in a real browser (scripts/two-spaces.mjs): each has its own look and a door to the other,
 * a press goes in and Home comes back, and the space behind the door can do nothing with the one it is seen from.
 * Ben joins the world by hand, with his invitation. One writes in the other's space by hand, and the other reads who did, takes back and undoes under
 * the card: the visit ends in front of the visitor's eyes. While the world stands still a press says so, and goes in by itself later.
 * SHOTS=<folder> keeps pictures.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openChrome } from "./chrome.mjs";

const root = path.resolve(import.meta.dir, "../../..");
if (!fs.existsSync(path.join(root, "web/matrix/dist/chat.js"))) { console.log("run bun run build in web/app first"); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-doors-page-"));
let failed = 0, chrome, adaChrome;
const check = (what, ok, seen) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); if (!ok) failed++; };
async function until(get, fine = Boolean, ms = 15_000) { let v; for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(80)) { v = await Promise.resolve().then(get).catch(() => undefined); if (fine(v)) return v; } return v; }
const both = spawn(process.execPath, [path.join(root, "scripts/two-spaces.mjs"), "--by-hand", "--dir", dir], { stdio: ["ignore", "pipe", "inherit"] });
const over = new Promise((r) => both.on("exit", r));
try {
  const line = await Promise.race([new Promise((r) => both.stdout.once("data", (d) => r(String(d)))), over.then(() => null)]);
  if (!line) throw new Error("the two spaces did not start");
  const { invitation, spaces: { ada, ben } } = JSON.parse(line);
  chrome = await openChrome({ width: 1280, height: 820, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
  const js = (code) => chrome.run(code, undefined, undefined, 8000), shot = async (name) => process.env.SHOTS && (await Bun.sleep(2500), chrome.shot(path.join(process.env.SHOTS, `${name}.png`)));
  /** The door, once it can be pressed: a page that has just loaded takes no press while it fades in. */
  const door = () => js(`(() => { const b = document.querySelector(".vd"), r = b?.getBoundingClientRect(); return r && r.width && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { words: [...b.querySelectorAll("b, .vd-words span, em")].map((n) => n.textContent).join(" "), x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
  const open = async (one) => { await chrome.go(one.enter); await until(() => js(`location.origin === ${JSON.stringify(one.at)} && Boolean(window.VoidField && window.VoidVisit)`)); };
  const enter = async (one) => { await open(one); return until(door); };
  const looks = () => js(`getComputedStyle(document.documentElement).getPropertyValue("--ground").trim()`);
  let there = ben; // whose space is visited
  /** The page that stands in the visit: what it has to say from its own side. */
  const inside = (code) => chrome.frames(`location.origin === ${JSON.stringify(there.at)} && /^\\/(front|matrix)/.test(location.pathname) ? (async () => ({ v: await (${code}) }))() : undefined`).then((all) => all.find((v) => v && "v" in v)?.v);

  // ---- Ben joins, with the invitation he was sent ----
  await open(ben);
  const form = () => js(`(() => { const f = document.querySelector("#world form"), at = (n) => { const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }; return f?.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) && f.closest("details").open ? { title: document.querySelector("#world summary").textContent, link: at(f.querySelector("input")), join: at(f.querySelector("button")), name: f.querySelectorAll("input")[1].value } : null; })()`);
  await until(() => js(`VoidAdd.show("person")`));
  await until(() => js(`document.querySelector("#world summary")?.checkVisibility()`));
  check("joining is one closed line under inviting somebody", !(await form()));
  await shot("ben-person");
  await js(`document.querySelector("#world summary").click()`);
  const asks = await until(form);
  await Bun.sleep(500);
  const ready = await form();
  check("a space in no world can join one, and nothing is shared yet", asks?.title === "Join a world" && asks.name === "Ben’s space" && !(await js(`document.querySelector("#share").checkVisibility()`)), asks);
  await shot("ben-join");
  await chrome.click(ready.link.x, ready.link.y);
  await chrome.type(invitation);
  await chrome.click(ready.join.x, ready.join.y);
  check("he brings his invitation, and is in", await until(() => js(`document.querySelector("#share").checkVisibility() && !document.querySelector("#world summary").checkVisibility()`)), await js(`document.querySelector("#add-panel").innerText`));
  await shot("ben-joined");
  await js(`fetch("/api/doors/share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handle: "ada@example.org", may: "see" }) }).then((r) => r.json())`);
  await js(`document.querySelector("#add-panel").hidePopover()`);

  // ---- Two spaces ----
  const his = await until(door), dark = await looks();
  await shot("ben-home");
  check("Ben has a door to Ada's space, and what he may do is on it", /Ada's space Ada shares it with you\. You can edit\./.test(his?.words), his);
  const hers = await enter(ada), bright = await looks();
  await shot("ada-home");
  check("Ada has one to his", /Ben[’']s space Ben shares it with you\. You can look\./.test(hers?.words), hers);
  check("each space has its own look", dark === "#071a22" && bright === "#fff6ea", [dark, bright]);

  // ---- In, and home again ----
  const before = await js(`(window.stays = {}, JSON.stringify(VoidField.camera()))`);
  await chrome.click(hers.x, hers.y);
  const edge = () => js(`(() => { const d = document.querySelector("#visit")?.contentDocument; return d?.querySelector("header") ? { words: d.querySelector("header").innerText.replace(/\\s+/g, " "), here: d.querySelector("iframe").classList.contains("here"), focus: d.activeElement?.innerText } : null; })()`);
  const seen = await until(edge, (e) => e?.here);
  await Bun.sleep(700);
  await shot("visit");
  check("a press goes in: Ada's own edge says whose space it is", seen?.here && /Ben[’']s space Ben shares it with you\. You can look\. Home/.test(seen.words), seen);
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

  // ---- From far away the door is still the way in ----
  const at0 = await until(door);
  for (let i = 0; i < 12 && !(await js(`Boolean(document.querySelector(".far .vd"))`)); i++) { await chrome.mouse("mouseWheel", at0.x, at0.y, { deltaX: 0, deltaY: 200, modifiers: 2 }); await Bun.sleep(150); }
  await Bun.sleep(700);
  const small = await js(`(() => { const r = document.querySelector(".far .vd")?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }; })()`);
  await shot("ada-far");
  if (small) await chrome.click(small.x, small.y);
  check("a press on the door goes in from far away, too", Boolean(small) && (await until(edge, (e) => e?.here, 8000))?.here === true, small);
  await chrome.key("Escape");
  await until(() => js(`!document.querySelector("#visit")`));

  // ---- The world stands still, and nobody is told: what is open stays open, and no answer comes ----
  const worldPid = Number(spawnSync("pgrep", ["-P", String(both.pid), "-f", "world/world.mjs"], { encoding: "utf8" }).stdout.trim());
  const reads = () => js(`(() => { const d = document.querySelector("#visit")?.contentDocument; return d?.querySelector("button") ? { words: d.querySelector("p").innerText, focus: d.activeElement?.innerText, frame: Boolean(d.querySelector("iframe")) } : null; })()`);
  process.kill(worldPid, "SIGSTOP");
  try {
    for (const time of ["first", "second"]) {
      const d = await until(door);
      await chrome.click(d.x, d.y);
      const said = await until(reads, (v) => /does not answer/.test(v?.words), 9000);
      check(`a press while the world is away says why, with the way home beside it (${time})`, /^The world does not answer now\. This opens by itself as soon as it is back\.$/.test(said?.words) && said.focus === "Home" && !said.frame, said);
      if (time === "second") break;
      await shot("visit-waits");
      await chrome.key("Escape");
      check("and Home leaves it", (await until(() => js(`!document.querySelector("#visit") && !document.querySelector("[inert]")`))) === true);
    }
  } finally { process.kill(worldPid, "SIGCONT"); }
  const back = Date.now(), came = await until(edge, (e) => e?.here, 20_000);
  check("once it is back she is in, without another press", came?.here === true && (await until(() => inside(`location.pathname`), (v) => v === "/matrix")) === "/matrix", came);
  console.log(`     in ${((Date.now() - back) / 1000).toFixed(1)} s after the world was back`);
  await chrome.key("Escape");
  await until(() => js(`!document.querySelector("#visit")`));

  // ---- Somebody who was not invited ----
  await js(`(() => { const f = document.createElement("iframe"); f.id = "try"; f.src = "/visit/0123456789abcdef"; document.body.append(f); })()`);
  check("a door that was not given leads nowhere", /not here any more/.test(await until(() => js(`document.querySelector("#try").contentDocument?.body?.innerText`), (t) => /door/.test(t))));
  check("and the way home is there, too", await js(`document.querySelector("#try").contentDocument.querySelector("button")?.innerText === "Home"`));

  // ---- Taken back ----
  const share = await js(`fetch("/api/doors/").then((r) => r.json()).then((d) => d.shares[0].id)`);
  await enter(ben).catch(() => {}); // the link was used: he is signed in still
  await chrome.go(`${ben.at}/matrix`);
  check("Ben is still signed in, and his door is there", Boolean(await until(door)));
  const sid = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "ada/state/human_sessions.json"), "utf8")))[0];
  const adas = (route, body) => fetch(`http://127.0.0.1:${new URL(ada.at).port}/api/${route}`, { method: body ? "POST" : "GET", headers: { cookie: `void_session=${sid}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());

  // ---- She shares with him anew while he is on his way: he comes again by himself ----
  await js(`fetch("/visit/" + document.querySelector(".vd").closest(".va").dataset.id.slice(5)).then((r) => r.text()).then((t) => { window.early = /\\/front#([\\w-]+)/.exec(t)[1]; })`);
  await js(`(() => { window.opened = []; new MutationObserver((all) => { for (const { target: t } of all) if (t.matches(".va.opening") && !opened.some((o) => o.id === t.dataset.id)) opened.push({ id: t.dataset.id, whole: !t.style.clipPath }); }).observe(document.querySelector("#void-field"), { subtree: true, attributes: true, attributeFilter: ["class"] }); })()`);
  await adas("doors/share", { handle: "ben@example.org", may: "edit" });
  check("an old pass brings his page the word to come again", (await js(`new Promise((done) => { addEventListener("message", (e) => { if (e.data?.t === "void-again") done(true); }); const f = document.createElement("iframe"); f.src = ${JSON.stringify(ada.at)} + "/front#" + window.early; document.body.append(f); setTimeout(done, 6000, false); }).then((ok) => { document.querySelector('iframe[src*="/front#"]').remove(); return ok; })`)) === true);

  // ---- He writes in her space ----
  there = ada;
  const drawn = await until(() => js(`opened`), (o) => o?.length);
  check("his new door is drawn from its corner, and does not stand there whole first", drawn?.length > 0 && drawn.every((o) => !o.whole), drawn);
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

  // ---- Ada, in a window of her own ----
  adaChrome = await openChrome({ width: 1280, height: 820, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
  const inHers = (code) => adaChrome.run(code, undefined, undefined, 8000), pic = async (name) => process.env.SHOTS && (await Bun.sleep(1500), adaChrome.shot(path.join(process.env.SHOTS, `${name}.png`)));
  await adaChrome.send("Network.setCookie", { name: "void_session", value: sid, url: ada.at, httpOnly: true });
  await adaChrome.go(`${ada.at}/matrix`);
  const guest = () => inHers(`document.querySelector(".va-guest")?.innerText.replace(/\\s+/g, " ") ?? ""`);
  const says = await until(guest);
  check("under the card stands who wrote it, when, and by which invitation", /^Ben edited this at \d\d:\d\d, by your invitation of today\. Take back Undo Keep$/.test(says), says);
  await inHers(`(VoidField.show({ card: document.querySelector(".va-guest").closest(".va").dataset.id }), 1)`);
  await pic("ada-line");
  /** Presses a button of the line with the mouse. */
  const pressed = async (word) => {
    const where = () => inHers(`(() => { const b = [...document.querySelectorAll(".va-guest button")].find((x) => x.textContent === ${JSON.stringify(word)}), r = b?.getBoundingClientRect(); return r && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
    const p = await until(where);
    if (p) await adaChrome.click(p.x, p.y);
    return Boolean(p);
  };
  await until(() => inHers(`VoidAdd.show("person")`));
  await until(() => inHers(`/is here now/.test(document.querySelector("#share").innerText)`));
  await inHers(`document.querySelector("#world details:last-of-type").open = true`);
  const folk = await until(() => inHers(`document.querySelector("#world details:last-of-type ul").innerText`), (t) => /Ben/.test(t));
  check("under \"A person\" she reads who is here, and as the keeper she has the people of the world", /Ben is here now/.test(await inHers(`document.querySelector("#share").innerText`)) && /Ada, who keeps this world/.test(folk) && /Remove/.test(folk), folk);
  await pic("ada-people");
  await inHers(`document.querySelector("#add-panel").hidePopover()`);
  await Bun.sleep(500);
  const r = await pressed("Take back");
  check("Ada takes it back, and the door goes from his canvas by itself", r && (await until(() => js(`!document.querySelector(".vd")`))) === true);
  await shot("ben-after");
  check("and his visit is over in front of his eyes", /This visit is over/.test(await until(() => inside(`document.querySelector("p")?.textContent`), (t) => /over/.test(t))), await inside(`location.pathname`));
  check("the line says so", /What you shared is taken back\. Undo Keep$/.test(await until(guest, (t) => /taken back/.test(t))), await guest());
  await pressed("Undo");
  check("Undo gives back what was there before: the note was his, so it goes", (await until(note, (n) => !n)) === undefined && (await until(() => inHers(`!document.querySelector(".va-guest")`))) === true, await note());
  await pic("ada-after");
  const errors = [...chrome.errors, ...adaChrome.errors].filter((e) => !/WebGL|jsdelivr/.test(e));
  check("the pages had no errors", !errors.length, errors);
} finally {
  await chrome?.close();
  await adaChrome?.close();
  both.kill("SIGTERM");
  await over;
  fs.rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
