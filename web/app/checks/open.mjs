/**
 * What Claude writes stands on the canvas: a made-up day (day.mjs) with a made-up Claude who really writes in pieces. The
 * page, the canvas, the reading of the terminal, the drawings and the pictures are the real ones. words.mjs checks it;
 * `bun web/app/checks/open.mjs --port 8231` shows it to a person.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAnswers } from "../../../bridge/answers.mjs";
import { createCopilotStream } from "../../../bridge/copilot-stream.mjs";
import { openDay } from "./day.mjs";

const T = "```";
/** The five answers of the briefing, and three more. `after`: what Claude does before it goes on. */
export const ANSWERS = {
  word: ["Done."],
  card: ["::beside train\nThe 09:12 has two seats beside each other. It arrives at 11:40, before noon as you wanted. I hold them until six."],
  table: ["| | Window | By the water |\n|---|---|---|\n| Room for eight | yes | yes |\n| If it rains | dry | closed |\n\nI would take the window."],
  chart: [`Wednesday was the best day, with 31 tests.\n\n${T}chart\nday, tests\nMon, 12\nTue, 18\nWed, 31\nThu, 24\nFri, 9\n${T}`],
  drawing: [`The train changes once, at the lake.\n\n${T}draw\n<svg viewBox="0 0 400 80" fill="none" stroke="currentColor" strokeWidth="2">\n  <path d="M30 30H370" />\n  <circle cx="30" cy="30" r="7" fill="#5a63e8" />\n  <circle cx="200" cy="30" r="7" fill="#e0662a" />\n  <circle cx="370" cy="30" r="7" fill="#5a63e8" />\n  <g fill="currentColor" stroke="none" fontSize="14" textAnchor="middle">\n    <text x="30" y="62">Home</text>\n    <text x="200" y="62">Lake</text>\n    <text x="370" y="62">Coast</text>\n  </g>\n</svg>\n${T}\n\n[Book it](say:)`],
  long: ["I look at the trains and at the weather first.", { tool: "Look at the trains" }, `::beside train\n## A day at the coast\n\nThe best way is the **09:12**. It has two seats beside each other, and you are there before noon.\n\n${T}draw\nexport default function Draw() {\n  const { w, still } = useView();\n  const [at, setAt] = useState(0);\n  const stops = ["Home", "Lake", "Coast"], times = ["09:12", "10:25", "11:40"], x = (i) => 50 + i * ((w - 100) / 2);\n  return (\n    <div>\n      <svg width={w} height="96" fill="none" stroke="currentColor" strokeWidth="2">\n        <path d={\`M\${x(0)} 34H\${x(2)}\`} opacity=".35" />\n        <path d={\`M\${x(0)} 34H\${x(at)}\`} stroke="#5a63e8" strokeWidth="4" style={{ transition: still ? "none" : "d .3s" }} />\n        {stops.map((s, i) => (\n          <g key={s} onClick={() => setAt(i)} style={{ cursor: "pointer" }}>\n            <circle cx={x(i)} cy="34" r="22" fill="transparent" stroke="none" />\n            <circle cx={x(i)} cy="34" r={i === at ? 11 : 7} fill={i <= at ? "#5a63e8" : "#9aa0ae"} stroke="none" />\n            <text x={x(i)} y="72" fill="currentColor" stroke="none" fontSize="14" textAnchor="middle">{s}</text>\n            <text x={x(i)} y="90" fill="currentColor" stroke="none" fontSize="12" opacity=".65" textAnchor="middle">{times[i]}</text>\n          </g>\n        ))}\n      </svg>\n      <button onClick={() => say(\`Tell me more about \${stops[at]}\`)}>More about {stops[at]}</button>\n    </div>\n  );\n}\n${T}\n\nPress a stop to see how far you are. At the lake you have **twelve minutes**, on the same platform.\n\n### What it costs\n\n${T}chart\nwhat, now, on the day\nTrain, €38, €64\nLunch, €45, €45\nBoat, €24, €30\n${T}\n\n### What I still need from you\n\n1. Whether you want to sit at a window.\n2. Whether the boat is a good idea with the wind on Friday. It blows from the west in the afternoon, and the small boats stay in then.\n3. A name for the table at noon.\n\nI hold the seats until six. After that they are offered to others, and the next train with two seats beside each other is the 15:05, which is too late for lunch.\n\n[Book the 09:12](say:) [Look at Saturday](say:Is Saturday better?)`],
  picture: ["This is the lake in the evening.\n\n![The lake in the evening](PICTURE)\n\nThe photo is from your own album."],
  keep: ["I keep it on the canvas.\n\n::card Coast on Friday\nTwo seats on the 09:12, back at 18:30.\n\n" + `${T}chart\nstop, minutes\nHome, 0\nLake, 73\nCoast, 148\n${T}\n::end\n\nSay when something changes.`],
  wrong: [`The words stand, also when a drawing is wrong.\n\n${T}draw\n<svg viewBox="0 0 10 10">\n  <circle cx={5} cy= r="2" />\n</svg>\n${T}\n\nAnd they go on after it.`],
};

/** `pace`: ms between two pieces. */
export async function openOpen({ pace = 45, ...more } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-open-")), told = [], turns = [], seen = path.join(stateDir, "lake.png");
  let on, n = 0, run = 0, activity = null, day;
  const answers = createAnswers({ stateDir, said: (id) => day.session.messages.find((m) => m.id === id && m.from === "copilot")?.text, draw: (lines) => day.canvas.apply(lines, day.who) });
  const stream = createCopilotStream({
    onActivity(a) { activity = a; if (a?.streaming_text) answers.hear(a.streaming_text, true); day.push({ type: "copilot_activity", activity: a }); },
    async onTurnComplete({ status, response, breaks }) {
      if (status !== "ok" || !response) return;
      answers.hear(response);
      day.canvas.apply(response, day.who);
      day.say("copilot", response, breaks?.length ? { breaks } : {});
      turns.push(response);
      told.push(...(await answers.troubles(response)));
    },
    terminalFactory: (_, hooks) => { on = hooks; return { open: async () => ({ ok: true }), send: async () => ({ ok: true }), interrupt: async () => { run++; on.onRecord({ hook_event_name: "Stop", prompt_id: `p${n}`, last_assistant_message: "" }); }, close() {}, position: () => ({ path: "log", offset: 0 }), trimLog() {} }; },
  });
  const rec = (hook_event_name, more = {}) => on.onRecord({ hook_event_name, prompt_id: `p${n}`, ...more });
  /** Writes one answer as Claude's program reports it: a few words at a time, tools between the blocks. */
  async function write(blocks, asked) {
    const mine = ++run;
    n++;
    stream.sendTurn(`[Void · Ada]: ${asked}`);
    rec("SessionStart", { session_id: "s1", prompt_id: undefined });
    rec("UserPromptSubmit", { prompt: `[Void · Ada]: ${asked}` });
    await Bun.sleep(pace * 14);
    let last = "";
    for (const [b, block] of blocks.entries()) {
      if (block.tool) { rec("PreToolUse", { tool_use_id: `u${n}${b}`, tool_name: "Bash", tool_input: { command: "true", description: block.tool } }); await Bun.sleep(pace * 40); rec("PostToolUse", { tool_use_id: `u${n}${b}`, tool_response: { stdout: "" } }); continue; }
      last = block.replaceAll("PICTURE", seen);
      const pieces = last.match(/\S+\s*|\s+/g);
      for (let i = 0; i < pieces.length; i += 2) {
        if (run !== mine) return;
        rec("MessageDisplay", { message_id: `m${n}${b}`, index: i / 2, delta: pieces.slice(i, i + 2).join("") });
        await Bun.sleep(pace);
      }
    }
    if (run === mine) rec("Stop", { last_assistant_message: last });
  }
  const pick = (text) => {
    const t = text.toLowerCase();
    for (const [key, words] of [["word", /\b(done|move|please|light)\b/], ["wrong", /wrong|mistake/], ["picture", /photo|picture|lake/], ["keep", /keep|card/], ["table", /window or|water|compare/], ["chart", /tests|chart|week/], ["long", /everything|whole|plan the/], ["drawing", /change trains|draw|way there/], ["card", /train|seat/]]) if (words.test(t)) return ANSWERS[key];
    return ["This Claude is made up, and knows only a few answers. Your words reached nobody. Choose one of the questions at the top, or write one of them."];
  };
  day = await openDay({ ...more, terminal: true, async answer(url, req) {
    const own = await more.answer?.(url, req);
    if (own) return own;
    if (url.pathname.startsWith("/api/answer/")) return answers.handleHttp(req, url, { onTrouble: (line) => told.push(line) });
    if (url.pathname === "/api/copilot") return Response.json({ ok: true, paired: day.session, activity, options: [], history: [] });
    if (url.pathname === "/api/copilot/cancel") { run++; rec("Stop", { last_assistant_message: "" }); return Response.json({ ok: true }); }
    if (url.pathname === "/api/copilot/message") {
      const body = await req.json();
      if (body.agent) return Response.json({ ok: true });
      const card = body.card && day.canvas.list().find((c) => c.id === body.card);
      day.say("human", body.text, card ? { about: { id: card.id, title: card.title } } : {});
      setTimeout(() => void write(ANSWERS[body.key] ?? pick(body.text), body.text), 60);
      return Response.json({ ok: true });
    }
    return null;
  } });
  stream.start({ copilotId: "claude", cwd: stateDir });
  fs.copyFileSync(path.join(day.dir, "seen.png"), seen);
  return { ...day, write, told, turns, answers, close: () => { run++; stream.stop?.(); day.close(); fs.rmSync(stateDir, { recursive: true, force: true }); } };
}

// ---- For a person ----
const ASKS = { word: "Move the shelf to next week, please", card: "Is there a train before noon?", table: "The window or by the water?", chart: "How were the tests this week?", drawing: "Do we have to change trains?", long: "Tell me everything about the day at the coast", picture: "Show me the photo of the lake", keep: "Keep the plan as a card", wrong: "What if a drawing is wrong?" };
const NAMES = { word: "A word", card: "Beside a card", table: "Two things compared", chart: "A chart", drawing: "A drawing and a button", long: "A long one", picture: "A picture", keep: "A card that stays", wrong: "A mistake in it" };
const BAR = `<style>#sample{position:fixed;z-index:70;top:62px;left:18px;width:178px;font:400 13px/1.4 "DM Sans",system-ui,sans-serif;color:var(--space-muted)}#sample p{margin:0 0 8px}#sample button{display:block;width:100%;padding:5px 0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}#sample button:hover{color:var(--space-ink)}#sample button:focus-visible{outline:2px solid var(--space-accent)}@media(max-width:780px){#sample{display:none}}</style>
<aside id="sample" aria-label="Sample"><p><b>Sample data.</b> Everything here is made up. Nothing reaches your Void or your Claude.</p>${Object.entries(NAMES).map(([k, v]) => `<button type="button" data-k="${k}">${v}</button>`).join("")}</aside>
<script>document.getElementById("sample").onclick=(e)=>{const k=e.target.dataset.k;if(k)fetch("/api/copilot/message",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:${JSON.stringify(ASKS)}[k],key:k})})}</script>`;

if (import.meta.main) {
  const shell = path.resolve(import.meta.dir, "../../matrix/index.html"), html = (t) => new Response(t, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  const it = await openOpen({ browser: false, port: Number(process.argv[process.argv.indexOf("--port") + 1]) || 0, answer: (url) => (url.pathname === "/" ? Response.redirect("/matrix") : url.pathname === "/matrix" ? html(fs.readFileSync(shell, "utf8").replace("</body>", `${BAR}</body>`)) : null) });
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { it.close(); process.exit(0); });
  console.log(`Preview: ${it.url}matrix`);
}
