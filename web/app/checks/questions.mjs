/**
 * What the copilot's program asks before it runs something, on the owner's page: a real Chrome, the real bridge/questions.mjs, and a
 * made-up terminal that asks. Large first, then a phone of 360 x 780. `bun web/app/checks/questions.mjs`, after `bun run build` here.
 * SHOTS=<folder> keeps pictures. `--port 7995` shows it on a made-up day instead, for a person to press.
 */
import { createQuestions } from "../../../bridge/questions.mjs";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";
import { openVoid } from "./void.mjs";

const WHY = "Dangerous rm operation on possibly-empty variable path: $S/* (empty variable can remove everything)";
const RULE = "─".repeat(60), THIN = "╌".repeat(60), quote = (t) => t.split("\n").map((l) => ` │ ${l}`).join("\n");
const PEOPLE = { a1: { name: "Book the train", color: "#33B58A" }, a2: { name: "Count the bills", color: "#7A63D8" } };
/** The painter of the ships takes its 3D from the network, which a check does not have: this one paints a disc in the ship's colour. */
const PAINTER = `export const POSE = { half: 2.2, up: .25 }; export const portrait = () => ""; export function dressPictures() {}
export function poses(color, turns, side) { const c = document.createElement("canvas"); c.width = side * turns.length; c.height = side * 2; const p = c.getContext("2d"); p.fillStyle = color; for (let i = 0; i < turns.length * 2; i++) { p.beginPath(); p.arc((i % turns.length + .5) * side, ((i / turns.length | 0) + .5) * side, side * .38, 0, 7); p.fill(); } return c; }`;

/** A terminal in which Claude Code asks, and the questions the bridge makes of it. */
function asking(tell) {
  const waits = [], t = {
    pressed: [], waits, person: null, me: { id: "ada", role: "owner" },
    screen: async () => { const w = waits[0]; return !w ? "❯ " : `${RULE}\n Bash command${w.agent ? " · from the general-purpose agent" : ""}\n\n ${w.what}\n${THIN}\n${quote(w.command)}\n${THIN}\n\n${quote(w.why)}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n${w.cut ? " ↑ 40 more lines\n" : ""}\n tab to amend · esc to cancel`; },
    async press(key, may) { await Bun.sleep(150); if (t.person) { t.person(); t.person = null; } if (!may(await t.screen())) return false; t.pressed.push({ "\r": "yes", "\x1b": "no" }[key]); waits.shift(); return true; },
    ask(w) { const one = { why: "", what: "Clear the old pictures", agent: null, ...w }; waits.push(one); q.heard({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: one.command, description: one.what }, ...(one.agent && { agent_id: one.agent, agent_type: "general-purpose" }) }, t); },
  };
  const q = createQuestions({ stood: () => t.stood ?? null, onEvent: (e) => tell(e), whoIs: async (a, where) => (where ? { name: where.includes("/") ? "Akasha on ryzen" : "Akasha", color: "#E9C62F" } : a ? PEOPLE[a] : { name: "Claude", color: "#FF8754" }) });
  /** Another terminal that waits, as `hc` tells it, with what stands on its screen. Null: it goes on working. */
  t.other = (address, status, screen = "", own = false) => q.waits(address, { address, cols: 200, status_ms: 1, status: status ? { state: "blocked", ...status } : { state: "working" } }, { own, screen: async () => screen, press: async (key, may) => { if (!may(screen)) return false; t.pressed.push(`${address} ${{ "\r": "yes", "\x1b": "no" }[key]}`); screen = "❯ "; return true; } });
  /** One of the copilot's that only `hc` knows of, and since when it stands still. */
  t.older = (status, screen, since, words = false) => { t.stood = status && { since, words }; t.other("t1", status, screen, true); };
  t.answer = async (url, req) => (url.pathname === "/matrix/portrait.js" && CHECKS ? new Response(PAINTER, { headers: { "Content-Type": "text/javascript" } }) : q.handleHttp(req, url, { human: t.me }));
  return t;
}
const CHECKS = !process.argv.includes("--port");
const SWEEP = { command: "S=$(echo /srv/pictures/old) && rm -rf $S/*", why: WHY, agent: "a1" }, CALM = { command: "docker compose up --detach album", what: "Start the album on this computer", why: "This command needs your approval" };

if (!CHECKS) {
  let page;
  const t = asking((e) => page?.push(e)), more = [SWEEP, { ...CALM, agent: "a2" }, { ...SWEEP, agent: null, what: "Clear the pictures that are there twice", command: `${Array.from({ length: 30 }, (_, i) => `echo "Looking at the folder of ${1990 + i}"`).join("\n")}\n${SWEEP.command}` }];
  page = await openDay({ browser: false, port: Number(process.argv[process.argv.indexOf("--port") + 1]) || 0, answer: async (url, req) => (url.pathname === "/" ? Response.redirect("/matrix", 302) : t.answer(url, req)) });
  let n = 0, busy = false;
  // One comes, then two at once, for as long as somebody looks.
  setInterval(() => { if (busy || t.waits.length) return; busy = true; setTimeout(() => { busy = false; t.ask(more[n++ % 3]); if (n % 3 === 2) t.ask(more[n++ % 3]); }, 3500); }, 500);
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { page.close(); process.exit(0); });
  console.log(`Preview: ${page.url}matrix`);
} else if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); } else {
  let failed = 0, kept = 0;
  for (const phone of [false, true]) {
    const [W, H] = phone ? [360, 780] : [1400, 900];
    let page;
    const t = asking((e) => page?.push(e)), open = { width: W, height: H, terminal: true, answer: t.answer };
    page = phone ? await openDay(open) : await openVoid({ ...open, messages: [{ id: "m0", from: "copilot", author: "Claude", text: "The album is nearly done." }] });
    const { chrome } = page, { run, send } = chrome;
    const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${String(++kept).padStart(2, "0")}-${phone ? "phone-" : ""}${name}.png`) : null);
    const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${phone ? "phone: " : ""}${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
    const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
    const soon = async (get, ok = Boolean, ms = 6000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(30); } };
    const notice = () => js(`(() => { const e = document.querySelector(".qn"); if (!e || !e.checkVisibility()) return null; const r = e.getBoundingClientRect(), b = [...e.querySelectorAll("footer button")].map((x) => { const r = x.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { says: x.innerText, x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, free: x.contains(at) }; }); return { text: e.innerText, top: r.top, bottom: r.bottom, left: r.left, right: r.right, focus: e.contains(document.activeElement), buttons: b, title: document.title }; })()`);
    const there = (words) => soon(notice, (n) => n?.text.includes(words)), gone = () => soon(notice, (n) => n === null);
    const press = async (says) => { const b = (await notice())?.buttons.find((x) => x.says === says); if (!b) return false; if (phone) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x, y: b.y }] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); } else await chrome.click(b.x, b.y); return true; };
    const enter = () => chrome.key("Enter", "Enter", "\r"), stands = () => Bun.sleep(1150), pressed = () => t.pressed.join();
    const leave = async () => { await run(`document.activeElement?.blur()`); }, field = () => run(`document.querySelector("#cs-input").focus()`);
    try {
      if (phone) { await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); }
      await page.open();
      await check("nothing is asked, and nothing stands there", (await notice()) === null && (await js("document.title")) === "Void");

      // ---- Somebody is writing ----
      await field(); await chrome.type("Put the lake first");
      t.ask(CALM);
      const first = await there("Start the album");
      await check("it stands there while one writes: who asks, what for, the command itself, why, two buttons", first?.text.includes("Claude wants to:") && first.text.includes(CALM.command) && first.text.includes(CALM.why) && first.buttons.map((b) => b.says).join() === "Don’t allow,Allow", first);
      await check("the field keeps the keyboard, and the title says that something waits", !first?.focus && /question waits/.test(first?.title) && !first.title.includes("album"), first);
      // With a keyboard Enter sends. A phone's Enter adds a line, and only the button sends: neither allows anything.
      const sends = async () => { await enter(); if (!phone) return; const [x, y] = await js(`(() => { const r = document.querySelector(".cs-send-btn").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); for (const [type, touchPoints] of [["touchStart", [{ x, y }]], ["touchEnd", []]]) await send("Input.dispatchTouchEvent", { type, touchPoints }); };
      await sends(); await stands(); await field(); await chrome.type("and then the hills"); await sends(); await Bun.sleep(300);
      await check("Enter in the field sends the words and allows nothing", pressed() === "" && page.sent.length >= 1 && (await notice()) !== null, [pressed(), page.sent]);
      await shot("while-writing");
      if (phone) {
        await send("Emulation.setDeviceMetricsOverride", { width: W, height: 440, deviceScaleFactor: 3, mobile: true }); await field(); await Bun.sleep(400);
        const n = await notice(), f = await js(`document.querySelector("#cs-input").getBoundingClientRect()`);
        await check("over the keyboard it leaves the field free, and both buttons can be reached", n && n.bottom <= f.y && n.top >= 0 && n.buttons.every((b) => b.free && b.h >= 44), [n, f]);
        await shot("keyboard");
        await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3, mobile: true });
      }
      await leave(); await Bun.sleep(300);
      const rest = await notice();
      if (phone) await check("it stands at the thumb, over what is open, with two large buttons", rest.bottom <= H && rest.top > H * 0.3 && rest.left >= 0 && rest.right <= W && rest.buttons.every((b) => b.free && b.h >= 52 && b.w >= 120 && b.y > H * 0.7), rest);
      else await check("both buttons can be pressed", rest.buttons.every((b) => b.free && b.h >= 44), rest);

      // ---- No script of the page answers ----
      await run(`(() => { const e = document.querySelector(".qn"), b = e.querySelector("[data-answer=allow]"); b.click(); b.dispatchEvent(new MouseEvent("click", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
      await Bun.sleep(300);
      await check("a script of the page cannot press", pressed() === "", pressed());
      await press("Allow");
      await check("a press on Allow does, and it leaves", (await gone()) === null && pressed() === "yes" && (await js("document.title")) === "Void", pressed());

      // ---- With the keyboard ----
      if (!phone) {
        await leave(); t.pressed.length = 0; t.ask(CALM);
        const alone = await there("Start the album");
        await enter(); await Bun.sleep(250);
        await check("when nobody writes it has the keyboard, and an Enter right after it came allows nothing", alone?.focus && pressed() === "" && (await notice()) !== null, [alone, pressed()]);
        await Bun.sleep(1000);
        await check("it says what the keys do", (await notice()).text.includes("Enter allows, Escape does not."));
        await enter();
        await check("an Enter on it, once it has stood there, allows", (await gone()) === null && pressed() === "yes", pressed());
        t.pressed.length = 0; t.ask(SWEEP); await there("Clear the old pictures"); await stands(); await enter();
        for (let i = 0; i < 6 && !(await js(`document.activeElement?.dataset.answer === "allow"`)); i++) await chrome.key("Tab", "Tab").then(() => run(`document.querySelector(".qn [data-answer=allow]").focus()`));
        await enter(); await Bun.sleep(400);
        await check("what may delete looks different, and Enter does not allow it, not on the button either", pressed() === "" && (await notice()).text.includes("may delete something for good") && (await js(`document.querySelector(".qn").dataset.good === "true"`)), [pressed(), await notice()]);
        await shot("delete");
        const LONG = { ...CALM, command: `${Array.from({ length: 11 }, (_, i) => `echo ${i}`).join("\n")}\ndocker compose up --detach album` };
        t.pressed.length = 0; await chrome.key("Escape"); await gone(); t.pressed.length = 0;
        await leave(); t.ask(LONG); await there("Start the album"); await stands(); await enter();
        const opened = await soon(notice, (n) => n?.text.includes("All 12 lines are here"));
        await enter(); await Bun.sleep(250);
        await check("Enter on what is not all in sight opens it, and a second right after it allows nothing", opened?.text.includes("--detach album") && pressed() === "" && (await notice()) !== null, [pressed(), opened]);
        await stands(); await enter();
        await check("a later one allows", (await gone()) === null && pressed() === "yes", pressed());
        t.pressed.length = 0; t.ask({ ...LONG, what: "It is all quite safe. ".repeat(40) }); const talks = await there("quite safe");
        await check("many kind words do not push the command away", (await js(`(() => { const p = document.querySelector(".qn pre").getBoundingClientRect(), w = document.querySelector(".qn-words").getBoundingClientRect(); return p.top >= w.top && p.bottom <= w.bottom; })()`)), talks);
        await stands(); await press("Allow without reading all");
        await check("the button works all the same, under its honest name", (await gone()) === null && pressed() === "yes", pressed());
        t.pressed.length = 0; await leave(); t.ask(SWEEP); await there("Clear the old pictures"); await stands();
        await chrome.key("Escape");
        await check("Escape does not allow", (await gone()) === null && pressed() === "no", pressed());
      }

      // ---- Two at once ----
      t.pressed.length = 0; await leave(); t.ask(SWEEP); t.ask({ ...CALM, agent: "a2" });
      const one = await soon(notice, (n) => n?.text.includes("one more waits"));
      await check("two at once: the first stands there and says that one more waits", one?.text.includes("Book the train wants to:") && one.text.includes(SWEEP.command), one);
      await stands(); await shot("two"); await press("Don’t allow");
      const two = await there("Count the bills wants to:");
      await press("Allow"); await Bun.sleep(250);
      await check("the next comes by itself, and a press meant for the first does not count for it", two && !two.text.includes("more wait") && pressed() === "no", [two?.text, pressed()]);
      await stands(); await press("Allow"); await gone();
      await check("each has its own answer", pressed() === "no,yes", pressed());

      // ---- The exact command ----
      const nasty = `echo "<img src=x onerror=window.bad=1>" && ls \u202Egpj.x\n${Array.from({ length: 40 }, (_, i) => `echo ${i} ${"y".repeat(60)}`).join("\n")}\n${SWEEP.command}`;
      t.pressed.length = 0; t.ask({ ...SWEEP, command: nasty }); await there("Clear the old pictures");
      const cutAt = await notice();
      await check("a long command shows how it begins, says that there is more, and so does the button", cutAt.text.includes("echo 1 ") && !cutAt.text.includes("echo 2 ") && cutAt.text.includes("Show all 42 lines") && cutAt.buttons[1].says === "Allow without reading all" && cutAt.buttons.every((b) => b.free) && cutAt.right <= W, cutAt);
      await shot("long");
      const fold = await js(`(() => { const r = document.querySelector(".qn-fold").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await chrome.click(fold.x, fold.y);
      const pre = await soon(() => js(`(() => { const e = document.querySelector(".qn pre"); return e && { text: e.textContent, picture: Boolean(e.querySelector("*")), bad: window.bad ?? null }; })()`));
      await check("the exact command, whole and as text, with what a page would hide", pre?.text === nasty.replace("\u202E", "⟨202E⟩") && !pre.picture && !pre.bad && (await notice()).text.includes("All 42 lines are here, scroll to read on") && (await notice()).buttons[1].says === "Allow", pre);
      const still = () => soon(() => js(`document.querySelector(".qn").getAnimations({ subtree: true }).every((a) => a.playState !== "running")`)); // it slides in for a moment
      await still();
      const long = await notice();
      await check("with it unfolded both buttons can still be reached", long.top >= 0 && long.bottom <= H && long.buttons.every((b) => b.free), long);
      await shot("command");

      // ---- Somebody answers elsewhere ----
      await stands(); t.person = () => { t.waits[0].command = "rm -rf $OTHER/*"; }; await press("Allow");
      await check("when the terminal shows something else nothing is pressed, and it says so", (await soon(notice, (n) => n === null || n.text.includes("nothing was pressed"))) !== undefined && pressed() === "", pressed());
      t.waits.length = 0;
      await check("answered in the terminal it leaves by itself", (await gone()) === null && pressed() === "");
      t.ask({ ...SWEEP, cut: true });
      const cut = await there("answer it there");
      await check("what Void cannot see whole is answered in the terminal alone", cut?.buttons.map((b) => b.says).join() === "Open the terminal", cut);
      t.waits.length = 0; await gone();

      // ---- Other terminals ----
      const asked = `${RULE}\n Bash command · from the general-purpose agent\n\n Empty the cellar\n${THIN}\n${quote("rm -rf $C/*")}\n${THIN}\n\n${quote(WHY)}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n tab to amend · esc to cancel\n`;
      t.pressed.length = 0;
      t.other("ryzen/t52q", { kind: "question", msg: "answer: Which colour should the door have? (Blue · Green · Red)" }, "enter to select · esc to cancel");
      const colour = await there("Which colour");
      await check("another terminal's question with choices: its words, no command, one button to its terminal", colour?.text.includes("Akasha on ryzen asks you:") && colour.text.includes("(Blue · Green · Red)") && colour.buttons.map((b) => b.says).join() === "Open the terminal" && (await js(`document.querySelector(".qn pre")`)) === null, colour);
      await still(); await shot("choice");
      t.other("t9x6", { kind: "permission", msg: "approve Bash: rm -rf $C/*" }, asked);
      const cellar = await there("Empty the cellar");
      await check("one that can be answered here comes first, with its helper's name, and the other is counted", cellar?.text.includes("A helper of Akasha wants to: · one more waits") && cellar.text.includes("rm -rf $C/*") && cellar.buttons.map((b) => b.says).join() === "Don’t allow,Allow", cellar);
      await still(); await shot("another-terminal");
      await stands(); await press("Don’t allow");
      const left = await there("Which colour");
      await check("the answer goes to that terminal and to no other", pressed() === "t9x6 no" && left && !left.text.includes("one more"), [pressed(), left]);
      t.other("t9x6", null);
      await still();
      const later = await js(`(() => { const r = document.querySelector(".qn-later").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height }; })()`);
      await chrome.click(later.x, later.y);
      const small = await soon(() => js(`(() => { const e = document.querySelector(".qn[data-later]"); if (!e) return null; const r = e.getBoundingClientRect(); return { h: r.height, w: r.width, right: innerWidth - r.right, top: r.top, text: e.innerText.trim() }; })()`));
      await check("put off it is one small line, and nothing is pressed", small?.h <= 52 && small.w < 260 && small.right >= 0 && small.top >= 0 && small.text === "A question waits" && pressed() === "t9x6 no", small);
      await shot("later");
      await run(`document.querySelector(".qn-later").click()`);
      await run(`window.VoidWorkbench = { ...window.VoidWorkbench, openTab: (a) => { window.opened = a; document.body.dataset.workbench = "side"; } }`);
      await soon(() => js(`!document.querySelector(".qn[data-later]")`)); await still(); await press("Open the terminal");
      await check("its button opens that terminal, and the notice does not stand before it", (await soon(() => js("window.opened"))) === "ryzen/t52q" && (await gone()) === null);
      await run(`delete document.body.dataset.workbench`);
      await check("when the terminal is closed again it still waits", Boolean(await there("Which colour")));
      t.other("ryzen/t52q", null);
      await check("and it leaves when that terminal goes on", (await gone()) === null);

      // ---- The copilot stands still, and somebody wrote meanwhile ----
      const since = new Date(2026, 11, 23, 14, 2).getTime();
      t.older({ kind: "permission", msg: "approve Bash: docker compose down" }, "something else · esc to cancel", since, true);
      const old = await there("docker compose down");
      await check("one that cannot be read: only its terminal answers it, and it says since when, and that the words are kept", old?.buttons.map((b) => b.says).join() === "Open the terminal" && /Nothing goes on since .*02.*Your words are kept and go in afterwards\./.test(old.text)
        && old.text.includes("Claude, or a helper, wants to:") && old.text.includes("so answer it there"), old);
      await still(); await shot("stands-still");
      await press("Open the terminal");
      await check("its button opens the copilot's terminal, and the notice does not stand before it", (await soon(() => js(`document.body.classList.contains("chat-terminal")`))) && (await gone()) === null);
      await run(`document.querySelector(".cs-term-back").click()`);
      await check("back from there it still waits", Boolean(await there("docker compose down")));
      t.older(null); await gone();
      t.pressed.length = 0; t.older({ kind: "permission", msg: "approve Bash: rm -rf $C/*" }, asked, since);
      const helper = await there("Empty the cellar");
      await check("a helper's question that no hook told of is answered with the same two buttons", helper?.text.includes("A helper of Claude wants to:") && helper.text.includes("rm -rf $C/*") && helper.buttons.map((b) => b.says).join() === "Don’t allow,Allow", helper);
      await still(); await shot("helper"); await stands(); await press("Don’t allow"); await gone();
      await check("and the answer goes into the copilot's terminal", pressed() === "t1 no", pressed());
      t.older(null);
      page.say("human", "Is the lake done?", { waits: true });
      const line = () => js(`[...document.querySelectorAll(".ow-turn")].map((e) => e.innerText).find((x) => x.includes("Is the lake done?")) ?? null`);
      const waits = await soon(line);
      await check("at the words that wait it says that they are kept", /Is the lake done\?\s+Claude is waiting for an answer, your words are kept$/.test(waits ?? ""), waits);
      await Bun.sleep(600); await shot("words-kept");
      page.session.messages = page.session.messages.map(({ waits: _, ...m }) => m); page.push({ type: "copilot_message", session: page.session });
      await check("when they are in, that line is gone", !/kept/.test((await soon(line, (x) => x && !/kept/.test(x))) ?? "kept"));

      if (!phone) {
        await run(`document.documentElement.dataset.theme = "night"`); t.ask(SWEEP); await there("Clear the old pictures"); await Bun.sleep(500); await shot("night"); t.waits.length = 0; await gone(); await run(`document.documentElement.dataset.theme = "day"`);
        // ---- An admin ----
        t.me = { id: "cy", role: "admin" }; page.me.role = "admin"; t.ask(SWEEP);
        await page.open(); page.push({ type: "question" }); await Bun.sleep(900);
        await check("an admin's page never has it, and the bridge gives it nothing", (await notice()) === null && (await run(`fetch("/api/questions").then((r) => r.status)`)) === 403 && (await js("document.title")) === "Void");
      }
      await check("no script of the page failed", !chrome.errors.length, chrome.errors);
    } catch (e) { failed++; await shot("broke"); console.log(`FAIL ${phone ? "phone: " : ""}${e.stack}`); }
    page.close();
  }
  console.log(failed ? `${failed} failed` : "questions.mjs: all well");
  process.exit(failed ? 1 : 0);
}
