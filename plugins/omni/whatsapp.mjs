/**
 * The WhatsApp chats the owner chose, and no other: what is written there reaches the copilot like words from Void's own
 * chat, and the copilot answers there.
 *
 * Omni keeps a journal of what happens. Each chosen chat has a consumer of its own there: a filter, so that no other chat
 * ever leaves the server, and a place in the journal. The place moves on only after the copilot's terminal took the words,
 * so nothing is lost while Void, the copilot or the line is away; what was handed over is remembered here by its id, so
 * nothing comes twice. Void asks and waits (a webhook would need a door from the internet into this computer).
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createServer, OmniError } from "./server.mjs";
import { kindOf, languageOf, nameOf, turnOf, wordsOf } from "./words.mjs";

const MB = 1024 * 1024, DAY = 86_400_000;
const KEEP_FILES = 30 * DAY, LARGEST = 40 * MB, SEEN = 300;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "application/pdf": "pdf", "text/plain": "txt" };
const AWAY = "WhatsApp is not connected to Omni.";
const no = (error, message) => ({ ok: false, error, message });
/** A number's address without the device it was written on. */
const bare = (jid) => String(jid ?? "").replace(/:\d+@/, "@");
const ofGroup = (jid) => jid.endsWith("@g.us");

/** Every address WhatsApp itself gives for who wrote it. A name is never among them. */
export function writerOf(raw) {
  const key = raw?.key ?? {};
  const own = ofGroup(String(key.remoteJid ?? "")) ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt];
  return [...own, raw?.resolvedSenderPhone && `${raw.resolvedSenderPhone}@s.whatsapp.net`].filter(Boolean).map(bare);
}

/**
 * `hand(turn, { mine })` answers whether the copilot's terminal took it, which can be long after when that asks something; `mine`: the owner wrote in it. `ready()` whether there is a copilot, `tell(text)` is a note of
 * Void's own, `ownerName()` what the owner is called, `transcribe(bytes, type)` gives the words of a voice message or null, and `link(about)` the
 * address of a place in Void: { ok, link }, "" when a phone has no way to this Void, or why there is no such place. `fill(text, { mine })` puts live
 * values into words, for the owner (`mine`) or for others: { text, left_out }.
 */
export function createWhatsApp({ stateDir, on = () => true, ready = () => true, hand, tell = () => true, ownerName = () => "Owner", transcribe = async () => null, link = async () => ({ ok: true, link: "" }), answered = async () => null, fill = async (text) => ({ text, left_out: [] }), server = createServer(),
  now = Date.now, longPoll = 25_000, settle = 1200, together = 5000, voice = 4000, rest = [2000, 30_000], look = 30_000, patience = 90_000, sure = 4000 }) {
  const dir = path.join(stateDir, "omni"), file = path.join(dir, "chats.json"), files = path.join(dir, "files");
  let stopped = false;

  // --- What the owner chose, how far each chat was read, and which of the copilot's messages asked what (`asked`). Never a key, never what was said.
  const state = (() => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) {
      // A file that is there and can not be read is not "nothing chosen": starting over would lose places and repeat words.
      if (err.code !== "ENOENT") throw new Error(`${file} can not be read: ${err.message}`);
      return { id: randomBytes(4).toString("hex"), me: [], chats: {} };
    }
  })();
  function save() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const half = `${file}.half`;
    fs.writeFileSync(half, JSON.stringify(state, null, 1), { mode: 0o600 });
    fs.renameSync(half, file);
  }
  const chats = () => Object.values(state.chats);
  const chosen = (chat) => !stopped && on() && state.chats[chat.id] === chat;
  /** One of the chosen chats, by its name or its id. */
  function find(said) {
    const want = String(said ?? "").trim().toLowerCase();
    const found = !want && chats().length === 1 ? chats() : chats().filter((c) => c.id === want || nameOf(c.name).toLowerCase() === nameOf(want).toLowerCase());
    return found.length === 1 ? found[0] : null;
  }
  const notChosen = () => no("not_chosen", chats().length ? `Say which chat: ${chats().map((c) => `${nameOf(c.name)} (${c.id})`).join(", ")}. No other chat is open to you.` : "Your human chose no WhatsApp chat yet.");
  const api = (chat, method, route, options) => server.call(chat.server, method, route, options);
  const consumer = (chat) => `/events/consumers/${chat.consumer}`;

  // --- What is wrong, said once and only when it stays.
  const wrong = new Map();
  let since = null;
  const trouble = () => wrong.values().next().value ?? null;
  function judge() {
    if (!wrong.size) { since = null; if (state.told) { delete state.told; save(); } return; }
    since ??= now();
    if (!state.told && now() - since >= patience && tell(`${trouble()} Messages wait there and come when it is back.`)) { state.told = true; save(); }
  }
  async function check() {
    for (const chat of on() ? new Map(chats().map((c) => [c.instance, c])).values() : []) {
      try {
        const { data } = await api(chat, "GET", `/instances/${chat.instance}/status`);
        if (data.isConnected) wrong.delete(chat.instance); else wrong.set(chat.instance, AWAY);
      } catch (err) { wrong.set(chat.instance, err.message); }
    }
    for (const key of wrong.keys()) if (!on() || !chats().some((c) => c.id === key || c.instance === key)) wrong.delete(key);
    judge();
  }

  // --- In
  const record = async (chat, id) => (await api(chat, "GET", `/messages/by-external?${new URLSearchParams({ chatId: chat.id, externalId: id })}`)).data;

  /** What came with a message, copied to this computer: { path, bytes, type }, or null. */
  async function fetched(chat, id, mime) {
    try {
      const { data } = await api(chat, "POST", "/messages/media/download", { body: { chatId: chat.id, externalId: id }, wait: 60_000 });
      const at = new URL(data.downloadUrl, "http://omni.invalid").pathname, own = `/api/v2/media/${chat.instance}/`;
      if (!at.startsWith(own)) return null;
      const r = await server.raw(chat.server, "GET", at.slice("/api/v2".length), { wait: 60_000 });
      if (!r.ok || Number(r.headers.get("content-length")) > LARGEST) return null;
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > LARGEST) return null;
      const type = String(data.mediaMimeType ?? mime ?? "").split(";")[0].trim();
      const to = path.join(files, `${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 64)}.${EXT[type] ?? "bin"}`);
      fs.mkdirSync(files, { recursive: true, mode: 0o700 });
      fs.writeFileSync(to, bytes, { mode: 0o600 });
      return { path: to, bytes, type };
    } catch { return null; }
  }

  /** The words of a voice message: Omni's, when it wrote them out, else Void's own voice service. */
  async function heard(chat, row) {
    for (const until = now() + voice; ;) {
      const m = await record(chat, row.externalId).catch(() => null);
      if (m?.transcription) return { text: m.transcription };
      if (now() >= until) break;
      await Bun.sleep(Math.min(700, voice));
    }
    const got = await fetched(chat, row.externalId, "audio/ogg");
    const text = got && (await transcribe(got.bytes, got.type).catch(() => null));
    return text ? { text } : { text: "", unheard: true, file: got?.path };
  }

  async function messageOf(chat, row, again) {
    const raw = row.rawPayload ?? {}, from = writerOf(raw), owner = from.some((jid) => state.me.includes(jid));
    const type = row.contentType ?? "text", info = Object.values(raw.message ?? {}).find((v) => v?.contextInfo)?.contextInfo;
    const m = { who: owner ? ownerName() : raw.pushName, owner, text: row.textContent, type, forwarded: Boolean(info?.isForwarded), again };
    if (type === "audio") Object.assign(m, await heard(chat, row));
    else if (["image", "video", "document", "sticker"].includes(type)) m.file = (await fetched(chat, row.externalId, row.mediaMimeType))?.path ?? "(it could not be fetched)";
    if (row.replyToExternalId) {
      // As Omni has it: the words a message quotes are chosen by who sends it.
      const to = await record(chat, row.replyToExternalId).catch(() => null);
      if (to) m.answers = { mine: to.isFromMe, text: to.textContent || to.transcription || kindOf(to.messageType) };
    }
    return m;
  }

  /**
   * The owner's own words, as WhatsApp's answer to the very message that asked: they answer that question, as on its card. Whatever leaves
   * a doubt closes nothing: another person, words that are not theirs or were written out by a machine, a message that answers none or another one.
   */
  async function closes(chat, row, m) {
    const q = m.owner && m.type === "text" && !m.forwarded && row.replyToExternalId && state.asked?.find((a) => a.message === row.replyToExternalId && a.chat === chat.id);
    if (!q || !wordsOf(m.text)) return null;
    const { card, id, text } = q, done = await answered({ card, id, text }, m.text).catch((err) => { console.error(`[omni] ${err.message}`); return null; });
    if (!done) state.asked = state.asked.filter((a) => a !== q); // that question does not stand there any more
    return done;
  }

  /** Omni filters already. This is what holds if it ever does not. */
  const belongs = (chat, row) => row.eventType === "message.received" && row.instanceId === chat.instance && chat.jids.includes(bare(row.rawPayload?.rawChatId))
    && row.externalId && row.direction !== "outbound" && row.rawPayload.isFromMe !== true && row.rawPayload.key?.fromMe !== true;
  const pull = (chat, waitMs) => api(chat, "POST", `${consumer(chat)}/pull?limit=50&waitMs=${waitMs}`, { wait: waitMs + 15_000 });

  /** One look at a chat. Answers false when its words have to wait for the copilot. */
  async function round(chat, made) {
    let page = await pull(chat, longPoll);
    const fresh = () => page.items.filter((row) => belongs(chat, row) && !chat.seen.includes(row.externalId));
    if (!page.items.length) return true;
    // What somebody writes in one go comes in one go.
    for (const until = now() + together, more = { was: 0 }; fresh().length > more.was && now() < until && !page.hasMore;) {
      more.was = fresh().length;
      await Bun.sleep(settle);
      page = await pull(chat, 0);
    }
    const rows = [...new Map(fresh().map((row) => [row.externalId, row])).values()];
    if (rows.length) {
      if (!chosen(chat) || !ready()) return false;
      for (const row of rows) if (!made.has(row.externalId)) made.set(row.externalId, await messageOf(chat, row, chat.giving?.includes(row.externalId)));
      if (!chosen(chat)) return false;
      for (const row of rows) { const m = made.get(row.externalId); if (m.closes === undefined) m.closes = await closes(chat, row, m); }
      chat.giving = rows.map((row) => row.externalId);
      save();
      const given = rows.map((row) => made.get(row.externalId)), taken = await hand(turnOf(chat, given), { mine: given.some((m) => m.owner) });
      if (taken) { chat.seen = [...chat.seen, ...chat.giving].slice(-SEEN); chat.last = rows.at(-1).receivedAt; }
      delete chat.giving;
      save();
      if (!taken) return false;
      for (const m of given) m.closes?.sent();
      made.clear();
    }
    if (chosen(chat)) await api(chat, "POST", `${consumer(chat)}/ack`, { body: { cursor: page.cursor } }).catch((err) => { if (err.status !== 400) throw err; }); // 400: it is further already
    return true;
  }

  async function enroll(chat) {
    const filters = [
      { field: "rawChatId", operator: "regex", value: `^(${chat.jids.map((jid) => jid.replace(/[^\w@-]/g, "\\$&")).join("|")})$` },
      { field: "isFromMe", operator: "neq", value: true }, // what this number itself wrote
    ];
    await api(chat, "POST", "/events/consumers", { body: { name: chat.consumer, eventType: "message.received", scoped: true, instanceIds: [chat.instance], waitForReady: true, filters } });
    // Omni forgot it and has it again: from where it was. What came already is known by its id.
    if (chat.last) await api(chat, "POST", `${consumer(chat)}/seek`, { body: { toTime: chat.last } }).catch(() => {});
  }

  async function follow(chat) {
    const made = new Map(); // what is ready to be handed over: a voice message is written out once
    let wait = rest[0];
    while (!stopped && state.chats[chat.id] === chat) {
      if (!on() || !ready()) { await Bun.sleep(rest[0]); continue; }
      try {
        const began = now(), done = await round(chat, made);
        if (wrong.delete(chat.id)) judge();
        if (!done) { await Bun.sleep(wait); wait = Math.min(wait * 2, rest[1]); continue; }
        wait = rest[0];
        if (now() - began < 300) await Bun.sleep(300); // a server that answers at once is not asked without end
      } catch (err) {
        if (stopped || state.chats[chat.id] !== chat) return;
        if (err.status === 404) { try { await enroll(chat); await Bun.sleep(rest[0]); continue; } catch (later) { err = later; } }
        if (!(err instanceof OmniError)) console.error(`[omni] ${err.message}`);
        wrong.set(chat.id, err instanceof OmniError ? err.message : "Void could not read a WhatsApp message.");
        judge();
        await Bun.sleep(wait);
        wait = Math.min(wait * 2, rest[1]);
      }
    }
  }

  // --- Out
  const stateOf = (m) => (m?.isFromMe ? m.deliveryStatus ?? "sent" : undefined);
  const recent = async (chat, limit = 50) => (await api(chat, "GET", `/chats/${chat.id}/messages?limit=${limit}`)).items.sort((a, b) => Date.parse(a.platformTimestamp) - Date.parse(b.platformTimestamp));
  /** The message meant by some of its words, or the last one somebody else wrote. */
  async function meant(chat, words) {
    const all = await recent(chat), want = nameOf(words, 500).replace(/…$/, "").toLowerCase();
    return all.findLast((m) => (words === true || !want ? !m.isFromMe : m.externalId === words || nameOf(m.textContent || m.transcription, 9000).toLowerCase().includes(want)));
  }
  /** Says it later only when it went wrong. */
  async function watch(chat, id) {
    for (const wait of [5000, 15_000, 60_000, 240_000]) {
      const m = await record(chat, id).catch(() => null);
      if (["delivered", "read"].includes(m?.deliveryStatus) || stopped) return;
      if (m?.deliveryStatus === "failed") return void tell(`Your message in ${nameOf(chat.name)} was not delivered: “${nameOf(m.textContent, 80)}”.`);
      await new Promise((done) => setTimeout(done, wait).unref?.());
    }
  }

  async function send({ chat: said, text, answer, react, file: at, voice: spoken, about, asks }, own = false) {
    const chat = find(said);
    if (!chat) return notChosen();
    let words = typeof text === "string" ? text.trim() : "", note, question = null, unasked = false;
    if (!words && !react && !at) return no("nothing_to_send", "Give text, react or file.");
    if (react && (words || at || about !== undefined)) return no("one_at_a_time", "A reaction goes alone.");
    if (about !== undefined) {
      if (at && Bun.file(String(at)).type.startsWith("audio/")) return no("one_at_a_time", "A sound file shows no words, so it carries no link. Send the words with about on their own.");
      const place = await link(about);
      if (!place.ok) return place;
      // Only the message that puts the question can be answered: in its exact words, or as the copilot says it does.
      const plain = (s) => nameOf(s, 9000).toLowerCase();
      if (place.asks && (asks === true || plain(words).includes(plain(place.asks.text)))) question = place.asks;
      unasked = Boolean(place.asks) && !question && asks !== false;
      // It leads into the owner's own Void: nobody else could open it, and nobody else is told of it.
      if (!isMine(chat)) note = "No link was added: only your human's own chat gets one, others cannot open it.";
      else if (!place.link) note = "No link was added: this Void has no address that a phone can open.";
      else words = [words, place.link].filter(Boolean).join("\n");
    }
    // A live name says there how it is now. To anybody but the owner only what is for everybody.
    const live = await fill(words, { mine: isMine(chat) });
    words = live.text;
    if (live.left_out.length) note = [note, `Left out, because others read this chat and it is not for everybody: ${live.left_out.join(", ")}. “(private)” stands there instead.`].filter(Boolean).join(" ");
    const closing = question ? { asks: "When your human answers this very message, that closes the question on the card." } : {};
    if (unasked) note = [note, "That card asks something. An answer to this message does not close it: if it puts that question, send it with asks: true."].filter(Boolean).join(" ");
    if (asks === true && !question) return no("no_question", "Not sent: about has to be a card that asks something now.");
    const to = { instanceId: chat.instance, to: chat.to };
    let route = "", body;
    try {
      const target = answer || react ? await meant(chat, answer ?? true) : null;
      if ((answer || react) && !target) return no("no_such_message", "No message there has these words.");
      if (react) [route, body] = ["/reaction", { ...to, messageId: target.externalId, emoji: String(react) }];
      else if (at) {
        const f = path.isAbsolute(String(at)) && fs.existsSync(at) && fs.statSync(at);
        if (!f || !f.isFile()) return no("no_such_file", "file is the whole path of a file on this computer.");
        if (f.size > LARGEST) return no("too_large", `A file has at most ${LARGEST / MB} MB.`);
        const mimeType = Bun.file(at).type.split(";")[0], first = mimeType.split("/")[0];
        const type = ["image", "video", "audio"].includes(first) && mimeType !== "image/svg+xml" ? first : "document";
        [route, body] = ["/media", { ...to, type, mimeType, filename: path.basename(at), base64: fs.readFileSync(at).toString("base64"), ...(words && { caption: words }), ...(type === "audio" && spoken && { voiceNote: true }) }];
      } else body = { ...to, text: words };
      if (target && !react) body.replyTo = target.externalId;
    } catch (err) { return no("not_sent", `Not sent. ${err.message}`); }
    let id;
    try {
      const { data } = await api(chat, "POST", `/messages/send${route}`, { body, wait: 120_000 });
      if (data?.status === "filtered") return no("not_sent", "Not sent: Omni left nothing of these words.");
      id = data?.messageId;
    } catch (err) {
      // Never sent again by itself: twice is worse than a question.
      return err.unsure ? no("not_sure", "It may have been sent: Omni did not say. Look with whatsapp before you send it again.") : no("not_sent", `Not sent. ${err.message}`);
    }
    if (question && id) { state.asked = [...(state.asked ?? []), { message: id, chat: chat.id, ...question }].slice(-SEEN); save(); }
    if (react || !id) return { ok: true, state: "sent", ...(note && { note }) };
    let m = null;
    for (const until = now() + sure; now() < until && !["delivered", "read", "failed"].includes(m?.deliveryStatus);) { await Bun.sleep(Math.min(500, sure)); m = await record(chat, id).catch(() => null); }
    if (m?.deliveryStatus === "failed") return no("not_sent", "WhatsApp did not deliver it.");
    if (!["delivered", "read"].includes(m?.deliveryStatus) && !own) void watch(chat, id);
    return { ok: true, state: stateOf(m) ?? "sent", ...closing, ...(note && { note }) };
  }

  /** The language of the last words the owner wrote there that say one. Void's page is in English, so that is what holds otherwise. */
  async function languageIn(chat) {
    const theirs = (await recent(chat).catch(() => [])).filter((m) => !m.isFromMe);
    for (const m of theirs.reverse()) { const is = languageOf(m.textContent || m.transcription); if (is) return is; }
    return "en";
  }
  const ownersChat = () => (on() && chats().find(isMine)) || null;
  /** Void's own word to the owner, not the copilot's: into the chat with the owner alone, and nowhere else. `said`: { en, pt }. */
  async function tellOwner(said) {
    const chat = ownersChat();
    return chat ? send({ chat: chat.id, text: said[await languageIn(chat)] }, true) : no("no_chat", "The owner has no WhatsApp chat of their own here.");
  }

  // --- What the owner chose
  const isMine = (chat) => !chat.group && chat.jids.some((jid) => state.me.includes(jid));
  async function choose({ chat: id, name, mine, stop: leave }) {
    if (leave) {
      const chat = find(id);
      if (!chat) return notChosen();
      delete state.chats[chat.id]; // whose number is the owner's stays known: a group may still need it
      save();
      await api(chat, "DELETE", consumer(chat)).catch(() => {}); // it holds nothing but a place
      return { ok: true, chats: chats().map((c) => nameOf(c.name)) };
    }
    if (!ID.test(String(id))) return no("which_chat", "chat is the id Omni has for it, as omni chats list shows.");
    const at = server.current();
    if (!at) return no("not_set_up", "Omni is not set up on this computer.");
    try {
      const had = state.chats[id], { data } = await server.call(at, "GET", `/chats/${id}`);
      if (data.channel !== "whatsapp-baileys" || !data.externalId) return no("not_whatsapp", "That is not a WhatsApp chat Void can follow.");
      const jids = [...new Set([data.externalId, data.canonicalId].filter((jid) => /@(lid|s\.whatsapp\.net|g\.us)$/.test(jid ?? "")).map(bare))], group = jids.some(ofGroup);
      if (!jids.length) return no("not_whatsapp", "That is not a WhatsApp chat Void can follow.");
      if (mine && group) return no("not_a_person", "Only a chat with your human alone can say which number is theirs.");
      const called = nameOf(name || (had?.name ?? data.name)) || (group ? "a group" : "a person");
      if (chats().some((c) => c.id !== id && nameOf(c.name).toLowerCase() === called.toLowerCase())) return no("same_name", `Another chosen chat is called ${called}. Give this one a name.`);
      if (mine !== undefined) state.me = [...state.me.filter((jid) => !jids.includes(jid)), ...(mine ? jids : [])];
      if (had) had.name = called;
      else {
        const chat = { id, server: at, instance: data.instanceId, to: data.externalId, jids, group, name: called, consumer: `void-${state.id}-${id.slice(0, 8)}-${randomBytes(3).toString("hex")}`, seen: [] };
        await enroll(chat);
        state.chats[id] = chat;
        void follow(chat);
      }
      save();
      return { ok: true, chat: called, group, ...(isMine(state.chats[id]) && { owner: true }), chats: chats().map((c) => nameOf(c.name)) };
    } catch (err) { return no("not_chosen", err.message); }
  }

  async function read({ chat: said, last = 20 }) {
    if (said === undefined) return { ok: true, chats: chats().map((c) => ({ chat: nameOf(c.name), id: c.id, group: c.group, ...(isMine(c) && { owner: true }) })), state: trouble() ?? (chats().length ? "Connected." : "No chat was chosen yet.") };
    const chat = find(said);
    if (!chat) return notChosen();
    try {
      const all = await recent(chat, Math.min(Math.max(Number(last) || 20, 1), 100));
      return { ok: true, chat: nameOf(chat.name), messages: all.map((m) => ({
        at: m.platformTimestamp, who: m.isFromMe ? "you" : nameOf(m.senderDisplayName) || "somebody", ...(!m.isFromMe && writerOfRecord(m) && { owner: true }), text: wordsOf(m.textContent || m.transcription),
        ...(kindOf(m.messageType) && { kind: kindOf(m.messageType) }), ...(m.isFromMe && { state: stateOf(m) }),
      })) };
    } catch (err) { return no("no_answer", err.message); }
  }
  const writerOfRecord = (m) => ["lid", "s.whatsapp.net"].some((at) => state.me.includes(`${m.senderPlatformUserId}@${at}`));

  // --- Its life
  const forget = () => { try { for (const name of fs.readdirSync(files)) if (fs.statSync(path.join(files, name)).mtimeMs < now() - KEEP_FILES) fs.rmSync(path.join(files, name), { force: true }); } catch { /* none yet */ } };
  forget();
  const timers = [setInterval(() => void check(), look), setInterval(forget, DAY)];
  for (const t of timers) t.unref?.();
  for (const chat of chats()) void follow(chat);
  return { send, tellOwner, reachesOwner: () => ownersChat() !== null, choose, read, trouble, check, stop() { stopped = true; timers.forEach(clearInterval); } };
}
