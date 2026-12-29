/**
 * Files that go along with the words, in a real Chrome at the size of a computer and of a phone (360 wide), by day and by night:
 * `bun web/app/checks/attach.mjs`, after `bun run build`. The other end is made up; bridge/attached.test.mjs has the real one.
 * SHOTS=<folder> keeps pictures. The phone's own choice of camera, photos and files only a real phone shows.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const same = (what, seen, wanted) => check(what, JSON.stringify(seen) === JSON.stringify(wanted), seen);

/** A picture of a hill, with noise in it so that it stays large. */
function picture(w, h, sky, noise = 0) {
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set((y > h * 0.55 - (h / 7) * Math.sin(x / (w / 7)) ? [70, 104, 92] : sky.map((v) => Math.min(255, v + Math.round((60 * y) / h)))).map((v) => v - Math.floor(Math.random() * noise)), y * (w * 3 + 1) + 1 + x * 3);
  const part = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-attach-")), at = (name) => path.join(dir, name);
fs.writeFileSync(at("hill.png"), picture(320, 240, [150, 180, 220]));
fs.writeFileSync(at("evening.png"), picture(240, 320, [190, 130, 90]));
fs.writeFileSync(at("large photo.png"), picture(640, 480, [150, 180, 220], 60));
fs.writeFileSync(at("The plan for the garden, with all the lamps and their places.pdf"), "%PDF-1.4");
fs.writeFileSync(at("list.csv"), "a,b");
for (const name of ["film.mov", "broken.jpg"]) fs.writeFileSync(at(name), Buffer.alloc(8 * 1024 * 1024 + 1));
const PLAN = "The plan for the garden, with all the lamps and their places.pdf";

const now = "2030-01-01T10:00:00Z", agent = { id: "a1", title: "Garden", type: null, model: null, state: "working", started_at: now, ended_at: null, last_at: now, doing: "", tool_calls: 1, steps: [], preview_url: null, estimate: null, report: null, now: "I am drawing the path.", news: "1", color: "#58B23E" };
const things = [{ id: "garden", kind: "note", data: { title: "The garden", agent: "a1" }, version: 1 }], cards = [{ id: "garden", title: "The garden", x: -170, y: -330, w: 340, h: 160, version: 1, spec: { root: "r", elements: { r: { type: "Thing", props: { id: "garden" }, children: [] } } } }];

for (const [size, width, height, theme] of [["computer", 1400, 900, "day"], ["computer by night", 1400, 900, "night"], ["phone", 360, 635, "day"], ["phone by night", 360, 635, "night"]]) {
  console.log(`-- ${size}`);
  const phone = width < 400, night = theme === "night";
  let takes = "all", refuses = null, wait = null, n = 0;
  const kept = new Map(), taken = [], messages = [], waiting = [];
  const page = await openVoid({ width, height, terminal: true, others: [{ id: "ben", name: "Ben", kind: "human" }], messages: [{ id: "a", from: "human", text: "Shall we do the garden?" }, { id: "b", from: "copilot", text: "Yes. Send me a picture of it, and I begin with the path." }], answer: async (url, req) => {
    const p = url.pathname;
    if (p === "/api/crew") return Response.json({ ok: true, agents: [agent] });
    if (p === "/api/crew/a1/log") return Response.json({ ok: true, at: 1, reset: true, entries: [], waiting });
    if (p === "/api/canvas") return Response.json({ ok: true, cards });
    if (p === "/api/things") return Response.json({ ok: true, things, kinds: [], live: {} });
    if (p === "/api/copilot/file" && req.method === "POST") {
      const bytes = Buffer.from(await req.arrayBuffer().catch(() => new ArrayBuffer(0))), id = `f${++n}`, name = url.searchParams.get("name");
      if (takes === "none") return Response.json({ ok: false, message: "The computer of this Void has too little room left for files." }, { status: 507 });
      kept.set(id, bytes); taken.push({ id, name, size: bytes.length });
      return Response.json({ ok: true, id, name });
    }
    if (p.startsWith("/api/copilot/file/")) {
      const id = p.split("/").at(-1);
      if (req.method === "DELETE") { kept.delete(id); return Response.json({ ok: true }); }
      return kept.has(id) ? new Response(kept.get(id), { headers: { "Content-Type": "image/png" } }) : new Response("no", { status: 404 });
    }
    if (p !== "/api/copilot/message") return null;
    const body = await req.json();
    await wait;
    if (refuses) return Response.json({ ok: false, ...refuses(body) }, { status: 502 });
    messages.push(body);
    const files = (body.files ?? []).map((id) => { const { name } = taken.find((t) => t.id === id); return { id, name, ...(name.endsWith(".png") && { picture: true }) }; });
    if (body.agent) { waiting.push({ at: new Date().toISOString(), words: body.text, files }); agent.news += "1"; page.push({ type: "crew" }); }
    page.say("human", body.text, { ...(files.length && { files }), ...(body.agent && { to: { id: "a1", title: "Garden" } }) });
    return Response.json({ ok: true });
  } });
  const { chrome, open, until, push, close } = page, { run, send, click, key, type } = chrome;
  if (phone) { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); }
  const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v)), rest = (ms = 260) => Bun.sleep(ms);
  const shot = async (name) => { if (process.env.SHOTS) { await rest(350); await chrome.shot(`${process.env.SHOTS}/attach-${size.replaceAll(" ", "-")}-${name}.png`); } };
  const box = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r && r.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`);
  const press = async (sel) => { const b = await box(sel); if (!b) throw new Error(`nothing to press: ${sel}`); const [x, y] = [b.x + b.w / 2, b.y + b.h / 2]; if (phone) for (const [t, touchPoints] of [["touchStart", [{ x, y }]], ["touchEnd", []]]) await send("Input.dispatchTouchEvent", { type: t, touchPoints }); else await click(x, y); await rest(); };
  const tray = () => js(`[...document.querySelectorAll(".cs-files .at-list li")].map((li) => [li.querySelector("img")?.alt ?? li.querySelector(".at-name").title, li.dataset.state])`);
  const field = () => js(`document.querySelector("#cs-input").value`), says = () => js(`[...document.querySelectorAll(".un-failed")].filter((e) => e.checkVisibility()).map((e) => e.innerText)`);
  const ready = (count) => until(async () => { const t = await tray(); return t.length === count && t.every(([, s]) => s === "ready"); }, `${count} files that are up`);
  /** What the phone's or the computer's own window for files gives back. */
  const choose = async (...names) => { const { result: { root } } = await send("DOM.getDocument"), { result: { nodeId } } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: "#cs-file" }); await send("DOM.setFileInputFiles", { nodeId, files: names.map(at) }); };
  const paste = (parts, sel = "#cs-input") => run(`(() => { const d = new DataTransfer(); ${parts}; return document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  const PASTED = `d.items.add(new File([Uint8Array.from(atob("${fs.readFileSync(at("hill.png")).toString("base64")}"), (c) => c.charCodeAt(0))], "image.png", { type: "image/png" }))`;
  const words = () => js(`(document.querySelector(${phone ? `".cs-sky-chat"` : `".ow:not(.ow-gone)"`})?.innerText ?? "")`);

  try {
    await run(`localStorage.clear()`).catch(() => {});
    await open();
    const dress = () => run(`document.documentElement.dataset.theme = ${JSON.stringify(night ? "night" : "day")}`);
    await dress();
    await until(() => js(`Boolean(document.querySelector("#cs-file-btn") && document.querySelector(".va"))`), "the line");

    // ---- The line itself ----
    const line = await js(`[...document.querySelectorAll("#cs-form > :is(button, #cs-input)")].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className, Math.round(r.width), Math.round(r.height), Math.round(r.left), Math.round(r.right)]; })`);
    await shot("line");
    check("the paperclip stands beside the microphone, and nothing lies on another or leaves the screen", line.findIndex(([id]) => id === "cs-file-btn") + 1 === line.findIndex(([id]) => id === "cs-mic-btn") && line.every(([, , , l, r], i) => l >= 0 && r <= width && (!i || l >= line[i - 1][4])), line);
    if (phone) check("each is as large as a thumb needs, and the field has room for words", line.every(([id, w, h]) => id === "cs-input" ? w >= 110 : w >= 44 && h >= 44), line);
    await run(`document.querySelector("#cs-file").addEventListener("click", (e) => { window.asked = [e.target.multiple, e.target.accept, e.target.hasAttribute("capture")]; e.preventDefault(); }, { once: true })`);
    await press("#cs-file-btn");
    same("a press asks for files of any kind, several at once, and leaves the choice of camera or photos to the phone", await js("window.asked"), [true, "", false]);

    // ---- Chosen, with words ----
    await choose("hill.png", PLAN);
    await ready(2);
    same("what was chosen stands above the words", (await tray()).map(([name]) => name), ["hill.png", PLAN]);
    const low = await js(`[...document.querySelectorAll("#cs-form > :is(button, #cs-input)")].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className, Math.round(r.top + r.height / 2), Math.round(r.width), Math.round(r.right)]; })`);
    check("below them the line is as it was: one row, with room for words", low.length === line.length && low.every(([id, y, w, r]) => Math.abs(y - low[0][1]) < 4 && r <= width && (id !== "cs-input" || w >= 110)), low);
    await run(`document.querySelector("#cs-input").focus()`);
    await type("Begin with the path");
    await shot("chosen");
    const spots = await js(`[...document.querySelectorAll(".cs-files li, #cs-input, .cs-send-btn")].map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right, r.height]; })`);
    check("above them, as a picture and a name, inside the screen", spots[0][1] <= spots[2][0] + 1 && spots.every(([t, b]) => t >= 0 && b <= height) && spots[0][4] >= 50 && spots[0][3] <= width, spots);
    check("the ending of a long name can be read", await js(`(() => { const n = document.querySelector(".cs-files .at-name"), li = n.closest("li").getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(n.lastChild); const e = r.getBoundingClientRect(); return n.textContent === "The plan for the g…\\u2009.pdf" && n.title.length > 40 && e.width > 0 && e.right <= li.right - 20; })()`));
    if (phone) check("× can be hit with a thumb", await js(`[...document.querySelectorAll(".at-off")].every((b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })`));
    await press(".at-list li:last-child .at-off");
    same("× takes one away, here and at Void", [(await tray()).map(([name]) => name), kept.has(taken.find((t) => t.name === PLAN).id)], [["hill.png"], false]);
    await choose(PLAN);
    await ready(2);
    await press(".cs-send-btn");
    await until(() => messages.length === 1, "the message");
    // Both went up at once, so either can have been there first.
    same("words and files go together, in their order", messages[0], { text: "Begin with the path", files: [taken.find((t) => t.name === "hill.png").id, taken.at(-1).id] });
    await until(async () => !(await tray()).length, "an empty line");
    same("the line is empty again", [await field(), await says()], ["", []]);
    await until(() => js(`document.querySelector(".at-sent img")?.naturalWidth > 0`), "the picture in the chat");
    await rest(500);
    await shot("sent");
    check("the chat shows the picture and the name with the words", (await words()).includes("Begin with the path") && (await js(`document.querySelector(".at-sent .at-name")?.title`)) === PLAN);
    await press(".at-sent button");
    check("a press makes the picture large", await js(`Boolean(document.querySelector("dialog.vt-big[open] img")?.naturalWidth)`));
    await press("dialog.vt-big .cr-close");
    await open(); await dress(); await until(() => js(`Boolean(document.querySelector("#cs-input"))`), "the line"); await run(`document.querySelector("#cs-input").focus()`); // on a phone this opens the chat
    await until(() => js(`document.querySelector(".at-sent img")?.naturalWidth > 0`), "the picture after loading again").catch(() => {});
    check("also after the page was loaded again", await js(`document.querySelector(".at-sent img")?.naturalWidth > 0 && document.querySelector(".at-sent img").src.includes("/api/copilot/file/")`));
    kept.delete(taken.find((t) => t.name === "hill.png").id);
    await open(); await dress(); await until(() => js(`Boolean(document.querySelector("#cs-input"))`), "the line"); await run(`document.querySelector("#cs-input").focus()`); // on a phone this opens the chat
    await until(() => js(`document.querySelector(".at-sent")?.innerText.includes("hill.png")`), "the name").catch(() => {});
    check("one that is gone with its terminal is only a name", await js(`document.querySelectorAll(".at-sent img").length === 0 && document.querySelector(".at-sent").textContent.includes("hill.png")`));

    // ---- Only files, dropped or pasted ----
    if (!phone) {
      await run(`window.sameLoad = true`);
      const [x, y] = [500, 300], data = { items: [], files: [at("evening.png"), at("list.csv")], dragOperationsMask: 1 };
      for (const t of ["dragEnter", "dragOver"]) await send("Input.dispatchDragEvent", { type: t, x, y, data });
      await rest(80);
      check("while files hang over the page the line says where they go", await js(`document.querySelector(".at-over")?.innerText.includes("Claude")`));
      if (process.env.SHOTS) await chrome.shot(`${process.env.SHOTS}/attach-${size.replaceAll(" ", "-")}-over.png`);
      await send("Input.dispatchDragEvent", { type: "drop", x, y, data });
      await ready(2);
      await rest(500);
      same("dropped anywhere they are attached, and the page stays", [(await tray()).map(([name]) => name), await js("window.sameLoad"), await js(`Boolean(document.querySelector(".at-over"))`)], [["evening.png", "list.csv"], true, false]);
      await run(`document.querySelector(".rm-handle").click()`); await rest(500);
      const room = await box("#void-room");
      for (const t of ["dragEnter", "dragOver", "drop"]) await send("Input.dispatchDragEvent", { type: t, x: room.x + room.w / 2, y: room.y + room.h / 2, data });
      await rest();
      same("over the chat that everybody reads nothing is taken, and the page stays", [(await tray()).length, await js("window.sameLoad")], [2, true]);
      await run(`document.querySelector(".rm-handle").click()`); await rest(500);
    } else { await choose("evening.png", "list.csv"); await ready(2); }
    await paste(PASTED);
    await ready(3);
    check("a picture from the clipboard is attached", (await tray())[2][0] === "image.png");
    const left = await paste(`${PASTED}; d.setData("text/plain", "a table"); d.setData("text/html", "<table>")`);
    same("words that bring a picture of themselves along stay words", [left, (await tray()).length], [true, 3]);
    await press(".cs-send-btn");
    await until(() => messages.length === 2, "files alone");
    same("files alone can be sent", [messages[1].text, messages[1].files.length], ["", 3]);
    await until(() => js(`document.querySelectorAll(".at-sent img").length === 2`), "both pictures").catch(() => {});
    await shot("only-files");
    check("and stand in the chat without an empty line of words", await js(`[...document.querySelectorAll(".ow-asked")].every((p) => p.innerText.trim())`));

    // ---- On the way ----
    await send("Network.enable"); await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 220_000 });
    await run(`document.querySelector("#cs-input").focus()`);
    await choose("large photo.png");
    await type("How is this one?");
    await until(() => js(`Number(document.querySelector(".at-ring circle:last-child")?.style.strokeDashoffset.replace("px", "") ?? 100) < 80`), "progress");
    const done = await js(`[100 - parseFloat(document.querySelector(".at-ring circle:last-child").style.strokeDashoffset), document.querySelector(".at-mark").getAttribute("aria-valuetext")]`);
    check("a ring on the picture says how much is there", done[0] > 0 && done[0] < 100 && /^\d+ %$/.test(done[1]), done);
    await press(".cs-send-btn");
    same("sent already, the words wait beside it until it is up", [messages.length, await field(), await js(`document.querySelector(".at-words")?.innerText`)], [2, "", "How is this one?"]);
    if (process.env.SHOTS) await chrome.shot(`${process.env.SHOTS}/attach-${size.replaceAll(" ", "-")}-on-the-way.png`);
    await run(`document.querySelector("#cs-input").focus()`);
    await type("And this comes after");
    if (phone) await press(".cs-send-btn"); else await key("Enter", "Enter", "\r"); // a phone's Enter adds a line
    await rest();
    same("what is written meanwhile does not overtake it", messages.length, 2);
    await until(() => messages.length === 4, "both", 15_000);
    same("both went, in their order", messages.slice(2).map((m) => [m.text, m.files?.length]), [["How is this one?", 1], ["And this comes after", undefined]]);
    // Taken away while it is on its way.
    await run(`document.querySelector("#cs-input").focus()`); await choose("large photo.png"); await type("Not this one");
    await press(".cs-send-btn"); await press(".at-off"); await rest();
    same("× in the middle stops it, and the words are back", [messages.length, await field(), (await tray()).length, await says()], [4, "Not this one", 0, []]);
    await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    // ---- It fails, and again ----
    takes = "none";
    await choose("hill.png");
    await until(async () => (await tray())[0]?.[1] === "failed", "the failure");
    await shot("failed");
    await until(() => js(`document.querySelector(".at-list").getAnimations({ subtree: true }).length === 0`), "the file to have the width for both"); // it grows for a fifth of a second
    const [again, off] = [await box("button.at-mark"), await box(".at-off")], thumb = phone ? 44 : 30;
    check("trying again and × each have their own room", again.w >= thumb && again.h >= thumb && again.x + again.w <= off.x + 1 && off.w >= thumb, [again, off]);
    same("the file stays, and one sentence says why", [await tray(), await says()], [[["hill.png", "failed"]], ["The computer of this Void has too little room left for files."]]);
    await press(".cs-send-btn");
    await until(async () => (await field()) === "Not this one", "the words are back").catch(() => {});
    same("sent anyway it tries again, and the words stay when it fails", [messages.length, await field(), (await tray())[0][1], (await says()).length], [4, "Not this one", "failed", 1]);
    takes = "all";
    await press("button.at-mark");
    await ready(1);
    same("a press on it tries again", await says(), []);
    refuses = () => ({ error: "unavailable", message: "Its computer does not answer right now. Try again in a moment." });
    await press(".cs-send-btn");
    await until(async () => (await says()).length, "why").catch(() => {});
    same("when it does not reach the agent, words and file are still here", [await field(), await tray(), await says()], ["Not this one", [["hill.png", "ready"]], ["Its computer does not answer right now. Try again in a moment."]]);
    const before = taken.length;
    refuses = (body) => { refuses = null; return { error: "files_gone", gone: body.files, message: "Some files have to be attached again." }; };
    await press(".cs-send-btn");
    await until(() => messages.length === 5, "the message after a restart");
    same("a Void that was restarted gets the file once more, by itself", [taken.length - before, messages[4].text, messages[4].files], [1, "Not this one", [taken.at(-1).id]]);
    await until(async () => !(await tray()).length, "an empty line");
    await choose("film.mov", "hill.png");
    await until(async () => (await tray()).map(([, s]) => s).join() === "failed,ready", "the large one");
    same("too large is said at once, without sending it", [await says(), taken.some((t) => t.name === "film.mov"), await js(`Boolean(document.querySelector("li:first-child button.at-mark"))`)], [["film.mov is too large. At most 8 MB can go along."], false, false]);
    await press(".at-list li:first-child .at-off");
    same("and goes with ×", [(await tray()).length, await says()], [1, []]);

    // ---- A photo over the limit ----
    check("under the limit a picture goes as it is", kept.get(taken.at(-1).id).equals(fs.readFileSync(at("hill.png"))));
    if (!night) {
      await choose("broken.jpg"); await until(async () => (await tray())[1]?.[1] === "failed", "the picture that is none");
      same("a picture that can not be read is too large, as before", await says(), ["broken.jpg is too large. At most 8 MB can go along."]);
      await press(".at-list li:last-child .at-off");
      const upNow = taken.length;
      // As a camera writes it: lying on its side (Exif 6), what is up at the left. Up is red, down is blue.
      await run(`void (async () => { const c = document.createElement("canvas"); c.width = 4400; c.height = 4200; const p = c.getContext("2d"), d = p.createImageData(4400, 4200), w = new Uint32Array(d.data.buffer);
        for (let i = 0; i < w.length; i++) { const n = Math.random() * 200 | 0, m = n + 55; w[i] = 0xff000000 | (i % 4400 < 2200 ? n << 16 | n << 8 | m : m << 16 | n << 8 | n); } // so much in it that 4096 is still too much
        p.putImageData(d, 0, 0);
        const plain = await new Promise((go) => c.toBlob(go, "image/jpeg", 1)), exif = Uint8Array.from([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
        const t = new DataTransfer(), photo = new File([plain.slice(0, 2), exif, plain.slice(2)], "The garden.v2.JPEG", { type: "image/jpeg" }); t.items.add(photo);
        document.querySelector("#cs-input").dispatchEvent(new ClipboardEvent("paste", { clipboardData: t, bubbles: true, cancelable: true })); window.heavy = photo.size; })()`);
      await until(() => taken.length > upNow, "the photo", 60_000); await ready(2);
      const heavy = await js(`window.heavy`), photo = taken.at(-1), bytes = kept.get(photo.id);
      check("a photo over the limit goes along, just under it, with the name of what it is now", heavy > 8 * 1024 * 1024 && photo.name === "The garden.v2.jpg" && photo.size <= 8 * 1024 * 1024 && photo.size > 5 * 1024 * 1024, [heavy, photo]);
      const seen = await run(`(async () => { const i = new Image(); i.src = "/api/copilot/file/${photo.id}"; await i.decode(); const c = document.createElement("canvas"); c.width = c.height = 9; const p = c.getContext("2d"); p.drawImage(i, 0, 0, 9, 9); const at = (y) => { const [r, , b] = p.getImageData(4, y, 1, 1).data; return r > b ? "red" : "blue"; }; return [i.naturalWidth, i.naturalHeight, at(1), at(7)]; })()`);
      check("the right way round, and as sharp as fits", seen[0] < seen[1] && Math.abs(seen[1] / seen[0] - 4400 / 4200) < 0.01 && seen[1] > 2000 && seen[1] < 4096 && seen[2] === "red" && seen[3] === "blue", seen);
      check("nothing but the picture is in it", !bytes.subarray(0, 4096).includes("Exif"));
      same("one sentence says so", await js(`[...document.querySelectorAll(".cs-files [role=status]")].map((e) => e.innerText)`), ["The photo was made smaller, so that it fits."]);
      await shot("smaller");
      await press(".at-list li:last-child .at-off");
      same("and goes with it", [(await tray()).length, await js(`document.querySelectorAll(".cs-files [role=status]").length`)], [1, 0]);
    }

    // ---- In an agent's tab ----
    await run(`dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { agent: "a1", card: null } }))`); await rest(600);
    same("in another tab they are not", (await tray()).length, 0);
    await choose("evening.png"); await ready(1);
    await run(`document.querySelector("#cs-input").focus()`); await type("This light");
    await press(".cs-send-btn");
    await until(() => messages.length === 6, "the words for the agent");
    same("an agent gets files in its own tab", messages[5], { text: "This light", agent: "a1", files: [taken.at(-1).id] });
    await until(() => js(`[...document.querySelectorAll(".un-talk .at-sent img")].some((i) => i.naturalWidth > 0)`), "the picture there").catch(() => {});
    await shot("agent");
    check("and its tab shows them", await js(`document.querySelector(".un-talk .at-sent img")?.naturalWidth > 0`));
    await run(`VoidUnit.home()`); await rest();
    same("what waits for Claude waited", (await tray()).map(([name]) => name), ["hill.png"]);
    await run(`VoidUnit.deliver("From a button in an answer")`); await rest();
    same("and does not slip out with a button in an answer", [messages.at(-1), (await tray()).length], [{ text: "From a button in an answer" }, 1]);
    await run(`VoidUnit.go({ to: "person", id: "ben", title: "Ben" })`); await rest();
    same("there is none to a person", await js(`document.querySelector("#cs-file-btn").checkVisibility()`), false);
    // Whoever leaves takes along what was not sent.
    const last = taken.findLast((t) => t.name === "hill.png").id; check("one waits at Void", kept.has(last));
    await chrome.go("about:blank");
    await until(() => !kept.has(last), "it is gone with them").catch(() => {});
    check("whoever leaves takes along what was not sent", !kept.has(last));
    const count = taken.length;
    await run("history.back()"); await until(() => js(`Boolean(document.querySelector("#cs-form"))`), "the page again"); await rest(600);
    const back = await tray(); // only where Chrome had put the page aside
    check("who comes back to the page as it was finds it there, and at Void", !back.length || (back[0][0] === "hill.png" && back[0][1] === "ready" && taken.length === count + 1 && kept.has(taken.at(-1).id)), back);
    if (!back.length) console.log("     (Chrome loaded it anew)");
    same("nothing went wrong in the page", chrome.errors, []);
  } catch (err) { failed++; console.log(`FAIL ${err.message}`, await tray().catch(() => null), await says().catch(() => null)); await shot("fail"); }
  await close();
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "attach: all passed");
process.exit(failed ? 1 : 0);
