/**
 * Reads a public web page for a card. An agent writes the address, so it must never be a way into the owner's own networks: only
 * http and https, without a name and password in it, and only where every address of that name is a public one. The connection goes
 * to the very address that was looked at, so a name that changes its mind in between leads nowhere, and each redirect is looked at
 * like the first address. Nothing of the owner's goes along: no cookie, no sign-in, no referrer.
 */
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const WAIT = 8000, MOST = 1024 * 1024, HOPS = 5;
const closed = new net.BlockList(), open6 = new net.BlockList();
for (const [address, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) closed.addSubnet(address, bits, "ipv4");
open6.addSubnet("2000::", 3, "ipv6"); // all others are private, or carry an address of the older kind inside
for (const [address, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) closed.addSubnet(address, bits, "ipv6");
/** Whether an address belongs to the open internet, and to nobody's own network. */
export function isPublic(address) {
  const kind = net.isIP(address);
  return kind === 4 ? !closed.check(address, "ipv4") : kind === 6 && open6.check(address, "ipv6") && !closed.check(address, "ipv6");
}

/** It cannot be known now, and why, as a person would say it. */
export class Unknown extends Error {}
const PRIVATE = "Void reads only pages of the open internet";
/** Our own line, and not that page: then nothing is known of the page. */
const OURS = new Set(["EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH", "EADDRNOTAVAIL"]);

/** One request to exactly this address. { status, location, type, body, whole }; status 0: nobody answered. */
export function ask(url, at, left) {
  return new Promise((done, failed) => {
    const lookup = (_, options, give) => (options?.all ? give(null, [at]) : give(null, at.address, at.family));
    const req = (url.protocol === "https:" ? https : http).request(url, { lookup, agent: false, headers: { "User-Agent": "Void", Accept: "text/html, text/*;q=0.9, */*;q=0.1", "Accept-Encoding": "identity" } });
    let over = false;
    const end = (out, err) => { if (over) return; over = true; clearTimeout(timer); req.destroy(); if (err) failed(err); else done(out); };
    const timer = setTimeout(() => end({ status: 0 }), left);
    req.on("error", (err) => (OURS.has(err.code) ? end(null, new Unknown("this Void has no way to the internet now")) : end({ status: 0 })));
    req.on("response", (res) => {
      const { statusCode: status, headers } = res, parts = [];
      const body = (whole) => end({ status, location: headers.location, type: headers["content-type"] ?? "", coded: Boolean(headers["content-encoding"] && headers["content-encoding"] !== "identity"), body: Buffer.concat(parts), whole });
      let size = 0;
      res.on("data", (part) => {
        const room = MOST - size;
        parts.push(part.subarray(0, room));
        size += Math.min(room, part.length);
        if (part.length > room) body(false);
      });
      res.on("end", () => body(true));
      res.on("error", () => body(false));
      res.on("aborted", () => body(false));
    });
    req.end();
  });
}

/** `resolve(name)`: the addresses of a name, [{ address, family }]; `request` is `ask`. Both are for tests. */
export function createPages({ resolve = (name) => dns.lookup(name, { all: true }), request = ask, wait = WAIT, now = Date.now } = {}) {
  /** The one address it is asked at. All of a name's have to be public, or it is not asked at all. */
  async function addressOf(url, left) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Unknown("Void reads only a plain web address");
    const name = url.hostname.replace(/^\[|\]$/g, ""), kind = net.isIP(name);
    let all;
    try {
      const late = Promise.withResolvers(), timer = setTimeout(() => late.reject(Object.assign(new Error("late"), { code: "EAI_AGAIN" })), left);
      try { all = kind ? [{ address: name, family: kind }] : await Promise.race([resolve(name), late.promise]); } finally { clearTimeout(timer); }
    } catch (err) {
      if (err.code === "ENOTFOUND") return null; // nobody has this name
      throw new Unknown("this Void has no way to the internet now");
    }
    if (!all.length) return null;
    if (!all.every((a) => isPublic(a.address))) throw new Unknown(PRIVATE);
    return all.find((a) => a.family === 4) ?? all[0];
  }
  /** { status, text, whole }: how it answers, after all redirects. `text` is null when it is no text; status 0: it does not answer. */
  return async function read(address) {
    const until = now() + wait;
    let url = URL.parse(address);
    for (let hop = 0; hop <= HOPS; hop++) {
      if (!url) throw new Unknown("this is no web address");
      const left = () => Math.max(1, until - now()), at = await addressOf(url, left()), r = at ? await request(url, at, left()) : { status: 0 };
      if ([301, 302, 303, 307, 308].includes(r.status) && r.location) { url = URL.parse(r.location, url); continue; }
      if (!r.status) return { status: 0, text: null, whole: true };
      const isText = !r.coded && /^(text\/|application\/(json|xhtml|xml|[\w.-]+\+(json|xml)))/i.test(r.type);
      return { status: r.status, text: isText ? textOf(r) : null, whole: r.whole };
    }
    return { status: 0, text: null, whole: true }; // it leads round and round
  };
}
function textOf({ type, body }) {
  try { return new TextDecoder(/charset="?([\w-]+)/i.exec(type)?.[1] ?? "utf-8").decode(body); } catch { return new TextDecoder().decode(body); }
}

const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "em", "font", "i", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "u", "wbr"]);
const UNSEEN = new Set(["script", "style", "noscript", "template", "title"]);
const SIGNS = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const plain = (text) => text.replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (all, name, n, hex) => {
  const code = n ? Number(n) : hex ? parseInt(hex, 16) : 0;
  return name ? SIGNS[name.toLowerCase()] : code <= 0x10ffff ? String.fromCodePoint(code) : all;
}).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"").replace(/\s+/g, " ").toLowerCase();
/** What stands in a page: `seen`, the words a person reads there, `title`, and `all`, with its links and whatever else is written in it, but no
 * remarks. One pass from front to back, whatever somebody wrote there. */
export function wordsIn(html) {
  const low = html.replace(/[A-Z]+/g, (s) => s.toLowerCase()); // as long as it was: other letters may grow
  let seen = "", all = "", title = "", at = 0;
  const both = (text) => { seen += text; all += text; };
  while (at < html.length) {
    const from = html.indexOf("<", at);
    if (from < 0) { both(html.slice(at)); break; }
    both(html.slice(at, from));
    if (html.startsWith("<!--", from)) { const end = html.indexOf("-->", from + 4); if (end < 0) break; at = end + 3; continue; }
    const name = /^<\/?([a-z][a-z0-9-]*)/.exec(low.slice(from, from + 24))?.[1];
    if (!name && html[from + 1] !== "!") { both("<"); at = from + 1; continue; }
    const end = html.indexOf(">", from);
    if (end < 0) break;
    all += html.slice(from, end + 1);
    if (!INLINE.has(name)) seen += " ";
    at = end + 1;
    if (!UNSEEN.has(name) || html[from + 1] === "/") continue;
    const close = low.indexOf(`</${name}`, at);
    if (close < 0) { all += html.slice(at); break; }
    all += html.slice(at, close);
    if (name === "title") title += ` ${html.slice(at, close)}`;
    at = close;
  }
  return { seen: plain(seen).trim(), title: plain(title), all: plain(all) };
}
/** Whether these words stand there: true, false, or null when nobody can say. An address counts wherever it is written, also in a link. */
export function says({ text, whole }, words) {
  if (text === null) return null;
  const { seen, title, all } = wordsIn(text), want = plain(words).trim();
  if ((/^\S+$/.test(want) && /[./]/.test(want) ? all : `${title} ${seen}`).includes(want)) return true;
  return whole && seen ? false : null; // it was cut off, or a program writes the page only in the browser
}
