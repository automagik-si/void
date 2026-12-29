/**
 * Voice on the owner's phone: the real bridge and page in a Chrome that takes itself for a phone, by finger, over the
 * private https address (serve.mjs), with a made-up microphone. The speech service and the voice program are stand-ins.
 * `bun web/app/checks/voice.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures. An emulated phone is no phone.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";
import { serve } from "./serve.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const root = path.resolve(import.meta.dir, "../../.."), W = 360, H = 635;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-voice-")), state = path.join(dir, "state"), heard = path.join(dir, "microphone.wav");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(50); } };

// ---- Speech that a program can read back: each word is a number, said as two sounds of two tones each ----
const LOW = [697, 770, 852, 941], HIGH = [1209, 1336, 1477, 1633], RATE = 48000, SOUND = 0.14, BETWEEN = 0.05, WORD = 0.56, BEFORE = 0.6;
function wavOf(pcm, rate = RATE) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2);
  return b;
}
/** The microphone hears `count` words, with a rest after every twelfth, over a room that hisses. `loud` is how loud they arrive (RMS). For `late` seconds the microphone gives nothing yet. Gives back when the last one is said. */
function speak(count, { loud = 0.1, room = 0.0004, after = 4, late = 0 } = {}) {
  const starts = Array.from({ length: count }, (_, i) => BEFORE + i * WORD + Math.floor(i / 12) * 0.8), ends = (starts.at(-1) ?? 8) + WORD;
  const pcm = Float32Array.from({ length: Math.ceil((ends + after) * RATE) }, () => (Math.random() * 2 - 1) * room * 1.7);
  starts.forEach((from, i) => [i >> 4, i & 15].forEach((digit, n) => {
    const begin = Math.round((from + n * (SOUND + BETWEEN)) * RATE), length = Math.round(SOUND * RATE);
    for (let k = 0; k < length; k++) pcm[begin + k] += loud * Math.min(1, k / 200, (length - k) / 200) * (Math.sin((2 * Math.PI * LOW[digit >> 2] * k) / RATE) + Math.sin((2 * Math.PI * HIGH[digit & 3] * k) / RATE));
  }));
  for (let i = 0; i < late * RATE; i++) pcm[i] *= Math.max(0, i / RATE - late + 0.1) * 10; // it gives nothing at first, then fades in
  fs.writeFileSync(heard, wavOf(pcm));
  return ends;
}
/** What the speech service makes of a recording: how long it is, and the words. As the real one, it finds a quiet voice, and nothing in noise. */
function listen(bytes) {
  const b = Buffer.from(bytes), rate = b.readUInt32LE(24), n = (b.length - 44) >> 1, at = (i) => b.readInt16LE(44 + i * 2) / 32768, step = rate / 100;
  const power = Array.from({ length: Math.floor(n / step) }, (_, f) => { let p = 0; for (let i = 0; i < step; i++) p += at(f * step + i) ** 2; return p / step; }), limit = Math.max(1e-6, Math.max(...power) * 0.04);
  const tone = (from, to, f) => { let re = 0, im = 0; for (let i = from; i < to; i++) { const a = (2 * Math.PI * f * i) / rate; re += at(i) * Math.cos(a); im += at(i) * Math.sin(a); } return (2 * (re * re + im * im)) / (to - from) ** 2; };
  const sounds = [];
  for (let f = 0; f < power.length; f++) if (power[f] > limit) { const from = f; while (power[f] > limit) f++; if (f - from >= 6 && f - from <= 22) sounds.push([from, f]); }
  const digits = sounds.map(([from, to]) => {
    const [a, z] = [(from + 2) * step, (to - 2) * step], best = (all) => all.map((f, i) => [tone(a, z, f), i]).sort((x, y) => y[0] - x[0])[0], [l, h] = [best(LOW), best(HIGH)];
    let whole = 0; for (let i = a; i < z; i++) whole += at(i) ** 2 / (z - a);
    return l[0] + h[0] > whole * 0.6 ? { digit: l[1] * 4 + h[1], from, to } : null;
  }).filter(Boolean), words = [], ends = [];
  for (let i = 0; i + 1 < digits.length; i++) if (digits[i + 1].from - digits[i].to < 12) { words.push(`w${digits[i].digit * 16 + digits[i + 1].digit}`); ends.push(digits[i + 1].to / 100); i++; }
  return { seconds: n / rate, text: words.join(" "), ends };
}

// ---- The stand-ins ----
const asked = []; // how many seconds of sound each request to the speech service carried
let slower = 1, broken = 0, running = 0, together = 0, free = Promise.resolve();
/** As the real one on a computer that is not too busy: one request after the other, and 2 seconds of speech take 0.6, 9 seconds 1.4. */
const queued = (seconds) => (free = free.then(() => Bun.sleep(1000 * (0.4 + 0.11 * seconds) * slower)));
const speech = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, async fetch(req) {
  if (/\/audio\/speech$/.test(req.url)) return new Response("starting", { status: 503 }); // the voice that speaks is asleep
  const { seconds, text } = listen(await (await req.formData()).get("file").arrayBuffer());
  if (broken) return new Response("no", { status: broken });
  asked.push(seconds);
  together = Math.max(together, ++running);
  await queued(seconds);
  running--;
  return Response.json({ text });
} });

/** Stands in for alex-serve: it hears a word or two, then answers with half a second of sound. The file `mood` makes it fail: "off" at its start, "asleep" when it is to speak. */
const program = path.join(dir, "voice-program"), mood = (is) => fs.writeFileSync(path.join(dir, "mood"), is);
mood("");
write(program, `#!${process.execPath}
const mood = require("node:fs").readFileSync("${path.join(dir, "mood")}", "utf8");
if (mood === "off") process.exit(1);
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(), 1000); // it does not outlive the bridge
const [host, port] = process.argv[process.argv.indexOf("--listen") + 1].split(":");
Bun.serve({ hostname: host, port: Number(port), fetch: (req, s) => (new URL(req.url).pathname === "/health" ? new Response("ok") : s.upgrade(req, { data: { loud: 0, said: false } }) ? undefined : new Response("no", { status: 400 })),
  websocket: { message(ws, text) {
    const m = JSON.parse(text), tell = (v) => ws.send(JSON.stringify(v));
    if (m.type === "session.update") tell({ type: "studio.ready", sample_rate: 24000, local: false });
    if (m.type === "studio.start") tell({ type: "studio.started" });
    if (m.type === "input_audio.append" && !ws.data.said) {
      const pcm = new Int16Array(Uint8Array.from(atob(m.audio), (c) => c.charCodeAt(0)).buffer);
      if (Math.max(...pcm) > 200 && ++ws.data.loud === 20) { ws.data.said = true; tell({ type: "input_transcript.added", text: "What is next today?", s_start: Math.max(0, m.offset - 8000), s_end: m.offset, candidate_id: "c1" }); }
    }
    if (m.type === "voice.utterance") {
      tell({ type: "voice.mouth.reply", text: "The train, at nine.", epoch: m.epoch });
      if (mood === "asleep") return tell({ type: "error", code: "tts_failed" });
      tell({ type: "turn.start", turn_id: 1, text: "The train, at nine.", epoch: m.epoch });
      for (let seq = 0; seq < 5; seq++) tell({ type: "output_audio.delta", turn_id: 1, seq, sample_rate: 24000, epoch: m.epoch, audio: Buffer.from(Int16Array.from({ length: 2400 }, (_, i) => 6000 * Math.sin(i / 9)).buffer).toString("base64") });
      tell({ type: "turn.done", turn_id: 1, samples: 12000, epoch: m.epoch });
    }
  } } });
`, 0o755);

const [port, voicePort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, LOGIN = "ada@example.test", NAME = "void.example.test", sid = "a".repeat(32);
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: { name: "Ada", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000, id: "ada", role: "owner" } }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [], conversation_id: "s1" }));
write(path.join(dir, ".local/bin/hc"), `#!/bin/sh
case $1 in
  ls) echo '{"terminals":[]}' ;;
  get) printf '{"address":"t90","state":"live","pid":1,"foreground":{"pid":1,"argv":[""'; find "${dir}" -name '*.json' -printf ',"%p"'; printf ']}}\\n' ;;
  send) printf '%s\\n' "$3" >> "${dir}/sent"; echo '{}' ;;
  events) exec sleep 600 ;;
  *) exit 1 ;;
esac
`, 0o755);
const outside = await serve({ name: NAME, to: port, who: () => LOGIN, dir }), AWAY = `https://${NAME}:${outside.port}`;
const bridge = spawn(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
    VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0", VOID_AWAY_ORIGIN: AWAY, VOID_AWAY_LOGIN: LOGIN,
    ALEXANDRIA_BASE_URL: speech.url.origin, ALEX_API_KEY: "made-up", VOID_ALEX_VOICE_PORT: String(voicePort), ALEX_SERVE_BIN: program },
  stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
});
process.once("exit", () => bridge.kill("SIGKILL"));
await until(async () => (await fetch(`${here}/health`)).ok);

let failed = 0;
// Without 3D, which this has no need of and which would take the computer from the speech service. Without --autoplay-policy=no-user-gesture-required: that would hide a sound the phone does not let start.
const phone = await openChrome({ width: W, height: H, remove: [dir], args: ["--disable-gpu", "--disable-software-rasterizer", "--disable-3d-apis", `--host-resolver-rules=MAP ${NAME} 127.0.0.1`, "--ignore-certificate-errors", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${heard}%noloop`] });
const js = (code) => phone.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const check = async (what, ok, seen) => { if (!ok) failed++; if (process.env.SHOTS) await phone.shot(path.join(process.env.SHOTS, `${ok ? "voice" : "voice-fail"}-${what.replace(/\W+/g, "-").slice(0, 50)}.png`)); console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const tap = async (selector) => {
  const [x, y] = await until(() => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r?.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`));
  await phone.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await phone.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};
const MIC = "#cs-mic-btn", field = () => js(`document.querySelector("#cs-input").value`), note = () => js(`document.querySelector("#cs-voice-note")?.checkVisibility() ? document.querySelector("#cs-voice-note").innerText.trim() : ""`);
const says = () => js(`document.querySelector("${MIC}").dataset.voice`), recording = async () => (await says()) === "on", glow = () => js(`Number(document.querySelector("${MIC}").style.getPropertyValue("--w0"))`);
/** Every tenth of a second from now on: how much sound the page has, how much of it the ring says is done, and the words in the field. */
const watch = () => phone.run(`clearInterval(window.watching); window.seen = []; window.watching = setInterval(() => { const b = document.querySelector("${MIC}"); seen.push([window.given.length * 400 / 48000, Number(b.style.getPropertyValue("--done")), document.querySelector("#cs-input").value, b.dataset.voice, document.querySelector("#cs-tone").hidden]); }, 100)`);
/** An empty field, and the microphone pressed. Gives back when its sound began to come. */
async function begin() {
  await Bun.sleep(600); // no finger is faster
  await phone.run(`(() => { const f = document.querySelector("#cs-input"); f.value = ""; f.dispatchEvent(new Event("input", { bubbles: true })); window.given = []; })()`); // as a person empties it: the page hears of it
  asked.length = 0;
  await tap(MIC);
  await until(() => js("window.given.length > 0"));
  return Date.now();
}
/** The words the microphone gave the page since it was pressed. On a busy computer Chrome's made-up one leaves some out, which is not Void's doing. */
async function given(count) {
  const { text } = await sounds(), n = text.split(" ").length;
  if (n < count * 0.8) throw new Error(`this computer is too busy for the check: ${n} of ${count} words got into the page`);
  return text;
}
const sounds = async () => listen(Buffer.concat([wavOf([], 16000), Buffer.from(await phone.run(`(async () => { const all = await new Blob(window.given).arrayBuffer(), pcm = new Int16Array(all).filter((_, i) => i % 3 === 0); return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(",")[1]); r.readAsDataURL(new Blob([pcm])); }); })()`, undefined, undefined, 20_000), "base64")]));
/** Whether all of them are in the field and sure, now or before `ms` are over. */
async function whole(count, ms) {
  const want = await given(count), sure = () => js(`document.querySelector("#cs-tone").hidden && document.querySelector("#cs-input").value`), got = await until(sure, (t) => t === want, ms);
  return [got === want, { want, got, field: await field(), note: await note() }];
}
const later = (since, seconds) => Bun.sleep(Math.max(0, since + seconds * 1000 - Date.now()));

try {
  await phone.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await phone.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const { link } = await (await fetch(`${here}/api/phone`, { method: "POST", headers: { cookie: `void_session=${sid}` } })).json();
  await phone.go(link);
  await until(() => js(`location.pathname === "/matrix" && Boolean(window.VoidViewer?.()?.id && document.querySelector("${MIC}"))`), Boolean, 40_000);
  // Phones differ in how much louder they make a voice. This one leaves it as it is, and shows its microphone to the check.
  await phone.run(`(() => { const m = navigator.mediaDevices, get = m.getUserMedia.bind(m); m.getUserMedia = async (c) => { if (window.refuse) throw new DOMException("no", window.refuse); await new Promise((r) => setTimeout(r, window.slow || 0)); return (window.microphone = await get({ audio: { ...c.audio, autoGainControl: false } })); };
    const Node = window.AudioWorkletNode; window.AudioWorkletNode = class extends Node { constructor(...a) { super(...a); window.given = []; this.port.addEventListener("message", ({ data }) => window.given.push(data.mic)); } }; })()`);

  // ---- Any voice, near or far ----
  for (const [name, loud, room] of [["loud", 0.2], ["quiet", 0.01], ["very quiet", 0.0025], ["noisy room's", 0.08, 0.01]]) {
    const ends = speak(10, { loud, room }), since = await begin(), light = [];
    await until(async () => { light.push(await glow()); return field(); }, Boolean, 8000);
    const first = (Date.now() - since) / 1000 - BEFORE;
    await check(`a ${name} voice: the first words show within two and a half seconds`, first < 2.5, [first, await field(), await note()]);
    await later(since, ends);
    await tap(MIC); // right after the last word
    await Bun.sleep(400);
    await check(`a ${name} voice: all of it is in the field`, ...(await whole(10, 10_000)));
    await check(`a ${name} voice: the button moves with it, and rests between the words`, Math.max(...light) > 0.25 && Math.min(...light) === 0, light);
  }

  // ---- After a line that was begun ----
  const resumes = speak(10), resumed = await begin();
  await phone.run(`(() => { const f = document.querySelector("#cs-input"); f.value = "Shopping:\\n"; f.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await until(() => js(`!document.querySelector("#cs-tone").hidden`), Boolean, 8000);
  const over = await js(`["#cs-input", "#cs-tone"].map((s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, e.scrollTop].map(Math.round).join(); })`);
  await check("with several lines, the lighter words lie exactly over the field's own", over[0] === over[1], over);
  await later(resumed, resumes);
  await tap(MIC);
  const heardWords = await given(10), there = await until(field, (t) => t === `Shopping:\n${heardWords}`, 10_000);
  await check("what is said after a new line stays on its own line", there === `Shopping:\n${heardWords}`, [there, heardWords]);
  await until(says, (v) => v === "", 4000);

  // ---- Long ----
  const COUNT = Number(process.env.WORDS || 120), ends = speak(COUNT), since = await begin();
  await watch();
  let late = 0;
  while (Date.now() < since + ends * 1000) {
    await Bun.sleep(500);
    const said = Math.floor(((Date.now() - since) / 1000 - BEFORE) / (WORD + 0.8 / 12)), shown = (await field()).split(" ").length;
    late = Math.max(late, (Math.min(said, COUNT) - shown) * WORD);
  }
  await tap(MIC);
  await Bun.sleep(400);
  await check(`${Math.round(ends)} seconds: nothing is lost, nothing is twice`, ...(await whole(COUNT, 12_000)));
  const [end, shown] = await js(`(({ scrollHeight, scrollTop, clientHeight }) => [scrollHeight, scrollTop + clientHeight])(document.querySelector("#cs-input"))`);
  await check("the newest words are in sight", shown > end - 3, [shown, end]);
  await check("and the words stay close behind the voice", late < 5, late);
  await check("one request at a time, none longer than a sentence, and with rests between them", Math.max(...asked) < 10 && asked.reduce((a, b) => a + b) < ends * 4 && together === 1, [asked, ends, together]);
  // The ring against the sound itself: it never says more than up to the next word, nor less than up to the last one in the field.
  await until(says, (v) => v === "", 4000);
  const { text: said, ends: at } = await sounds(), seen = await js("seen"), words = said.split(" ");
  const wrong = seen.filter(([, , text, v]) => v === "on" || v === "writing").map(([seconds, done, text]) => { const n = text.split(" ").filter(Boolean).length; return [seconds, done * seconds, n ? at[n - 1] : 0, at[n] ?? Infinity, n]; }).filter(([, claimed, from, to]) => claimed < from - 0.3 || claimed > to + 0.1);
  await check("the ring says how much of the sound has become words, and never more", seen.length > 100 && wrong.length < seen.length * 0.02 && seen.some(([, d]) => d > 0.3 && d < 0.95), [wrong.length, seen.length, wrong.slice(0, 8)]);
  const closed = seen.filter(([, done, , v]) => v === "done" || (v === "writing" && done === 1));
  await check("it closes when all is there, not before, and then the button is calm", closed.length && closed.every(([, , text]) => text === said) && seen.at(-1)[3] === "", [closed.find(([, , text]) => text !== said), seen.at(-1)]);
  await phone.run("clearInterval(window.watching)");
  await check("words stand lighter while their sentence goes on, and none at the end", seen.some(([, , text, , sure]) => text && !sure) && seen.some(([, , text, v, sure]) => text && v === "on" && sure) && seen.at(-1)[4], seen.at(-1));

  // ---- Sent while speaking ----
  const stops = speak(8), started = await begin();
  await later(started, stops);
  await tap(".cs-send-btn");
  await check("Send takes the last words along", (await until(() => fs.readFileSync(path.join(dir, "sent"), "utf8"), Boolean, 8000))?.includes(await given(8)), [await given(8), await field(), await note()]);
  await check("and the field is empty again", (await field()) === "" && !(await recording()), await field());

  // ---- What goes wrong is said ----
  speak(0, { room: 0.02, late: 1.5 });
  await begin();
  await check("a noisy room without a voice: it says so", /No voice to hear/.test(await until(note, Boolean, 12_000)), await note());
  // The browser's own noise filter needs half a second to settle: until then the room is as loud as a word, and a word must not be lost.
  await check("writes nothing, and asks the service for the first seconds at most", (await field()) === "" && asked.reduce((a, b) => a + b, 0) < 6.5, [await field(), asked]);
  await tap(MIC);
  await check("nor does the end of it pass in silence", /No words came out/.test(await until(note, (t) => /No words came/.test(t), 4000)), await note());

  speak(0, { room: 0 });
  await begin();
  await check("a microphone that gives nothing: it says so", /gives no sound/.test(await until(note, Boolean, 6000)), await note());
  await tap(MIC);

  // A service that is busy with others: whole sentences only, so that dictation does not make itself slower.
  slower = 3.2;
  const all = speak(60), began = await begin();
  await later(began, 22);
  const many = asked.length, slow = asked.findIndex((s) => (0.4 + 0.11 * s) * slower > 3.1), sentences = asked.slice(slow + 1, many);
  slower = 1;
  await later(began, all);
  await tap(MIC);
  await Bun.sleep(400);
  await check("a slow service is asked for each sentence once, not again and again", slow >= 0 && sentences.length > 0 && sentences.every((s) => s > 6), asked.slice(0, many));
  await check("and when it is quick again, the words come while one speaks, as before", asked.length - many > 6, asked.slice(many));
  await check("with not a word lost", ...(await whole(60, 20_000)));

  // Somebody else's 14 seconds of work are before this person's.
  const others = speak(10), waits = await begin();
  void (free = free.then(() => Bun.sleep(14_000)));
  await later(waits, others);
  await tap(MIC);
  await check("others are before: it says it is still writing", (await says()) === "writing" && (await until(note, Boolean, 7000)) === "Still writing…", await note());
  await Bun.sleep(400);
  const one = await given(10), more = speak(5);
  await tap(MIC);
  await check("a new recording starts all the same", await until(recording, Boolean, 3000), await note());
  await Bun.sleep(more * 1000);
  await tap(MIC);
  await Bun.sleep(400);
  const both = `${one} ${await given(5)}`;
  await check("and every word of both comes, later and in order", (await until(field, (t) => t === both, 25_000)) === both && (await until(note, (t) => !t, 3000)) === "", [both, await field(), await note()]);

  broken = 502;
  const back = speak(24), from = await begin();
  await check("the speech service fails: it says so while one speaks on", (await until(note, Boolean, 14_000)) === "The speech service does not answer (502). What you say is kept.", await note());
  broken = 0;
  await later(from, back);
  await tap(MIC);
  await Bun.sleep(400);
  await check("and when it answers again, all of it is written", ...(await whole(24, 20_000)));

  broken = 502;
  speak(6);
  await later(await begin(), 4);
  await tap(MIC);
  await check("nothing can be written: the button offers one more try, in a few words", (await until(says, (v) => v === "failed", 8000)) === "failed" && (await until(note, (t) => /again/.test(t), 1000)) === "The speech service does not answer (502). Press the button to try again.", [await says(), await note()]);
  await tap(MIC);
  await until(says, (v) => v === "writing", 1000);
  await check("a second failure keeps the sound as well", (await until(says, (v) => v === "failed", 8000)) === "failed", await says());
  broken = 0;
  await tap(MIC);
  await check("one press, and all of it is written", ...(await whole(6, 8000)));
  await check("and the line is gone", (await until(note, (t) => !t, 3000)) === "" && (await until(says, (v) => !v, 3000)) === "", [await note(), await says()]);

  // ---- The button answers the finger, not the browser ----
  await phone.run(`(() => { window.felt = []; navigator.vibrate = (ms) => { felt.push([performance.now(), ms]); return true; }; window.slow = 1500; window.turned = []; const b = document.querySelector("${MIC}"); b.addEventListener("click", () => turned.push(["press", performance.now()]), true); new MutationObserver(() => turned.push([b.dataset.voice, performance.now()])).observe(b, { attributeFilter: ["data-voice"] }); })()`);
  speak(5);
  await phone.run(`(() => { const f = document.querySelector("#cs-input"); f.value = ""; f.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await tap(MIC);
  await until(recording, Boolean, 6000);
  await Bun.sleep(3000);
  await tap(MIC);
  await until(says, (v) => v === "", 9000);
  const { turned, felt } = await js("({ turned, felt })"), at0 = turned[0]?.[1], stop = turned.findLast(([w]) => w === "press")?.[1], then = (what, since) => turned.find(([w, t]) => w === what && t >= since)?.[1] - since;
  await check("a press turns the button within a tenth of a second, long before the browser gives the microphone", then("asked", at0) < 100 && then("on", at0) > 1400 && then("writing", stop) < 100, turned);
  const air = await js(`document.querySelector(".cs-send-btn").getBoundingClientRect().left - document.querySelector("${MIC} .cs-ring").getBoundingClientRect().right`);
  await check("the ring does not touch the button beside it", air >= 2, air);
  await check("and is felt, as is the end", felt.length === 2 && felt[0][0] - at0 < 100 && felt[1][0] - stop < 100, felt);
  const swells = () => js(`getComputedStyle(document.querySelector("${MIC}"), "::before").transform`), still = (value) => phone.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
  await phone.run("window.slow = 0");
  speak(8);
  await begin();
  const moving = await swells();
  await still("reduce");
  await check("where motion is not wanted the button swells no more, and still shows that it listens", moving !== "none" && (await swells()) === "none" && (await recording()), [moving, await swells()]);
  await still("");
  await tap(MIC);
  await until(says, (v) => v === "", 9000);

  await phone.run(`window.refuse = "NotAllowedError"`);
  await tap(MIC);
  await check("no leave to use the microphone: it says where to give it", /Allow it in the browser/.test(await until(note, (t) => /Allow/.test(t), 3000)), await note());
  await phone.run(`window.refuse = null`);

  // ---- The microphone is taken, and the person goes away ----
  speak(5);
  await later(await begin(), 4);
  await phone.run(`microphone.getTracks()[0].dispatchEvent(new Event("ended"))`);
  await check("a call takes the microphone: the recording ends, its words stay, and it says so", (await whole(5, 8000))[0] && !(await recording()) && /took the microphone/.test(await until(note, (t) => /took/.test(t), 3000)), [await given(5), await field(), await note()]);
  const before = await field();
  speak(5);
  await Bun.sleep(600);
  await check("the microphone stays beside the words", await js(`document.querySelector("${MIC}").checkVisibility()`));
  await tap(MIC);
  await until(recording);
  await Bun.sleep(4000);
  await tap(MIC);
  await Bun.sleep(400);
  const after = `${before} ${await given(5)}`;
  await check("and one more press adds to them", (await until(field, (t) => t === after, 8000)) === after, [after, await field(), await note()]);
  speak(5);
  await later(await begin(), 4);
  await phone.run(`Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange"))`);
  await check("the page is left: the microphone is free at once", await until(() => js(`microphone.getTracks().every((t) => t.readyState === "ended")`), Boolean, 400));
  await phone.run(`delete document.hidden`);
  await check("and the words said before are there", ...(await whole(5, 8000)));

  // ---- A reply that was to be spoken, while the voice is asleep ----
  const mcp = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
  const session = (await mcp({ id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  const spoken = await (await mcp({ id: 2, method: "tools/call", params: { name: "void_talk", arguments: { action: "speak", text: "The train leaves at nine." } } }, { "Mcp-Session-Id": session })).json();
  await check("a spoken reply that does not come says so, to the copilot and on the page", spoken.result.structuredContent.voice.ok === false && /about four minutes to wake.+words are in the chat/.test(await until(note, (t) => /spoken/.test(t), 5000)), [spoken, await note()]);

  // ---- Talking ----
  const TALK = "#cs-voice-btn", talking = () => js(`document.querySelector("${TALK}").dataset.voice !== ""`), chat = () => js("document.body.innerText"), silent = () => js(`microphone.getTracks().every((t) => t.readyState === "ended")`);
  const talk = async (is) => {
    mood(is);
    await fetch(`${here}/api/voice/config`, { method: "POST", headers: { "Content-Type": "application/json", cookie: `void_session=${sid}` }, body: "{}" }); // the program starts anew
    speak(8);
    await Bun.sleep(600);
    await phone.run(`document.querySelector("#cs-input").value = ""; window.played = 0; window.microphone = null`);
    await tap(TALK);
  };
  await phone.run(`(() => { const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { if (this.context.state === "running") window.played++; return start.apply(this, a); }; })()`);
  await talk("off");
  await check("the voice program does not start: it says so, and what works instead", /Talking does not start.+still writes/.test(await until(note, (t) => /does not start/.test(t), 28_000)) && !(await talking()), await note());

  await talk("asleep");
  await check("the voice that speaks is asleep: it says so, and the answer is to be read", /four minutes to wake/.test(await until(note, (t) => /wake/.test(t), 28_000)) && (await chat()).includes("The train, at nine."), [await note(), await chat()]);
  await tap(TALK);
  await check("one more press ends the talk, and frees the microphone", (await until(silent, Boolean, 1000)) && !(await talking()) && !(await note()), await note());

  await talk("");
  await check("talking says when it listens", /Listening/.test(await until(note, (t) => /Listening|not/.test(t), 28_000)), await note());
  const voice = [];
  for (let i = 0; i < 15; i++) { voice.push(await js(`Number(document.querySelector("${TALK}").style.getPropertyValue("--w0"))`)); await Bun.sleep(70); }
  await check("its button moves with the voice and rests without one, as the other one", Math.max(...voice) > 0.25 && Math.min(...voice) === 0, voice);
  await check("hears, and answers aloud", (await until(() => js("window.played"), (n) => n >= 5, 15_000)) >= 5 && /What is next today\?/.test(await chat()), [await js("window.played"), await note(), await chat()]);
  await phone.run(`Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange"))`);
  await check("the page is left: the talk ends, and frees the microphone", (await until(silent, Boolean, 1000)) && !(await talking()) && /talk ended/.test(await note()), await note());
  await phone.run("delete document.hidden");

  await talk("");
  await until(note, (t) => /Listening/.test(t), 28_000);
  await phone.run(`microphone.getTracks()[0].dispatchEvent(new Event("ended"))`);
  await check("a call ends the talk, and it says so", /took the microphone/.test(await until(note, (t) => /took/.test(t), 3000)) && !(await talking()), await note());

  fs.renameSync(program, `${program}-gone`);
  await phone.go(`${AWAY}/matrix`);
  await until(() => js(`Boolean(window.VoidViewer?.()?.id && document.querySelector("${MIC}"))`), Boolean, 40_000);
  await Bun.sleep(1500);
  await check("where there is no voice program, talking is not offered; writing is", !(await js(`Boolean(document.querySelector("${TALK}"))`)) && await js(`Boolean(document.querySelector("${MIC}"))`));
  await check("no script fails", phone.errors.every((e) => /WebGL/.test(e)), phone.errors);
} catch (e) {
  failed++;
  console.log(`FAIL ${e.stack}`);
} finally {
  await phone.close();
  outside.close();
  speech.stop(true);
  bridge.kill("SIGKILL");
}
console.log(failed ? `${failed} failed` : "Voice on the phone: all fine");
process.exit(failed ? 1 : 0);
