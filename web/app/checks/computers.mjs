/**
 * Your computers on the owner's page: a real Chrome and the real plugins/computers/pairing.mjs, with a made-up `hc`. Large first,
 * then a phone of 360 x 780. `bun web/app/checks/computers.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures.
 */
import { createPairing } from "../../../plugins/computers/pairing.mjs";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0, kept = 0;
for (const phone of [false, true]) {
  const [W, H] = phone ? [360, 780] : [1400, 900];
  let page, machines = [{ id: "a1", name: "attic", state: "connected", target: "attic" }, { id: "b2", name: "boat", state: "unreachable", since_ms: Date.now() - 60_000, target: "boat" }], wrong = null;
  const did = [], pairing = createPairing({
    changed: () => page?.push({ type: "computers" }),
    hc: async (args) => {
      if (args[0] === "ls") return { ok: true, out: JSON.stringify({ terminals: [{ address: "t1", agent: "claude", status: "working" }, { address: "attic/t1", agent: "claude", status: "working" }, { address: "attic/t2", agent: "codex", status: "idle" }] }) };
      if (args[1] === "ls") return { ok: true, out: JSON.stringify({ machines }) };
      did.push(args.join(" "));
      await Bun.sleep(400);
      if (wrong) return wrong;
      machines = args[1] === "add" ? [...machines, { id: args[4], name: args[3].slice(7), state: "connected", target: args[5] }] : machines.filter((m) => m.name !== args[4]);
      return { ok: true, out: "{}" };
    },
  });
  const me = { id: "ada", role: "owner" };
  const answer = async (url, req) => (url.pathname !== "/api/computers" ? null : me.role !== "owner" ? Response.json({ ok: false }, { status: 403 }) : Response.json(req.method === "GET" ? await pairing.stand() : await (async (b) => (b.take ? pairing.take(b.take) : b.add ? pairing.put(b.add) : pairing.press(b)))(await req.json())));
  const open = { width: W, height: H, answer };
  page = phone ? await openDay(open) : await openVoid({ ...open, messages: [{ id: "m0", from: "copilot", author: "Claude", text: "I can add it for you." }] });
  const { chrome } = page, { run, send } = chrome;
  const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${String(++kept).padStart(2, "0")}-${phone ? "phone-" : ""}${name}.png`) : null);
  const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${phone ? "phone: " : ""}${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
  const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
  const soon = async (get, ok = Boolean, ms = 6000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(40); } };
  const ASK = `[...document.querySelectorAll(".va-ask-arca")].find((e) => /computer/.test(e.getAttribute("aria-label")))`;
  const seen = () => js(`(() => { const e = ${ASK}; if (!e?.checkVisibility()) return null; const r = e.getBoundingClientRect(); return { text: e.innerText.replace(/\\s+/g, " ").trim(), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, tall: [...e.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height) }; })()`);
  /** Where a finger or a mouse goes, and nothing may lie over it. */
  const press = async (root, says) => {
    const at = await js(`(() => { const b = [...(${root})?.querySelectorAll("button") ?? []].find((b) => b.textContent === ${JSON.stringify(says)}); if (!b || b.disabled) return null; b.scrollIntoView({ block: "nearest" }); const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null; })()`);
    if (!at) return false;
    if (phone) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); } else for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    return true;
  };
  try {
    if (phone) { await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); }
    await page.open();
    await soon(() => js(`Boolean(window.VoidChatState?.asks)`));
    await check("nothing is asked, so nothing stands there", (await seen()) === null, await seen());

    await pairing.add({ target: "ada@vps", name: "vps" });
    const there = await soon(seen);
    await check("what the copilot asks stands on the page, in plain words", /Your copilot asks Add the computer vps\? Void reaches it as ada@vps\..*Add No/.test(there?.text ?? ""), there);
    await check("all of it can be seen", there?.inside, there);
    await check("a finger finds the buttons", there?.tall.every((h) => h >= (phone ? 44 : 38)), there);
    await shot("asked");
    wrong = { ok: false, kind: "hc_missing", message: "" };
    await check("Add can be pressed", await press(ASK, "Add"));
    await check("it says that it is at it", /Adding it…/.test((await soon(seen, (s) => /Adding/.test(s?.text ?? "")))?.text ?? ""), await seen());
    await check("what is missing is said, and it can be tried again", /hc is not on ada@vps yet.*Try again Leave it/.test((await soon(seen, (s) => /Try again/.test(s?.text ?? "")))?.text ?? ""), await seen());
    await check("still inside the window", (await seen())?.inside, await seen());
    await shot("missing");
    wrong = null;
    await press(ASK, "Try again");
    await check("then it is there, and the question is gone", (await soon(seen, (s) => s === null)) === null && machines.some((m) => m.name === "vps"), did);

    // ---- The list ----
    const LIST = `document.querySelector("#computers")`, list = () => js(`(() => { const e = ${LIST}; return e?.checkVisibility() ? [...e.querySelectorAll("li")].map((l) => l.innerText.replace(/\\s+/g, " ").trim()) : null; })()`);
    await run(`document.querySelector("#profile-panel").showPopover()`);
    const rows = await soon(list, (l) => l?.length === 4);
    await check("the profile lists every computer and who works there", rows?.[0] === "This computer 1 at work" && rows[1] === "attic 1 at work, 1 waiting Take away" && /^boat cannot be reached since .+ Take away$/.test(rows[2]) && rows[3] === "vps no agents Take away", rows);
    await check("it fits its panel", await js(`(() => { const p = document.querySelector("#profile-panel"); return p.scrollWidth <= p.clientWidth; })()`));
    await run(`${LIST}.scrollIntoView({ block: "center" })`);
    await shot("list");
    const row = `[...document.querySelectorAll("#computers li")].find((l) => /^attic/.test(l.innerText))`, before = did.length;
    await press(row, "Take away");
    await soon(() => js(`${row}.innerText.includes("now?")`));
    await check("one press asks once more", did.length === before && machines.some((m) => m.name === "attic"), did);
    await press(row, "Take away now?");
    await check("the second takes it away", (await soon(list, (l) => l?.length === 3))?.every((l) => !l.startsWith("attic")) && did.at(-1) === "machine rm --json -- attic", did);
    await run(`document.querySelector("#profile-panel").hidePopover()`);

    // ---- Adding one oneself ----
    await run(`document.querySelector("#profile-panel").showPopover()`);
    await press(`document.querySelector("#profile-panel")`, "Add a device or a person");
    const ADD = `document.querySelector("#add-panel")`;
    await soon(() => js(`${ADD}.matches(":popover-open")`));
    await shot("add");
    await check("the one place opens over the profile", !(await js(`document.querySelector("#profile-panel").matches(":popover-open")`)));
    const nav = await js(`[...${ADD}.querySelectorAll("nav button")].filter((b) => !b.hidden).map((b) => { b.dataset.says = b.textContent.trim(); return b.dataset.says; })`);
    await check("a computer for agents is one of its ways", nav?.includes("A computer for agents"), nav);
    await run(`${ADD}.querySelector("[data-way=computer]").click()`);
    await run(`${ADD}.querySelector("#add-computer input").focus()`);
    await chrome.type("--via=x");
    await press(ADD, "Add");
    await check("a name that is none is said right there", /^Write it as attic/.test((await soon(() => js(`${ADD}.querySelector("#add-computer [role=status]").innerText`))) ?? ""), await js(`${ADD}.innerText`));
    await run(`${ADD}.querySelector("#add-computer input").select()`);
    await chrome.type("ada@cellar");
    await shot("add-computer");
    await check("it fits its window", await js(`(() => { const r = ${ADD}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && ${ADD}.scrollWidth <= ${ADD}.clientWidth; })()`));
    await press(ADD, "Add");
    await check("one press adds it, and the window closes", (await soon(() => machines.some((m) => m.name === "cellar"))) && did.at(-1) === "machine add --json --name=cellar -- ada@cellar" && !(await soon(() => js(`${ADD}.matches(":popover-open")`), (v) => v === false)), did);
    await soon(seen, (s) => s === null);

    await pairing.add({ target: "shed" });
    await soon(seen);
    await press(ASK, "No");
    await check("No is no", (await soon(seen, (s) => s === null)) === null && !did.some((d) => d.includes("shed")), did);
    await check("no script fails", !chrome.errors?.length, chrome.errors);
  } catch (e) { failed++; console.log(`FAIL ${e.stack}`); } finally { await page.close(); }
}
console.log(failed ? `${failed} failed` : "Your computers: all fine");
process.exit(failed ? 1 : 0);
