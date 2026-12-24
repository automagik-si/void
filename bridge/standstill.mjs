/**
 * The copilot stands still while a question is open in its terminal, and it cannot say so itself. Then its owner hears of it: once for each
 * question, in Void and in their own WhatsApp chat, and once more when it is over, if words of theirs had waited.
 *
 * It only tells. Nothing here answers, and what is written to WhatsApp says what kind of thing is asked, never the words of the terminal:
 * they can hold a secret.
 */
import fs from "node:fs";
import path from "node:path";

const SOON = 15_000; // words from WhatsApp that wait so long are answered with the notice, also before its time
const TRIES = 3, REST = 60_000; // a notice WhatsApp did not take

/** What is said, in the two languages the owner may read it in. Which one is chosen where it is sent. */
const SAYS = {
  en: {
    does: { Bash: "run a command", Edit: "change a file", Write: "write a file", MultiEdit: "change a file", NotebookEdit: "change a file", Read: "read a file", WebFetch: "open a web page", WebSearch: "search the web" },
    kind: { question: "asks something only you can answer", auth: "needs somebody to sign in", other: "waits for somebody" },
    may: (does = "do something") => `asks whether it may ${does}`,
    begins: (name, at, by, asks) => `${name} has stood still since ${at}: ${{ helper: "one of its helpers", itself: "it" }[by] ?? "it, or one of its helpers,"} ${asks}.`,
    waits: "Your words are kept and reach it afterwards.", none: "No words of yours are waiting.",
    here: (link) => `You can answer in Void${link ? `: ${link}` : "."}`,
    there: (by) => `Void cannot answer this one. Only its terminal on the computer helps${by === "itself" ? "" : ", or stopping the helper that asks"}.`,
    kept: (name) => `${name} is waiting for an answer, your words are kept.`,
    over: (name) => `${name} goes on. Your words have reached it.`,
  },
  pt: {
    does: { Bash: "rodar um comando", Edit: "mudar um arquivo", Write: "escrever um arquivo", MultiEdit: "mudar um arquivo", NotebookEdit: "mudar um arquivo", Read: "ler um arquivo", WebFetch: "abrir uma página da web", WebSearch: "pesquisar na web" },
    kind: { question: "está perguntando algo que só você pode responder", auth: "precisa que alguém faça login", other: "está esperando alguém" },
    may: (does = "fazer uma coisa") => `está perguntando se pode ${does}`,
    begins: (name, at, by, asks) => `${name} parou ${at.startsWith("01") ? "à" : "às"} ${at}${{ helper: ". Um dos ajudantes", itself: " e" }[by] ?? `. ${name} ou um dos ajudantes`} ${asks}.`,
    waits: "O que você escreveu está guardado e chega lá depois.", none: "Nada que você escreveu está esperando.",
    here: (link) => `Dá para responder no Void${link ? `: ${link}` : "."}`,
    there: (by) => `O Void não consegue responder essa pergunta. Só dá para resolver no terminal, no computador${by === "itself" ? "" : ", ou parando o ajudante que perguntou"}.`,
    kept: (name) => `${name} está esperando uma resposta. O que você escreveu está guardado.`,
    over: (name) => `${name} voltou a trabalhar. O que você escreveu já chegou lá.`,
  },
};
const both = (say) => ({ en: say(SAYS.en), pt: say(SAYS.pt) });
const clock = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** What is asked is said as a kind of thing. `by`: "helper", "itself", or null when only its terminal knows. `here`: it can be answered in Void. */
export const noticeOf = ({ name, kind, tool, by, here, since, waits, link }) => both((s) => [
  s.begins(name, clock(since), by, kind === "permission" ? s.may(Object.hasOwn(s.does, tool) ? s.does[tool] : undefined) : s.kind[kind] ?? s.kind.other),
  waits ? s.waits : s.none,
  here ? s.here(link) : s.there(by),
].join("\n"));

export function createStandstill({
  file, // which question was told, so that a restart does not tell it again
  stands, // () => { since, kind, msg } while a question is open in the copilot's terminal, false when none is, null when nothing is known
  asked, // () => { tool, by, here } when Void itself shows that question, else null
  show, // (question | null) => Void shows one that it cannot answer, or no longer
  held, // () => the words that wait: [{ mine, keep }]
  name, // () => what the copilot is called
  link = () => "", // where the owner reaches Void
  minutes = () => 2,
  reaches, // () => whether the owner has a chat of their own now: not while Void is starting, and perhaps chosen later
  send, // async ({ en, pt }) => { ok, error } of that chat; error "no_chat" when there is none after all
  now = Date.now,
}) {
  // Of the question that stands there, or of the last one while words still wait. `notice`: null, "sent" or "off". The rest is what the
  // owner had since the copilot stands still: `told` a notice, `replied` that words of theirs are kept, `waited` that some did.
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
    const words = waits().length > 0, far = waits().some((h) => !h.keep);
    if (!s) {
      first = null;
      show(null);
      if (!is || words) return; // they are on their way in
      const say = is.told && is.waited;
      is = null;
      save(); // before it is said: rather not at all than twice
      if (say) await send(both((l) => l.over(name())));
      return;
    }
    if (is?.since !== s.since) is = { since: s.since, notice: null, tries: 0, at: 0, told: false, replied: false, waited: false, ...(words && is && { told: is.told, replied: is.replied, waited: is.waited }) };
    if (words) is.waited = true;
    if (far) first ??= now();
    const seen = asked(), due = isDue(s);
    show(due && !seen ? s : null);
    let text = null, notice = false;
    if (!reaches()) { /* nobody was told, so it is still to be said */ } else if (!is.notice && (due || (far && now() - first >= SOON)) && now() - is.at >= REST) {
      const tool = seen?.tool ?? /^approve ([\w-]{1,80}): /.exec(s.msg ?? "")?.[1];
      notice = true;
      text = noticeOf({ name: name(), kind: s.kind, tool, by: seen?.by ?? null, here: Boolean(seen?.here), since: s.since, waits: words, link: link() });
      Object.assign(is, { notice: "sent", tries: is.tries + 1, at: now(), told: true, replied: words });
    } else if (far && is.notice === "sent" && !is.replied) { // they wrote after it said that nothing waits
      text = both((l) => l.kept(name()));
      is.replied = true;
    }
    save();
    if (!text) return;
    const out = await send(text);
    // Whether it arrived is not known: never again.
    if (notice && !out.ok && out.error !== "not_sure") { Object.assign(is, { told: false, replied: false, ...(out.error === "no_chat" ? { notice: null, tries: is.tries - 1 } : { notice: is.tries >= TRIES ? "off" : null }) }); save(); }
  }
  return {
    look: () => (busy = busy.then(look).catch((e) => console.error(`[standstill] ${e.message}`))),
    /** For the owner's page: since when, and whether words of theirs wait. Null before its time. */
    stood() { const s = stands(); return s && isDue(s) ? { since: s.since, words: waits().length > 0 } : null; },
  };
}
