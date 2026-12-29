/**
 * WhatsApp messages as the copilot reads them: one line each, with nothing in it but who, where and the words. Other people
 * choose their names and their words, so neither may look like something else: only what Void wrote begins a line with a
 * bracket, and only the owner's number is called "(owner)".
 */
/** Out with what a terminal would obey, and with what hides text or turns it round. */
const visible = (s) => String(s ?? "").replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, "\n").replace(/\t/g, " ")
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, "");
const cut = (s, most) => (s.length > most ? `${s.slice(0, most).trim()}…` : s);
/** What may stand in a header: a name, or a few words that somebody answers to. */
export const nameOf = (s, most = 60) => cut(visible(s).replace(/[[\](){}<>·\s“”"]+/g, " ").trim(), most);
/** `<` before a letter could begin a note of the copilot's own program. */
export const wordsOf = (s) => cut(visible(s).trim().replace(/<(?=[/!a-z])/gi, "‹").replace(/\[(?=\s*(void|whatsapp)\b)/gi, "("), 8000);

const KINDS = { image: "a picture", video: "a video", audio: "a voice message", document: "a file", sticker: "a sticker", contact: "a contact", location: "a place", poll: "a poll" };
export const kindOf = (type) => (!type || type === "text" ? null : KINDS[type] ?? "something Void can not show");

/**
 * `messages`: { who, owner, text, type?, file?, unheard?, forwarded?, answers?: { mine, text }, closes?: { title }, again? }, oldest first, all of `chat`
 * ({ name, group }). What the same person wrote one after the other stands under one header.
 */
export function turnOf(chat, messages) {
  const lines = [];
  let before = null;
  for (const m of messages) {
    const who = `${nameOf(m.who) || "somebody"}${m.owner ? " (owner)" : ""}`, kind = kindOf(m.type), about = [];
    if (kind) about.push(`${kind}${m.unheard ? " nobody could write out" : ""}${m.file ? ` ${m.file}` : ""}`);
    if (m.forwarded) about.push("forwarded, not their own words");
    if (m.answers) about.push(`in answer to ${m.answers.mine ? "your " : ""}“${nameOf(m.answers.text, 100) || "a message without words"}”`);
    if (m.closes) about.push(`it answers the question on the card “${nameOf(m.closes.title, 100)}”`);
    if (m.again) about.push("maybe the second time: Void was restarted");
    const words = (wordsOf(m.text) || "(no words)").split("\n").join("\n> ");
    if (before === who && !about.length) lines.push(`> ${words}`);
    else lines.push(`[${["WhatsApp", ...(chat.group ? [nameOf(chat.name) || "a group"] : []), who, ...about].join(" · ")}]: ${words}`);
    before = about.length ? null : who;
  }
  return lines.join("\n");
}

// Words that are common in the one language and none in the other.
const COMMON = {
  pt: new Set("que não nao você voce vc está tá ta pra para com uma um de da em é eu isso esse essa já mais mas foi sim oi olá ola bom boa tudo obrigado obrigada valeu beleza blz quero pode fazer faz manda agora hoje ontem amanhã amanha como quando onde porque meu minha mim aqui ele ela tem qual quem também tambem cadê cade vamos".split(" ")),
  en: new Set("the and is are was you your what it it's this that of in on i i'm i'll my we they have has can could will would should please yes thanks thank how when where why not with don't hello hi good does did be been done get got".split(" ")),
};
/** "pt" or "en", by which common words there are more of; null when nothing tells, as an emoji. */
export function languageOf(text) {
  const words = String(text ?? "").normalize("NFC").toLowerCase().replace(/https?:\S+/g, " ").replace(/’/g, "'").match(/[\p{L}']+/gu) ?? [];
  const pt = words.filter((w) => COMMON.pt.has(w) || /[ãõç]/.test(w)).length, en = words.filter((w) => COMMON.en.has(w)).length;
  return pt === en ? null : pt > en ? "pt" : "en";
}
