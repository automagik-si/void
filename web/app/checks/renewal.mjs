/**
 * What the page shows when the copilot changes to a fresh session, in a real Chrome: `bun web/app/checks/renewal.mjs`, after `bun run build`.
 * Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openOpen } from "./open.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString(), LONG = `1. What I am there for.\n${"The pier is half built, and the lamps come next.\n".repeat(60)}`;
const stats = { copilot_id: "claude", name: "Claude", model: "Test 1", context: { used: 231_000, size: 1_000_000, percent: 23.1 }, limits: [], tokens: null, cost_usd: null, account: null,
  session: { id: "abcdef012345", since: ago(25), terminal: "void-copilot-claude2", late: true, day: "Its day is over, and it goes on: it says “A release is running”.", before: [{ since: ago(49), until: ago(25), handover: LONG, words: "I take over the pier. First the lamps." }] } };
const it = await openOpen({ pace: 5, answer: (url) => (url.pathname === "/api/copilot/stats" ? Response.json({ ok: true, stats }) : null) }), { chrome, open, until } = it, { run, click } = chrome;
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null), panel = () => run(`document.getElementById("ship-stats").innerText`);
try {
  await open();
  await until(() => run(`Boolean(document.querySelector('#ship-dock [data-tell="session"]'))`), "the ship");
  await run(`document.querySelector('#ship-dock [data-tell="session"]').click()`);
  await until(async () => (await panel()).includes("Its day is over"), "the panel");
  check("the ship says how old its session is, that it is late, and why", /On board for\s+1 d|On board for\s+25 h/.test(await panel()) && (await panel()).includes("“A release is running”"), await panel());
  check("what the session before left stays closed until one opens it", !(await panel()).includes("half built"));
  await run(`document.querySelector("#ship-stats .dk-past summary").click()`);
  await Bun.sleep(4500); // the numbers are read again after that long
  await run(`document.getElementById("ship-stats").dispatchEvent(new PointerEvent("pointerenter")); window.dispatchEvent(new Event("void-chat"))`);
  const read = await panel(), box = await run(`(() => { const r = document.getElementById("ship-stats").getBoundingClientRect(); return [r.top >= 0, r.bottom <= innerHeight, r.right <= innerWidth]; })()`);
  check("then one reads what it handed over and what its successor said, and it stays open", read.includes("I take over the pier") && read.includes("half built"), read);
  check("a long one stays inside the window", box.every(Boolean), box);
  await shot("renewal-panel");
  // It has handed over: what one says waits, and the page says for whom.
  Object.assign(it.session, { renewal: { note: "x" } });
  it.say("human", "Paint it blue", { waits: true });
  it.push({ type: "copilot_state", session: it.session });
  const said = () => run(`[...document.querySelectorAll('[role="status"]')].map((e) => e.innerText).join("|")`);
  await until(async () => (await said()).includes("fresh session"), "the words that wait").catch(() => {});
  check("words said meanwhile wait, and one reads for whom", (await said()).includes("Claude hands over to a fresh session, your words are kept for it"), await said());
  await shot("renewal-waits");
  check("the page made no mistakes", !chrome.errors.length, chrome.errors);
} catch (err) { failed++; console.log(`FAIL ${err.message}`); }
await it.close();
console.log(failed ? `${failed} failed` : "renewal page: ok");
process.exit(failed ? 1 : 0);
