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
/** The microphone hears `count` words, with a rest after every twelfth, over a room that hisses. `loud` is how loud they arrive (RMS). Gives back when the last one is said. */
function speak(count, { loud = 0.1, room = 0.0004, after = 4 } = {}) {
  const starts = Array.from({ length: count }, (_, i) => BEFORE + i * WORD + Math.floor(i / 12) * 0.8), ends = (starts.at(-1) ?? 8) + WORD;
  const pcm = Float32Array.from({ length: Math.ceil((ends + after) * RATE) }, () => (Math.random() * 2 - 1) * room * 1.7);
  starts.forEach((from, i) => [i >> 4, i & 15].forEach((digit, n) => {
    const begin = Math.round((from + n * (SOUND + BETWEEN)) * RATE), length = Math.round(SOUND * RATE);
    for (let k = 0; k < length; k++) pcm[begin + k] += loud * Math.min(1, k / 200, (length - k) / 200) * (Math.sin((2 * Math.PI * LOW[digit >> 2] * k) / RATE) + Math.sin((2 * Math.PI * HIGH[digit & 3] * k) / RATE));
  }));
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
  }).filter(Boolean), words = [];
  for (let i = 0; i + 1 < digits.length; i++) if (digits[i + 1].from - digits[i].to < 12) { words.push(`w${digits[i].digit * 16 + digits[i + 1].digit}`); i++; }
  return { seconds: n / rate, text: words.join(" ") };
}

// ---- The stand-ins ----
const asked = []; // how many seconds of sound each request to the speech service carried
let broken = 0, running = 0, together = 0, free = Promise.resolve();
/** As the real one: one request after the other, and 4 seconds of speech take 1, 23 seconds take 10. */
const queued = (seconds) => (free = free.then(() => Bun.sleep(1000 * (0.25 * seconds + 0.0083 * seconds ** 2))));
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

/** Stands in for alex-serve: it hears a word or two, then answers with half a second of sound. */
write(path.join(dir, "voice-program"), `#!${process.execPath}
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
    ALEXANDRIA_BASE_URL: speech.url.origin, ALEX_API_KEY: "made-up", VOID_ALEX_VOICE_PORT: String(voicePort), ALEX_SERVE_BIN: path.join(dir, "voice-program") },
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
const recording = () => js(`document.querySelector("${MIC}").classList.contains("recording")`), glow = () => js(`Number(document.querySelector("${MIC}").style.getPropertyValue("--mic-level"))`);
/** An empty field, and the microphone pressed. Gives back when its sound began to come. */
async function begin() {
  await Bun.sleep(600); // no finger is faster
  await phone.run(`document.querySelector("#cs-input").value = ""; window.given = []`);
  asked.length = 0;
  await tap(MIC);
  await until(() => js("window.given.length > 0"));
  return Date.now();
}
/** The words the microphone gave the page since it was pressed. On a busy computer Chrome's made-up one leaves some out, which is not Void's doing. */
async function given(count) {
  const sound = Buffer.from(await phone.run(`(async () => { const all = await new Blob(window.given).arrayBuffer(), pcm = new Int16Array(all).filter((_, i) => i % 3 === 0); return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(",")[1]); r.readAsDataURL(new Blob([pcm])); }); })()`, undefined, undefined, 20_000), "base64");
  const { text } = listen(Buffer.concat([wavOf([], 16000), sound])), n = text.split(" ").length;
  if (n < count * 0.8) throw new Error(`this computer is too busy for the check: ${n} of ${count} words got into the page`);
  return text;
}
/** Whether all of them are in the field, now or before `ms` are over. */
async function whole(count, ms) {
  const want = await given(count), got = await until(field, (t) => t === want, ms);
  return [got === want, { want, got, note: await note() }];
}
const later = (since, seconds) => Bun.sleep(Math.max(0, since + seconds * 1000 - Date.now()));

try {
  await phone.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await phone.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const { link } = await (await fetch(`${here}/api/phone`, { method: "POST", headers: { cookie: `void_session=${sid}` } })).json();
  await phone.go(link);
  await until(() => js(`location.pathname === "/matrix" && Boolean(window.VoidViewer?.()?.id && document.querySelector("${MIC}"))`), Boolean, 40_000);
  // Phones differ in how much louder they make a voice. This one leaves it as it is, and shows its microphone to the check.
  await phone.run(`(() => { const m = navigator.mediaDevices, get = m.getUserMedia.bind(m); m.getUserMedia = async (c) => { if (window.refuse) throw new DOMException("no", window.refuse); return (window.microphone = await get({ audio: { ...c.audio, autoGainControl: false } })); };
    const Node = window.AudioWorkletNode; window.AudioWorkletNode = class extends Node { constructor(...a) { super(...a); window.given = []; this.port.addEventListener("message", ({ data }) => window.given.push(data.mic)); } }; })()`);

  // ---- Any voice, near or far ----
  for (const [name, loud, room] of [["loud", 0.2], ["quiet", 0.01], ["very quiet", 0.0025], ["noisy room's", 0.08, 0.01]]) {
    const ends = speak(10, { loud, room }), since = await begin(), light = [];
    await until(async () => { light.push(await glow()); return field(); }, Boolean, 8000);
    const first = (Date.now() - since) / 1000 - BEFORE;
    await check(`a ${name} voice: the first words show within three seconds`, first < 3, [first, await field(), await note()]);
    await later(since, ends);
    await tap(MIC); // right after the last word
    await Bun.sleep(400);
    await check(`a ${name} voice: all of it is in the field`, ...(await whole(10, 10_000)));
    await check(`a ${name} voice: the button glows with it`, Math.max(...light) > 0.08 && Math.min(...light) < Math.max(...light) / 2, light);
  }

  // ---- Long ----
  const COUNT = Number(process.env.WORDS || 120), ends = speak(COUNT), since = await begin();
  let late = 0;
  while (Date.now() < since + ends * 1000) {
    await Bun.sleep(500);
    const said = Math.floor(((Date.now() - since) / 1000 - BEFORE) / (WORD + 0.8 / 12)), shown = (await field()).split(" ").length;
    late = Math.max(late, (Math.min(said, COUNT) - shown) * WORD);
  }
  await tap(MIC);
  await Bun.sleep(400);
  await check(`${Math.round(ends)} seconds: nothing is lost, nothing is twice`, ...(await whole(COUNT, 12_000)));
  const [end, seen] = await js(`(({ scrollHeight, scrollTop, clientHeight }) => [scrollHeight, scrollTop + clientHeight])(document.querySelector("#cs-input"))`);
  await check("the newest words are in sight", seen > end - 3, [seen, end]);
  await check("and the words stay less than a sentence and its writing behind the voice", late < 14, late);
  await check("each sound went once, but for the first two seconds, in pieces, one at a time", Math.max(...asked) < 12.5 && asked.reduce((a, b) => a + b) < ends + 3 && together === 1, [asked, ends, together]);

  // ---- Sent while speaking ----
  const stops = speak(8), started = await begin();
  await later(started, stops);
  await tap(".cs-send-btn");
  await check("Send takes the last words along", (await until(() => fs.readFileSync(path.join(dir, "sent"), "utf8"), Boolean, 8000))?.includes(await given(8)), [await given(8), await field(), await note()]);
  await check("and the field is empty again", (await field()) === "" && !(await recording()), await field());

  // ---- What goes wrong is said ----
  speak(0, { room: 0.02 });
  await begin();
  await check("a noisy room without a voice: it says so", /No voice to hear/.test(await until(note, Boolean, 12_000)), await note());
  await check("writes nothing, and hardly asks the service", (await field()) === "" && asked.length < 2, [await field(), asked]);
  await tap(MIC);
  await check("nor does the end of it pass in silence", /No words came out/.test(await until(note, (t) => /No words came/.test(t), 4000)), await note());

  speak(0, { room: 0 });
  await begin();
  await check("a microphone that gives nothing: it says so", /gives no sound/.test(await until(note, Boolean, 6000)), await note());
  await tap(MIC);

  // Somebody else's 14 seconds of work are before this person's.
  const others = speak(10), waits = await begin();
  void (free = free.then(() => Bun.sleep(14_000)));
  await later(waits, others);
  await tap(MIC);
  await check("others are before: it says it is still writing", (await until(note, Boolean, 3000)) === "Still writing…", await note());
  await Bun.sleep(400);
  const one = await given(10), more = speak(5);
  await tap(MIC);
  await check("a new recording starts all the same", await until(recording, Boolean, 3000), await note());
  await Bun.sleep(more * 1000);
  await tap(MIC);
  await Bun.sleep(400);
  const both = `${one} ${await given(5)}`;
  await check("and every word of both comes, later and in order", (await until(field, (t) => t === both, 25_000)) === both && (await until(note, (t) => !t, 3000)) === "", [both, await field(), await note()]);

  const again = "#cs-voice-note button";
  broken = 502;
  const back = speak(24), from = await begin();
  await check("the speech service fails: it says so, and keeps what was said", (await until(note, Boolean, 14_000)) === "The speech service does not answer (502). What you said is kept. Try again", await note());
  broken = 0;
  await tap(again);
  await later(from, back);
  await tap(MIC);
  await Bun.sleep(400);
  await check("one press on Try again writes all of it", ...(await whole(24, 20_000)));
  await check("and the line is gone", (await until(note, (t) => !t, 3000)) === "", await note());

  broken = 502;
  speak(6);
  await later(await begin(), 4);
  await tap(MIC);
  await until(note, (t) => /kept/.test(t), 6000);
  await until(() => js(`document.querySelector("${again}").checkVisibility() && !document.querySelector("${MIC}").classList.contains("recording")`));
  await Bun.sleep(500);
  await tap(again);
  await check("a second failure throws the sound away, and says that, too", /what you said last is lost/.test(await until(note, (t) => /lost/.test(t), 6000)) && !(await js(`document.querySelector("${again}").checkVisibility()`)), await note());
  broken = 0;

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
