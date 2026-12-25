/**
 * A link from a chat opens its place in Void: a card, a question, a talk, a terminal; what is gone is said in words, once, and nothing is pressed.
 * A real Chrome, the real cards, questions and links, on a made-up day. Large first, then a phone of 360 x 780, as everybody has it and in the world view.
 * `bun web/app/checks/links.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures. The way through the sign-in is in away.mjs.
 */
import { createLinks } from "../../../bridge/links.mjs";
import { createQuestions } from "../../../bridge/questions.mjs";
import { pathTo, placeOf } from "../src/address.ts";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const RULE = "─".repeat(60), THIN = "╌".repeat(60);
const screenOf = (command) => `${RULE}\n Bash command · from the general-purpose agent\n\n Empty the cellar\n${THIN}\n │ ${command}\n${THIN}\n\n │ This command needs your approval\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n tab to amend · esc to cancel\n`;
const TERMINALS = [{ id: "t9x6", label: "Akasha" }, { id: "ryzen/t52q", label: "Far" }]; // as runningHcTerminals gives them

let failed = 0, kept = 0;
for (const view of ["", "phone", "world"]) {
  const phone = Boolean(view), world = view === "world";
  const [W, H] = phone ? [360, 780] : [1400, 900], pressed = [];
  let page, me = { id: "ada", role: "owner" };
  const q = createQuestions({ settle: 30, onEvent: (e) => page?.push(e), whoIs: async (a, where) => ({ name: where ? "Akasha" : "Claude", color: "#E9C62F" }) });
  /** A terminal that waits, with what stands on its screen. Null: it goes on working. */
  const waits = (address, msg, screen, own = false) => q.waits(address, { address, cols: 200, status_ms: Date.now(), status: msg ? { state: "blocked", kind: "permission", msg } : { state: "working" } }, { own, screen: async () => screen, press: async (key, may) => (may(screen) ? (pressed.push(address), true) : false) });
  const answer = async (url, req) => {
    if (url.pathname === "/api/hc/terminals") return me.role === "owner" ? Response.json({ ok: true, terminals: TERMINALS }) : Response.json({ ok: false, error: "owner_only" }, { status: 403 });
    if (url.pathname === "/api/crew" && me.role !== "owner") return Response.json({ ok: false, error: "owner_only" }, { status: 403 });
    if (req.method === "POST" && /questions|act$/.test(url.pathname)) posts.push([url.pathname, await req.clone().json()]);
    return q.handleHttp(req, url, { human: me });
  }, posts = [];
  page = await openDay({ width: W, height: H, terminal: true, answer });
  const { chrome } = page, { run, send } = chrome;
  const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
  const soon = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(40); } };
  const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${String(++kept).padStart(2, "0")}-${view && `${view}-`}${name}.png`) : null);
  const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${view && `${view}: `}${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
  /** The links as the copilot gets them. */
  const links = createLinks({ origin: page.url.origin, card: (id) => (page.canvas.list().some((c) => c.id === id || c.id === `thing:${id}`) ? id : null), agents: async () => [{ id: "a1" }, page.lead], terminal: (a) => TERMINALS.some((t) => t.id === a), waits: q.at });
  const led = async (to) => { await run("window.before = true"); await page.open(to.slice(to.indexOf("?"))); await soon(() => js("!window.before && location.search === ''"), Boolean, 20_000); await soon(() => js(`document.body.classList.contains("field-open")`)); await Bun.sleep(700); };
  const link = async (about) => (await links.to(about)).link;
  const note = () => js(`document.querySelector(".lk")?.innerText.replace(/\\s+/g, " ") ?? null`), sheet = () => js(`(() => { const e = document.querySelector(".qn"); return e?.checkVisibility() ? e.innerText : null; })()`);
  const cardAt = (id) => js(`(() => { const e = document.querySelector('${phone ? ".ow-card" : ".va"}[data-id="${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top, 0) + 30); return { form: e.dataset.form ?? null, left: r.left, right: r.right, top: r.top, bottom: r.bottom, seen: e.contains(t) }; })()`);
  const inSight = (r) => r && r.left >= -1 && r.right <= W + 1 && r.top >= 0 && r.top < H * 0.6 && r.seen && r.form !== "short" && r.form !== "line";
  /** The card that floats in front in the world view. */
  const front = () => js(`(() => { const row = document.querySelector(".pw-row"), list = row.children[Math.round(row.scrollLeft / row.clientWidth)].querySelector(".pw-room"); return [...list.children].findLast((p) => p.offsetTop <= list.scrollTop + list.clientHeight * .45)?.dataset.card; })()`);
  const fold = async () => { await run("document.querySelector('.cs-fold').click()"); await soon(small); await Bun.sleep(400); };
  const tab = () => js(`window.VoidUnit.aim()`), small = () => js(`document.querySelector("#copilot-strip").classList.contains("small")`);
  try {
    if (phone) { await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); }
    if (world) { await page.open("?phone=world"); await soon(() => js(`Boolean(document.querySelector(".pw-page"))`)); }

    // ---- A card ----
    await check("the address tells no name", /^\?at=card-[0-9a-z]{8}$/.test(new URL(await link("train")).search) && !(await link("train")).includes("train"), await link("train"));
    for (const id of ["train", "roof", "table"]) {
      await led(await link(id));
      const at = await soon(() => cardAt(id), inSight);
      await check(`a card's link opens at the card, unfolded: ${id}`, inSight(at) && (await note()) === null, [at, await note()]);
      if (world) { // what changes in its first seconds takes the page to the first card, unless somebody was led elsewhere
        await page.things.tool("thing_put", { id: "garden", data: { problem: `It is dark at night, and ${id} waits` } }, "copilot"); await Bun.sleep(600);
        await check("and it is the one in front behind its page, not the first card, nor the one before", (await front()) === id, await front());
      }
    }
    await shot("card");
    if (phone) await check("there it is the top of its own tab", (await tab()).card?.id === "table" && !(await small()), await tab());

    if (phone) {
      await run(`window.VoidUnit.watch({ id: "table", title: "A table for Sunday" }, "t9x6")`); await soon(() => js(`!document.querySelector(".ow-card")`));
      await led(await link("table"));
      await check("also when a terminal was left open in that tab", inSight(await soon(() => cardAt("table"), inSight)), await tab());
    }

    // ---- A card's own question, with choices ----
    if (world) {
      const LONG = ["Outside by the water, also when it is windy, because the children can run around there until the food comes", "At the window", "Neither: ask the restaurant beside the old lighthouse, https://lighthouse.example/a-table-for-eight-people-on-sunday"];
      await page.things.tool("thing_put", { id: "table", data: { ask: { text: "Where shall the eight of you sit on Sunday, now that the usual place is full?", options: LONG, recommend: LONG[0] } } }, "copilot");
      const stand = (where) => js(`(() => { const box = document.querySelector('${where}'), ask = box?.querySelector(".vt-ask")?.getBoundingClientRect(); return box && { ask: ask && [ask.top, ask.bottom], buttons: [...box.querySelectorAll(".vt-choices button")].map((b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2, whole: b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight, free: [r.top + 4, r.bottom - 4].every((y) => b.contains(document.elementFromPoint(r.left + r.width / 2, y))) }; }) }; })()`);
      const well = (w) => (s) => s?.ask?.[0] >= 0 && s.buttons.length === 3 && s.buttons.every((b) => b.l >= 16 && b.r <= w - 16 && b.b - b.t >= 44 && b.whole && b.free);
      for (const [w, theme] of [[360, "day"], [390, "night"]]) {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: H, deviceScaleFactor: 2, mobile: true });
        await led(await link("table"));
        await run(`document.documentElement.dataset.theme = "${theme}"`); await Bun.sleep(500); // the colours change softly
        const opened = await soon(() => stand('.ow-card[data-id="table"]'), well(w), 6000);
        await check(`${w} wide, ${theme}: the question and all its long choices are in sight at once`, well(w)(opened), opened);
        await shot(`choices-${w}-${theme}`);
        await fold();
        const floats = await soon(() => stand('.pw-page[data-card="table"]'), well(w), 6000);
        await check(`${w} wide, ${theme}: and on the card that floats`, well(w)(floats), floats);
        await shot(`choices-${w}-${theme}-floats`);
      }
      const b = (await stand('.pw-page[data-card="table"]')).buttons, tap = async (x, y) => { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await Bun.sleep(30); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
      await chrome.click(b[1].x, (b[0].b + b[1].t) / 2); await Bun.sleep(700); // exactly there: Chrome takes a finger to the nearest button
      await check("a press between two choices answers nothing, and opens no talk", await small() && !posts.length, [posts, await small()]);
      if (!await small()) await fold();
      await tap(b[1].x, b[1].y);
      await soon(() => posts.length, Boolean, 4000); await Bun.sleep(600);
      await check("a finger on a choice of the card that floats sends it, and opens no talk", posts.length === 1 && posts[0][1].args?.text === "At the window" && await small(), [posts, await small()]);
      await shot("chosen");
      posts.length = 0;
      await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
    }
    await page.things.tool("thing_put", { id: "table", data: { ask: { text: "At the window, or outside by the water?", options: ["At the window", "Outside, by the water"], recommend: "Outside, by the water" } } }, "copilot");
    await led(await link("table"));
    const at = phone ? '.ow-card[data-id="table"]' : '.va[data-id="table"]', choices = () => js(`[...document.querySelectorAll('${at} .vt-choices button')].map((b) => { const r = b.getBoundingClientRect(); return { says: b.innerText.replace(/\\s+/g, " "), x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height, free: b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; })`);
    const two = await soon(choices, (c) => c?.length === 2 && c.every((b) => b.free));
    await check("each choice is a button, first what the copilot would say, and the link pressed none", two?.map((b) => b.says).join(" | ") === "Outside, by the water I would say this | At the window" && two.every((b) => b.free && b.h >= 40) && !posts.length, [two, posts]);
    await shot("choices");
    await chrome.click(two[1].x, two[1].y);
    await soon(() => posts.length);
    await check("a press sends exactly those words, with the question they are for", JSON.stringify(posts) === JSON.stringify([["/api/things/act", { id: "table", name: "answer", args: { text: "At the window", question: "At the window, or outside by the water?" } }]]), posts);
    posts.length = 0;
    await led(await link("photos")); await soon(() => cardAt("photos"), inSight);
    await run(`window.VoidField.pan(-3000, 0)`); await Bun.sleep(300);
    await page.open(); await Bun.sleep(900);
    await check("loaded again it opens nothing by itself", (await js("location.search")) === "" && (await note()) === null);
    await page.things.tool("thing_remove", { id: "letter" }, "copilot");
    await led(pathTo(placeOf("card", "letter")));
    await check("a card that is gone is said so, over the Void as it is", /not here any more, or not open to you/.test(await note()) && (await js(`document.querySelectorAll(".va").length`)) > 3, await note());
    await shot("gone");
    await run(`document.querySelector(".lk button").click()`);
    await check("and the word goes when it is closed", (await soon(note, (n) => n === null)) === null);

    await run(`fetch("/api/things/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "photos", name: "verdict", args: { happy: true } }) })`);
    await soon(() => !page.canvas.list().some((c) => JSON.stringify(c.spec).includes('"photos"')));
    await soon(() => posts.length); posts.length = 0;
    await led(pathTo(placeOf("card", "photos")));
    await check("a card that is finished and was read: its name, that it is finished, and what came of it", /The photos of the summer” is finished\. All 412 photos/.test(await note()), await note());
    await shot("finished");

    // ---- A question ----
    await led(pathTo("question"));
    await check("a question that is over: so it says, and that nothing waits", /settled already\. Nothing waits for you now\./.test(await note()) && (await sheet()) === null, [await note(), await sheet()]);
    waits("t9x6", "approve Bash: rm -rf /srv/other", screenOf("rm -rf /srv/other")); waits("t1", "approve Bash: docker compose down", screenOf("docker compose down"), true);
    await soon(async () => (await q.list()).more === 1);
    await led(await link("question"));
    const first = await soon(sheet) ?? await js(`({ note: document.querySelector(".lk")?.innerText ?? null, at: location.href, title: document.title, sheet: document.querySelector(".qn")?.outerHTML.slice(0, 300) ?? null, role: window.VoidViewer?.()?.role ?? null })`);
    await led(await link("t9x6"));
    const other = await soon(sheet);
    await led(pathTo("question"));
    const own = await soon(sheet);
    await check("a question's link brings that question, with its buttons, and not another that waits, too", /Akasha/.test(other) && /srv\/other/.test(other) && /A helper of Claude/.test(own) && /docker compose down/.test(own) && /Don’t allow\s+Allow/.test(own) && typeof first === "string", [first, other, own]);
    await shot("question");
    waits("t1", null, "", true);
    await led(pathTo("question"));
    await check("the linked one is over and another waits: both are said", /settled already\. Something else waits/.test(await note()) && /srv\/other/.test(await soon(sheet)), [await note(), await sheet()]);
    await shot("settled");
    waits("t9x6", null, "");

    // ---- A terminal ----
    waits("t1", "approve Bash: docker compose down", "something else · esc to cancel", true);
    await soon(async () => (await q.list()).question);
    await led(pathTo("terminal"));
    await check("Claude's terminal opens at the question that only it can take, and the sheet is not before it", (await soon(() => js(`document.body.classList.contains("chat-terminal")`))) && (await sheet()) === null && page.shell.to.at(-1) === "t1", [await sheet(), page.shell.to]);
    await shot("terminal");
    await run(`document.querySelector(".cs-term-back").click()`);
    await check("back from it, the question still waits", /docker compose down/.test(await soon(sheet)));
    await led(await link("t9x6"));
    await check("another terminal opens itself, not Claude's", (await soon(() => js(`document.querySelector("#void-workbench:not([hidden]) .wb-pane.picked .wb-pane-id")?.textContent ?? null`), (a) => a === "t9x6")) === "t9x6" && page.shell.to.at(-1).startsWith("t9x6") && (!phone || await js(`[...document.querySelectorAll(".wb-pane:not([hidden])")].every((p) => p.offsetTop >= document.querySelector(".wb-pane.picked").offsetTop)`)), page.shell.to);
    await shot("other-terminal");
    waits("t1", null, "", true);
    await led(pathTo(placeOf("terminal", "t77z")));
    await check("one that has ended is said so", /terminal has ended/.test(await soon(note)), await note());

    // ---- A talk ----
    await led(await link("a1"));
    await check("an agent's talk opens", JSON.stringify(await soon(tab, (a) => a?.id === "a1")).includes('"to":"agent"') && !(await small()), [await tab(), await small()]);
    await shot("talk");
    await led(await link("talk"));
    await check("Claude's talk opens", (await soon(tab, (a) => a?.to === "claude"))?.to === "claude" && !(await small()), await tab());
    await led(pathTo(placeOf("talk", "nobody")));
    await check("an agent that is gone is said so, and Claude is there instead", /not here any more/.test(await note()) && (await tab()).to === "claude", [await note(), await tab()]);

    // ---- What is no place ----
    for (const bad of ["https://evil.example", "card-", "card-TRAIN123", "<img src=x onerror=window.bad=1>", "admin"]) {
      await led(`/matrix?at=${encodeURIComponent(bad)}`);
      if (!/leads to no place/.test(await note()) || (await js("window.bad ?? null"))) await check(`no place: ${bad}`, false, await note());
    }
    await check("an address that is no place leads nowhere, and Void is there", (await js(`document.querySelectorAll(".va").length`)) > 3);
    await check("no link pressed anything", pressed.length === 0 && posts.length === 0, [pressed, posts]);

    // ---- Somebody else with the owner's links ----
    waits("t9x6", "approve Bash: rm -rf /srv/other", screenOf("rm -rf /srv/other")); await soon(async () => (await q.list()).question);
    const owners = [await link("t9x6"), await link("a1"), pathTo(placeOf("terminal", "t9x6"))];
    me = { id: "bob", role: "collaborator" }; page.me.role = "collaborator";
    for (const to of owners) { await led(to); if (!/not here any more, or not open to you/.test(await note()) || /srv|Akasha|Book/.test(`${await note()} ${await sheet()}`)) await check(`a stranger: ${to}`, false, [await note(), await sheet()]); }
    await check("somebody else sees the same with a link as without, and one answer for what is not theirs", (await sheet()) === null && (await tab()).to === "claude" && !(await js(`document.querySelector("#void-workbench:not([hidden])") !== null`)));
    await check("no script of the page failed", !chrome.errors.length, chrome.errors);
  } catch (e) { failed++; await shot("broke"); console.log(`FAIL ${view && `${view}: `}${e.stack}`); }
  q.close(); page.close();
}
console.log(failed ? `${failed} failed` : "links.mjs: all well");
process.exit(failed ? 1 : 0);
