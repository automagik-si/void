/** `page/<address>`, and after it `has "words"` and `lacks "words"`, in which %7B and %7D are braces and %25 a % before those (web/app/src/fact.ts). Only the open internet is read, and nothing of the owner's goes along (bridge/page.mjs). */
import { createPages, says } from "../bridge/page.mjs";

const EVERY = 3 * 60_000;
const read = createPages(), got = new Map(); // address -> what it answered, for all who ask for it now
const look = (url) => {
  const was = got.get(url);
  if (was && Date.now() - was.at < EVERY / 2) return was.page;
  const page = read(url);
  got.set(url, { at: Date.now(), page });
  return page;
};

export function told(page, { has, lacks }) {
  const { status } = page;
  if ([401, 403, 429].includes(status)) throw "The page does not let Void read it";
  if (status === 404 || status === 410) return { state: "down", words: "There is no such page", tone: "bad" };
  if (!status) return { state: "down", words: "It does not answer", tone: "bad" };
  if (status >= 300) return { state: "down", words: "It answers with an error", tone: "bad" };
  const there = has === undefined ? true : says(page, has), gone = lacks === undefined ? false : says(page, lacks);
  if (gone === true) return { state: "wrong", words: `It still says “${lacks}”`, tone: "wait" };
  if (there === false) return { state: "wrong", words: `It does not say “${has}”`, tone: "wait" };
  if (there === null || gone === null) throw "The page answers, but Void cannot read its words";
  return { state: "answers", words: has === undefined && lacks === undefined ? "It answers" : "As it should be", tone: "good" };
}

/** What a name asks for: { url, want: { has, lacks } }. */
export const asksFor = (ask) => ({ url: ask.split(" ")[0], want: Object.fromEntries([...ask.matchAll(/ (has|lacks) "([^"]*)"/g)].map(([, how, words]) => [how, words.replace(/%(7B|7D|25)/g, (all) => decodeURIComponent(all))])) });

export default function ({ ask, tell, every }) {
  const { url, want } = asksFor(ask);
  return every(EVERY, async () => {
    let page;
    try { page = await look(url); } catch (err) { got.delete(url); throw err.constructor.name === "Unknown" ? err.message.replace(/^./, (c) => c.toUpperCase()) : err; }
    tell(told(page, want));
  });
}
