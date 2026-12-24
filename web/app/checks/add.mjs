/**
 * "Add a device or a person" on the owner's page, large and then on a phone of 360 x 780: a real Chrome, the real pictures and the real
 * plugins/add, with a made-up network. Who really gets in is in away.mjs. `bun web/app/checks/add.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures.
 */
import { qr } from "../../../bridge/qr.mjs";
import { ROLES } from "../../../bridge/roles.mjs";
import { createAsking } from "../../../plugins/add/asking.mjs";
import { network } from "../../../plugins/add/network.mjs";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const peer = (name, UserID, more) => ({ DNSName: `${name}.tail.example.`, UserID, OS: "linux", Online: true, ...more });
const STATUS = { BackendState: "Running", Self: peer("here", 1), User: { 2: { ID: 2, LoginName: "bob@example.test", DisplayName: "Bob Stone" }, 3: { ID: 3, LoginName: "bea@example.test", DisplayName: "Bea Long" } }, Peer: { a: peer("attic", 1), b: peer("shed", 1, { Online: false }), c: peer("cellar", 1) } };
const AWAY = "https://void.example.test:7443";
let failed = 0, kept = 0;
for (const phone of [false, true]) {
  const [W, H] = phone ? [360, 780] : [1400, 900], did = [], told = [];
  let page, inside = 0, devices = { on: true }, world = null;
  const asking = createAsking({ tell: (t) => told.push(t), changed: () => page?.push({ type: "adding" }) });
  const code = (more) => { const link = `${AWAY}/add#${more}${"A".repeat(22)}`; return { link, qr: qr(link), address: AWAY, short: "WT56-C3WW" }; };
  const answer = async (url, req) => {
    const body = req.method === "GET" ? null : await req.clone().json().catch(() => ({}));
    if (url.pathname === "/api/add/network") return Response.json(await network(async () => JSON.stringify(STATUS)));
    if (url.pathname === "/api/add") return Response.json(body ? asking.press(body) : asking.stand());
    if (url.pathname === "/api/computers") { if (body) did.push(body); return Response.json(body ? { ok: true } : { ok: true, computers: [{ name: "This computer", here: true, state: "connected", works: 0, waits: 0 }, { id: "a", name: "attic", state: "connected", works: 0, waits: 0 }], asks: [] }); }
    if (url.pathname === "/api/doors/") return Response.json({ ok: true, world, shares: [] });
    if (url.pathname === "/api/phone") return Response.json({ ok: true, ...(req.method === "POST" ? { ...code(""), for_ms: 120_000 } : { ...devices, signed_in: inside, devices: ["iPhone, Safari", "Mac, Safari", "Windows, Edge"].slice(0, inside).map((name, i) => ({ id: `d${i}`, name, since: Date.now() - i * 3_600_000 })) }) });
    if (url.pathname === "/api/people") { if (body) did.push(body); return Response.json({ ok: true, on: true, roles: ROLES, people: [], ...(body && code("person=")) }); }
    return null;
  };
  const open = { width: W, height: H, answer };
  page = phone ? await openDay(open) : await openVoid(open);
  const { chrome } = page, { run, send } = chrome;
  const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/add-${String(++kept).padStart(2, "0")}-${phone ? "phone-" : ""}${name}.png`) : null);
  const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${phone ? "phone: " : ""}${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
  const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
  const soon = async (get, ok = Boolean, ms = 6000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(40); } };
  const ADD = `document.querySelector("#add-panel")`, words = () => js(`${ADD}.matches(":popover-open") ? ${ADD}.innerText.replace(/\\s+/g, " ").trim() : null`);
  /** Where a finger or a mouse goes, and nothing may lie over it. */
  const press = async (says, root = ADD) => {
    const at = await soon(() => js(`(() => { const b = [...(${root})?.querySelectorAll("button, input[type=radio]") ?? []].find((b) => b.checkVisibility() && (b.innerText?.replace(/\\s+/g, " ").trim() === ${JSON.stringify(says)} || b.getAttribute("aria-label") === ${JSON.stringify(says)} || b.value === ${JSON.stringify(says)})); if (!b || b.disabled) return null; b.scrollIntoView({ block: "nearest" }); const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null; })()`), Boolean, 3000);
    if (!at) return false;
    if (phone) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); } else for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    return true;
  };
  const fits = async (what) => check(`${what} fits, and a finger finds every button`, await js(`(() => { const p = ${ADD}, r = p.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && p.scrollWidth <= p.clientWidth && [...p.querySelectorAll("nav button, .add-yes, form button, .add-known button, header button")].filter((b) => b.checkVisibility()).every((b) => b.getBoundingClientRect().height >= 44); })()`), await js(`[...${ADD}.querySelectorAll("button")].filter((b) => b.checkVisibility()).map((b) => [b.innerText, b.getBoundingClientRect().height])`));
  try {
    if (phone) { await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); }
    await page.open();
    await soon(() => js(`Boolean(window.VoidChatState?.asks) && !document.querySelector("#btn-add").hidden`));

    // ---- One button, three ways ----
    await run(`document.querySelector("#profile-panel").showPopover()`);
    await shot("profile");
    const seen = await js(`(() => { const s = getComputedStyle(document.querySelector("#btn-add")), rgb = (c) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); }, light = (c) => rgb(c).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0), [a, b] = [light(s.color), light(s.backgroundColor)].sort((a, b) => b - a); return (a + 0.05) / (b + 0.05); })()`);
    await check("its words can be read", seen >= 4.5, seen);
    await check("the profile has one button for all of it", await press("Add a device or a person", `document.querySelector("#profile-panel")`));
    await check("it shows three ways, and that one can just say it", (await soon(words)) === "Add My phone or computer A person A computer for agents Or just say it: “Add my laptop.”", await words());
    await fits("the place");
    await shot("ways");

    // ---- A device ----
    await press("My phone or computer");
    await check("a device: a picture, an address and a code", /^My phone or computer Scan this with the new device\. Or open https:\/\/void\.example\.test:7443 there and type WT56-C3WW\. /.test((await soon(words, (w) => /WT56/.test(w ?? ""))) ?? "") && await js(`Boolean(${ADD}.querySelector("#phone svg.add-code"))`), await words());
    await fits("the code");
    await shot("device");
    inside = 1;
    page.push({ type: "phone" });
    await check("the moment it is in, the place says so and the code is gone", /It is in\. iPhone, Safari in since .+ Take out One more$/.test((await soon(words, (w) => /It is in/.test(w ?? ""))) ?? "") && !(await js(`Boolean(${ADD}.querySelector("#phone svg"))`)), await words());
    inside = 3;
    page.push({ type: "phone" });
    await check("with several, each can be taken out, and all of them", (await soon(() => js(`${ADD}.querySelectorAll("#phone li button").length`), (n) => n === 3)) === 3 && /Sign them all out/.test(await words()), await words());
    await fits("the list of devices");
    await shot("devices");
    await press("Back");
    await check("back to the ways", /^Add My phone/.test((await soon(words, (w) => /^Add /.test(w ?? ""))) ?? ""), await words());

    // ---- A person, picked from the network ----
    await press("A person");
    const known = () => js(`[...${ADD}.querySelectorAll("#people .add-known li")].map((l) => l.innerText.replace(/\\s+/g, " ").trim())`);
    await soon(() => js(`${ADD}.querySelector("#people form").checkVisibility()`));
    await check("no name stands there before one types", (await known()).length === 0, await known());
    await check("no word one has to learn first", !/Tailscale|Automagik|login|pair/i.test(await words()), await words());
    await run(`${ADD}.querySelector("[name=login]").focus()`);
    await chrome.type("bo");
    await check("two letters find him", (await soon(known, (k) => k?.length === 1))?.[0] === "Bob Stone bob@example.test", await known());
    await fits("the choice");
    await shot("person-typing");
    await press("Bob Stone bob@example.test");
    await check("a press picks him", (await js(`${ADD}.querySelector("[name=login]").value`)) === "bob@example.test" && (await known()).length === 0);
    await check("nothing is chosen for the owner", await js(`!${ADD}.querySelector("input[type=radio]:checked")`));
    await press("Make the link");
    await Bun.sleep(300);
    await check("and without a choice there is no link", did.length === 0, did);
    await press("admin");
    await press("Make the link");
    await check("then there is a picture, a code to type, and the link to send", /Beside you\? Let them scan this, or open https:\/\/void\.example\.test:7443 and type WT56-C3WW\..*(Copy|Send).*Only for bob@example\.test/.test((await soon(words, (w) => /Beside/.test(w ?? ""))) ?? "") && !/not in your Tailscale/.test(await words()) && did[0]?.role === "admin" && did[0].days === 7, [await words(), did]);
    await fits("the link");
    await shot("person-link");
    await press("Back");
    await press("A person");
    await soon(() => js(`${ADD}.querySelector("#people form").checkVisibility()`));
    await run(`${ADD}.querySelector("[name=login]").focus()`);
    await chrome.type("zoe@example.test");
    await press("admin");
    await press("Make the link");
    await check("somebody who is not in the network: one sentence, and the one thing to do", /They are not in your Tailscale network yet, and the link opens only there\. First add them to it\./.test((await soon(words, (w) => /Beside/.test(w ?? ""))) ?? ""), await words());
    await shot("person-new");

    // ---- A computer, picked too ----
    await press("Back");
    await press("A computer for agents");
    const offered = () => js(`[...${ADD}.querySelectorAll("#add-computer .add-known li")].map((l) => l.innerText.replace(/\\s+/g, " ").trim())`);
    await check("the owner's computers stand there, but for the one that is added already", JSON.stringify(await soon(offered, (o) => o?.length === 2)) === JSON.stringify(["cellar Add", "shed off now Add"]), await offered());
    await fits("the list");
    await shot("computer");
    did.length = 0;
    await press("cellar Add");
    await check("one press adds it", (await soon(() => did.length)) === 1 && did[0].add === "cellar" && (await soon(words, (w) => w === null)) === null, [did, await words()]);
    await check("no name of the network is left on the page", !(await js(`document.documentElement.outerHTML`)).match(/bea@|Bea Long|>shed</));

    // ---- By asking ----
    const ASK = `[...document.querySelectorAll(".va-ask-arca")].find((e) => /device|person/.test(e.getAttribute("aria-label")))`, asked = () => js(`${ASK}?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
    asking.person({ who: "Bob", days: 30 });
    await check("what the copilot asks stands above the line one types in", (await soon(asked)) === "Your copilot asks Invite Bob? You choose what they may do. Invite No", await asked());
    await shot("asked");
    await press("Invite", ASK);
    await check("a press opens the place with what is known", /^A person/.test((await soon(words)) ?? "") && JSON.stringify(await js(`[${ADD}.querySelector("[name=login]").value, ${ADD}.querySelector("[name=days]").value, Boolean(${ADD}.querySelector("input[type=radio]:checked"))]`)) === '["Bob","30",false]' && (await asked()) === null, [await words(), await asked()]);
    await check("and finds who may be meant", (await soon(known, (k) => k?.length === 1))?.[0] === "Bob Stone bob@example.test", await known());
    await shot("asked-open");
    await press("Close");
    asking.device();
    await soon(asked);
    await press("Show the code", ASK);
    await check("a device asked for shows its code at once", /WT56-C3WW/.test((await soon(words, (w) => /WT56/.test(w ?? ""))) ?? ""), await words());
    await press("Close");
    asking.person({ who: "Eve" });
    await soon(asked);
    await press("No", ASK);
    await check("No is no", (await soon(asked, (a) => a === null)) === null && (await words()) === null && /said No to inviting Eve/.test(told.at(-1)), told);

    // ---- In a world, a person gets a door first, and an admin is one press further ----
    world = "https://world.example.test";
    await run(`document.querySelector("#btn-theme").click()`);
    asking.person({ who: "bob@example.test" });
    await soon(asked);
    await press("Invite", ASK);
    await soon(() => js(`!${ADD}.querySelector("#share").hidden`));
    await check("in a world, sharing the space stands there, with who was asked for", (await js(`${ADD}.querySelector("#share input").value`)) === "bob@example.test" && !(await js(`${ADD}.querySelector("#people form").checkVisibility()`)), await words());
    await fits("sharing");
    await shot("share");
    await press("Invite an admin");
    await check("and the admin's form is one press further", await js(`${ADD}.querySelector("#people form").checkVisibility() && !${ADD}.querySelector("#share").checkVisibility()`), await words());
    await shot("share-admin");
    await press("Close");
    world = null;

    // ---- The owner's own signed-in phone, until it may do this itself ----
    devices = { on: false, on_the_computer: true };
    page.push({ type: "phone" });
    await Bun.sleep(400);
    await run(`window.VoidAdd.show("device")`);
    await check("where codes are not made, it says where they are", /A new device is added on the computer Void runs on/.test((await soon(words)) ?? ""), await words());
    await shot("elsewhere");
    await check("no script fails", !chrome.errors?.length, chrome.errors);
  } catch (e) { failed++; console.log(`FAIL ${e.stack}`); } finally { await page.close(); }
}
console.log(failed ? `${failed} failed` : "Add a device or a person: all fine");
process.exit(failed ? 1 : 0);
