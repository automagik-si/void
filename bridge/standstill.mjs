/**
 * The copilot stands still while a question is open in its terminal, and it cannot say so itself. Then its owner hears of it in their own
 * WhatsApp chat: what is needed from them, and the link that leads there. Once for each question.
 *
 * It is silent when nothing is needed: before its time, while the question ends by itself anyway, and when it is over. An unattended Claude Code
 * blocks what it asks after two minutes, so the time is a little longer than that. Who wrote from WhatsApp and waits hears it at once.
 *
 * It only tells. Nothing here answers, and what is written to WhatsApp says what kind of thing is asked, never the words of the terminal:
 * they can hold a secret.
 */
import fs from "node:fs";
import path from "node:path";
import { placeOf } from "../web/app/src/address.ts";

const SOON = 15_000; // words from WhatsApp that wait so long are answered with the notice, also before its time
const TRIES = 3, REST = 60_000; // a notice WhatsApp did not take

/** What is said, in the two languages the owner may read it in. Which one is chosen where it is sent. */
const SAYS = {
  en: {
    does: { Bash: "run a command", Edit: "change a file", Write: "write a file", MultiEdit: "change a file", NotebookEdit: "change a file", Read: "read a file", WebFetch: "open a web page", WebSearch: "search the web" },
    may: (name, does = "go on") => `${name} needs your yes or no to ${does}.`,
    needs: { question: (name) => `${name} needs an answer that only you can give.`, auth: (name) => `${name} needs you to sign in.`, other: (name) => `${name} needs you at its terminal.` },
    first: (name) => `${name} needs your answer first. Then it reads what you wrote.`,
    here: (link) => link || "Answer in Void.",
    there: (link) => (link ? `Answer in the terminal, it opens here: ${link}` : "Answer in its terminal, in Void."),
  },
  pt: {
    does: { Bash: "rodar um comando", Edit: "mudar um arquivo", Write: "escrever um arquivo", MultiEdit: "mudar um arquivo", NotebookEdit: "mudar um arquivo", Read: "ler um arquivo", WebFetch: "abrir uma página da web", WebSearch: "pesquisar na web" },
    may: (name, does = "continuar") => `${name} precisa do seu sim ou não para ${does}.`,
    needs: { question: (name) => `${name} precisa de uma resposta que só você pode dar.`, auth: (name) => `${name} precisa que você faça login.`, other: (name) => `${name} precisa de você no terminal.` },
    first: (name) => `${name} precisa da sua resposta primeiro. Depois lê o que você escreveu.`,
    here: (link) => link || "Responda no Void.",
    there: (link) => (link ? `Responda no terminal, ele abre aqui: ${link}` : "Responda no terminal, no Void."),
  },
};

/** What is asked is said as a kind of thing. `here`: Void shows it with its buttons. `first`: they wrote again meanwhile. */
export function noticeOf({ name, kind, tool, here, link, first = false }) {
  const say = (s) => `${first ? s.first(name) : kind === "permission" ? s.may(name, Object.hasOwn(s.does, tool) ? s.does[tool] : undefined) : (s.needs[kind] ?? s.needs.other)(name)}\n${here ? s.here(link) : s.there(link)}`;
  return { en: say(SAYS.en), pt: say(SAYS.pt) };
}

/** Where the copilot stands still: in the terminal that has the chat, or in the one of its next session, for which words wait, too. */
export function standsAt({ own, coming }, live) {
  if (!own && !coming) return false;
  if (!live.all()) return null;
  const [t] = [own, coming].map((a) => a && live.get(a)).filter((one) => one?.status?.state === "blocked");
  return Boolean(t) && { since: t.status_ms, kind: t.status.kind, msg: t.status.msg, ...(t.address !== own && { address: t.address }) };
}

export function createStandstill({
  file, // which question was told, so that a restart does not tell it again
  stands, // () => { since, kind, msg, address? } while a question is open in the copilot's terminal (or in the one of its next session, `address`), false when none is, null when nothing is known
  asked, // () => { tool, here, until } when Void itself shows that question, null when it cannot, undefined while it still looks
  held, // () => the words that wait: [{ mine, keep }]
  name, // () => what the copilot is called
  link = () => "", // (place) => its address, for the owner's phone
  minutes = () => 3,
  reaches, // () => whether the owner has a chat of their own now: not while Void is starting, and perhaps chosen later
  send, // async ({ en, pt }) => { ok, error } of that chat; error "no_chat" when there is none after all
  now = Date.now,
}) {
  // Of the question that stands there. `notice`: null, "sent" or "off". `replied`: who wrote from WhatsApp was told that it comes first.
  let is = null, first = null, saved = "", busy = Promise.resolve();
  try { is = JSON.parse(saved = fs.readFileSync(file, "utf8")); } catch {}
  function save() {
    const text = JSON.stringify(is);
    if (text === saved) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    saved = text;
  }
  const waits = () => held().filter((h) => h.mine), isDue = (s) => now() - s.since >= minutes() * 60_000;

  async function look() {
    const s = stands();
    if (s === null) return; // `hc` does not answer: neither open nor over
    if (!s) { first = is = null; return save(); }
    if (is?.since !== s.since) { is = { since: s.since, notice: null, tries: 0, at: 0, replied: false }; first = null; }
    const far = waits().some((h) => !h.keep), seen = s.address ? null : asked();
    if (far) first ??= now();
    const tell = !is.notice && (isDue(s) || (far && now() - first >= SOON)) && now() - is.at >= REST, again = far && is.notice === "sent" && !is.replied; // they wrote after it
    let text = null;
    if (reaches() && seen !== undefined && !(seen?.until > now()) && (tell || again)) {
      const here = Boolean(seen?.here), tool = seen?.tool || /^approve ([\w-]{1,80}): /.exec(s.msg ?? "")?.[1];
      text = noticeOf({ name: name(), kind: s.kind, tool, here, link: link(here ? "question" : s.address ? placeOf("terminal", s.address) : "terminal"), first: again });
      Object.assign(is, { replied: far }, tell && { notice: "sent", tries: is.tries + 1, at: now() });
    }
    save();
    if (!text) return;
    const out = await send(text);
    // Whether it arrived is not known: never again.
    if (tell && !out.ok && out.error !== "not_sure") { Object.assign(is, { replied: false }, out.error === "no_chat" ? { notice: null, tries: is.tries - 1 } : { notice: is.tries >= TRIES ? "off" : null }); save(); }
  }
  return {
    look: () => (busy = busy.then(look).catch((e) => console.error(`[standstill] ${e.message}`))),
    /** For the owner's page: since when, and whether words of theirs wait. Null before its time. */
    stood() { const s = stands(); return s && isDue(s) ? { since: s.since, words: waits().length > 0 } : null; },
  };
}
