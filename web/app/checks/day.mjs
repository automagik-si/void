/**
 * A made-up day in a Void, for the small screen: a finished card with its proof, one that asks, one whose agent is at work,
 * more behind them, and a chat. The page, the canvas, the cards and the crew are the real ones. phone.mjs checks it;
 * `bun web/app/checks/day.mjs --port 7999` shows it in the frame of a phone, for a person to press.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { createCanvas } from "../../../bridge/canvas.mjs";
import { createCrew } from "../../../bridge/crew.mjs";
import { createPluginHost } from "../../../bridge/plugins.mjs";
import { createProofs } from "../../../bridge/proofs.mjs";
import { createThings } from "../../../bridge/things.mjs";
import { openVoid } from "./void.mjs";
import { createWorld } from "./world.mjs";

/** A lake in the evening. */
function picture(w = 720, h = 450) {
  const rows = Buffer.alloc((w * 3 + 1) * h), mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const hill = h * 0.55 - 46 * Math.sin(x / 95) - 24 * Math.sin(x / 37), sun = Math.hypot(x - w * 0.68, y - h * 0.3) < 38;
    const c = y > h * 0.62 ? mix([120, 160, 190], [40, 74, 110], (y / h - 0.62) / 0.38) : y > hill ? [66, 92, 96] : sun ? [255, 236, 190] : mix([124, 160, 206], [250, 206, 170], y / (h * 0.6));
    rows.set(c, y * (w * 3 + 1) + 1 + x * 3);
  }
  const part = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
}

const results = (checked, ...all) => all.map((text, i) => ({ text, state: i < checked ? "checked" : "open" }));
const WORDS = [
  ["human", "Can you get the photos of the summer in one place?"],
  ["copilot", "Yes. I found them in three folders and on the old camera."],
  ["human", "And the table for Sunday?"],
  ["copilot", "The photos are **in one place** now, by day. Their card is in front: look at it and say if you are happy with it.\n\nFor Sunday I need one thing from you:\n\n- at the window, or\n- outside, by the water\n\nThe train to the coast is being booked right now."],
].map(([from, text], i) => ({ id: `w${i}`, from, author: from === "human" ? "Ada" : "Claude", text }));

export async function openDay(more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-day-")), subs = path.join(dir, "projects/-made-up/s1/subagents"), human = { id: "ada", role: "owner", name: "Ada" };
  fs.mkdirSync(subs, { recursive: true });
  let page, calls = 0;
  const tell = (e) => page?.push(e);
  /** An agent, as Claude Code writes down what it does. */
  function agentAt(id, description, given) {
    fs.writeFileSync(path.join(subs, `agent-${id}.meta.json`), JSON.stringify({ description }));
    const add = (record) => fs.appendFileSync(path.join(subs, `agent-${id}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), ...record })}\n`);
    const writes = (content) => add({ type: "assistant", message: { model: "claude-sonnet-5-6", stop_reason: "tool_use", content } });
    add({ type: "user", origin: { kind: "coordinator" }, message: { content: given } });
    return {
      says: (text) => writes([{ type: "text", text }]),
      runs(command, out) { const id = `u${++calls}`; writes([{ type: "tool_use", id, name: "Bash", input: { command } }]); add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: out }] } }); },
    };
  }
  const agent = agentAt("a1", "Book the train", "Book two seats to the coast on Friday.");
  agent.says("I look at the trains on **Friday** first.");
  agent.runs("trains --to coast --day friday", "09:12  two seats free\n11:40  full\n15:05  one seat free");
  agent.says("The 09:12 has two seats beside each other. I take them.");

  const second = agentAt("a2", "Count the bills", "Put the bills of December in one list.");
  second.says("I have two of the four places.");

  const canvas = createCanvas({ stateDir: dir, onEvent: tell, author: () => ({ id: "claude", name: "Claude", color: "#E08462" }), onBack: () => void host.refresh() });
  const crew = createCrew({ session: () => "s1", claudeDir: dir, onEvent: () => { tell({ type: "crew" }); void host?.refresh(); } });
  const proofs = createProofs({ dir: path.join(dir, "proofs"), fetch: async () => new Response("") });
  const things = createThings({ proofs, kernelUrl: "http://world", fetch: createWorld(), onEvent: tell, canvas, onAnswer: async () => ({ ok: true }) });
  const host = await createPluginHost({ pluginsDir: path.resolve(import.meta.dir, "../../../plugins"), stateDir: dir });
  await host.bring({ things, crew, terminals: async () => [], watched: () => true });
  const put = (id, title, data) => things.tool("thing_put", { id, kind: "task", data: { title, state: "now", ...data } }, "copilot");
  const seen = path.join(dir, "seen.png");
  fs.writeFileSync(seen, picture());
  /** The day as it begins. Told again, a card that somebody was happy with is back. */
  async function begin() {
    await things.tool("thing_remove", { id: "photos" }, "copilot");
    await put("photos", "The photos of the summer", { project: "Family", done_at: new Date().toISOString(), report: "All 412 photos are in one place, by day. Nothing was thrown away.", results: results(3, "Every photo in one place", "Sorted by day", "The double ones are marked") });
    await things.tool("proof", { id: "photos", label: "The new album", file: seen }, "copilot");
    await put("table", "A table for Sunday", { project: "Family", state: "you", problem: "Eight people, and the usual place is full", ask: { text: "At the window, or outside by the water?" }, results: results(1, "A place that has room for eight", "The table is booked") });
    await put("train", "The train to the coast", { project: "Travel", important: true, agent: "a1", problem: "You want to be there before noon", results: results(1, "A train before noon", "Two seats beside each other", "The tickets are in your mail") });
    await put("bills", "The bills of December", { project: "House", agent: "a2", problem: "They come from four places", results: results(1, "All of them in one list", "What is new since November", "One day a month to pay them") });
    await put("garden", "Light for the garden path", { project: "House", problem: "It is dark at night", results: results(0, "Lamps that fit", "Where they stand", "They are ordered", "They are up") });
    await put("shelf", "A shelf for the kitchen", { project: "House", state: "next", results: results(0, "A drawing", "The wood", "It hangs") });
    await put("letter", "A letter to the school", { project: "Family", state: "later", results: results(0, "The letter") });
    const trip = { project: "Reforma da casa da praia" };
    await put("roof", "Trocar as telhas quebradas antes que as chuvas de janeiro comecem", { ...trip, problem: "Duas goteiras apareceram no quarto das crianças", results: results(1, "O telhado sem nenhuma goteira", "As calhas limpas", "Um orçamento que cabe no combinado") });
    await put("paint", "Escolher a cor da fachada com a vizinha do lado", { ...trip, state: "you", ask: { text: "O pedreiro pode começar na segunda-feira às sete, mesmo com o barulho perto da escola, ou prefere esperar as férias?" }, results: results(0, "A cor escolhida", "A tinta comprada") });
    await put("wifi", "Internet que chega até a varanda", { ...trip, state: "later", results: results(0, "Um filme na varanda sem parar") });
    await host.refresh();
  }
  await begin();
  canvas.apply(['{"op":"add","path":"/root","value":"t"}', '{"op":"add","path":"/title","value":"Shopping"}', '{"op":"add","path":"/place","value":{"x":-560,"y":420,"w":420}}', '{"op":"add","path":"/elements/t","value":{"type":"Text","props":{"text":"Milk, bread, two lamps"},"children":[]}}'].join("\n"), { id: "claude", name: "Claude" });
  /** Who leads a project, as bridge/overseers.mjs says it. */
  const lead = { id: "o1", title: "Marina", color: "#5B7FD6", leads: "Family", hc: "t1", joined: true, mood: "works", word: "", now: "It is at work.", state: "working", type: null, model: null, started_at: new Date().toISOString(), ended_at: null, last_at: new Date().toISOString(), ends_at: new Date(Date.now() + 9e8).toISOString(), recent: [], tokens: 0 };
  // The shared chat: what a lead writes there is long, and has lists.
  const at = Date.now() - 9e5, room = [
    ["o1", "Marina", "Oi! Aqui é a Marina. Cuido das fotos, da mesa de domingo e da carta para a escola.\n\nComo combinamos trabalhar daqui para a frente:\n\n1. Cada pedido vira um cartão, com o que você vai ver quando estiver pronto.\n2. O que depende de você aparece no alto, uma pergunta por vez, com a minha recomendação.\n3. Nada de senhas ou dados de clientes aqui: todos leem. Quem precisar de uma, me chama à parte."],
    ["ada", "Ada", "Perfeito, obrigada."],
    ["o1", "Marina", "Hoje coloquei no ar o álbum do verão e atualizei os cartões da família; às 22:00 confiro se todas as fotos antigas também chegaram, e **aviso aqui mesmo** assim que terminar."],
  ].map(([sender_id, sender_name, text], i) => ({ id: `r${i}`, room: "void", thread: "room:void", sender_id, sender_name, text, ts: at + i * 6e4 }));
  const world = async (url, req) => {
    if (url.pathname === "/api/matrix/say") { const { thread, text } = await req.json(), message = { id: `r${room.length}`, room: "void", thread, sender_id: "ada", sender_name: "Ada", text, ts: Date.now() }; room.push(message); return Response.json({ ok: true, message }); }
    if (url.pathname !== "/api/matrix/world") return null;
    return Response.json({ ok: true, actors: [{ id: "ada", name: "Ada", kind: "human", role: "owner" }, { id: "o1", name: "Marina", kind: "agent", color: "#5B7FD6" }], rooms: [{ id: "void", title: "#void" }], threads: [], messages: room.filter((m) => m.thread === (url.searchParams.get("thread") ?? "room:void")) });
  };
  const withLead = async (url, req) => { if (url.pathname !== "/api/crew") return null; const all = await (await crew.handleHttp(req, url, { human })).json(); return Response.json({ ...all, agents: [lead, ...all.agents] }); };
  page = await openVoid({ messages: WORDS, ...more, answer: async (url, req) => (await more.answer?.(url, req)) || (await withLead(url, req)) || (await world(url, req)) || (await crew.handleHttp(req, url, { human })) || (await canvas.handleHttp(req, url, { human })) || (await things.handleHttp(req, url, { human })) });
  const { close } = page;
  return { ...page, dir, canvas, things, agent, lead, room, crewTold: () => tell({ type: "crew" }), begin, who: { id: "claude", name: "Claude", color: "#E08462" }, close: () => { close(); crew.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// ---- For a person: the page in the frame of a phone. On a phone it is the page itself ----
const FRAME = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Void on a phone</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-wrap:wrap;gap:20px 56px;align-items:center;justify-content:center;background:#f3f0f6;color:#372d49;font:16px/1.5 "DM Sans",system-ui,sans-serif}
.phone{width:360px;height:780px;padding:10px;border-radius:44px;background:#1d1a2b;box-shadow:0 30px 70px -30px #0008}.glass{height:100%;border-radius:34px;overflow:hidden;background:#fff;display:flex;flex-direction:column}iframe{flex:1;border:0;width:100%}
.keys{display:none;height:340px;padding:14px 6px;box-sizing:border-box;background:#e3dfe9;grid-template-rows:repeat(4,1fr);gap:9px}.typing .keys{display:grid}.keys div{display:flex;gap:5px;justify-content:center}.keys i{flex:0 1 31px;display:grid;place-items:center;border-radius:7px;background:#fff;font-style:normal;color:#6d647d}.keys .wide{flex:0 1 190px}
aside{max-width:300px}h1{margin:0 0 10px;font-size:22px;font-weight:600}p{margin:0 0 12px;color:#6d647d}button{min-height:44px;padding:0 20px;border:1px solid #ddd6e2;border-radius:22px;background:#fff;color:inherit;font:inherit;cursor:pointer}</style>
<div class="phone"><div class="glass"><iframe src="/matrix?finger" title="Void"></iframe><div class="keys" aria-hidden="true">${["qwertyuiop", "asdfghjkl", "zxcvbnm"].map((row) => `<div>${[...row].map((k) => `<i>${k}</i>`).join("")}</div>`).join("")}<div><i class="wide"></i></div></div></div></div>
<aside><h1>Void on a phone</h1><p>All of this is made up. Nothing you press reaches your own Void.</p><p>The mouse is your finger: drag through the cards, press one, pull the chat down by its handle. When you press a field, this keyboard comes up. Type on your own.</p><button>Begin again</button></aside>
<script>if(innerWidth<600)location.replace("/matrix");const f=document.querySelector("iframe"),g=document.querySelector(".glass"),field=(e)=>e.target.matches("input,textarea:not([readonly])");
f.onload=()=>{const d=f.contentDocument;g.classList.remove("typing");d.addEventListener("focusin",(e)=>g.classList.toggle("typing",field(e)));d.addEventListener("focusout",()=>setTimeout(()=>{if(!field({target:d.activeElement}))g.classList.remove("typing")}))};
document.querySelector("button").onclick=async()=>{await fetch("/again",{method:"POST"});f.contentWindow.sessionStorage.clear();f.contentWindow.localStorage.clear();f.src=f.src}</script>`;
/** In the frame the mouse stands in for a finger. */
const FINGER = `<script>Object.defineProperty(PointerEvent.prototype,"pointerType",{get:()=>"touch"});const ask=matchMedia;window.matchMedia=(q)=>ask(q.replace("(pointer: coarse)","(min-width: 1px)"));
addEventListener("wheel",(e)=>{if(!e.target.closest?.(".pf-viewport"))return;e.preventDefault();e.stopImmediatePropagation();VoidField.pan(-e.deltaX,-e.deltaY)},{capture:true,passive:false})</script>`;

if (import.meta.main) {
  const html = (text) => new Response(text, { headers: { "Content-Type": "text/html; charset=utf-8" } }), shell = path.resolve(import.meta.dir, "../../matrix/index.html");
  const day = await openDay({ browser: false, port: Number(process.argv[process.argv.indexOf("--port") + 1]) || 0, async answer(url, req) {
    if (url.pathname === "/") return html(FRAME);
    if (url.pathname === "/again") { await day.begin(); return Response.json({ ok: true }); }
    if (url.pathname === "/matrix" && url.searchParams.has("finger")) return html(fs.readFileSync(shell, "utf8").replace("<head>", `<head>${FINGER}`));
    if (url.pathname === "/api/copilot/message") setTimeout(() => day.say("copilot", "This is a made-up Void, so nobody reads this. In your own, the answer comes here."), 1200);
    return null;
  } });
  let seat = 0;
  const works = setInterval(() => day.agent.says(`Seat ${++seat} is looked at.`), 9000);
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { clearInterval(works); day.close(); process.exit(0); });
  console.log(`Preview: ${day.url}`);
}
