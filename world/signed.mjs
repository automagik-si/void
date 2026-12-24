/**
 * What a space signs, and how it is checked. A space has one key for good: the world knows it by that key, and nobody can
 * share a space without it. The secret half stays in the space's own state folder.
 */
import crypto from "node:crypto";

export function newKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { key: publicKey.export({ type: "spki", format: "der" }).toString("base64url"), secret: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") };
}
const sign = (secret, words) => crypto.sign(null, Buffer.from(JSON.stringify(words)), crypto.createPrivateKey({ key: Buffer.from(secret, "base64url"), format: "der", type: "pkcs8" })).toString("base64url");
function holds(key, words, sig) {
  try { return crypto.verify(null, Buffer.from(JSON.stringify(words)), crypto.createPublicKey({ key: Buffer.from(String(key), "base64url"), format: "der", type: "spki" }), Buffer.from(String(sig), "base64url")); } catch { return false; }
}

/**
 * What a space and the world say to each other, as one number: the requests, the answers and the pass. Spaces and their world
 * become new at different hours, and that is no harm while this is the same on both sides. So raise it by hand when something
 * one side says would be misunderstood by the other as it was before, and never for a release. A share is not in it: it is
 * signed once and holds for years, so its form has a number of its own, below.
 * 1: the first. 2: a pass says whose sign-in it is for and where the visit started.
 */
export const CONTRACT = 2;
/** What that number is in an answer or a request; the first did not say it yet. */
export const contractOf = (headers) => Number(headers.get("void-contract") ?? 1);
/** Which side has to become new, in the words of who reads it. */
export const BEHIND = {
  world: "The world has to become new first: it is older than this space. Whoever keeps the world does that. Then this works again by itself.",
  own: "Your own space has to become new first: it is older than the world. Then this works again by itself.",
  here: "This space has to become new first: it is older than the world. Its owner does that. Then the door opens again.",
};

/** A share: this person may do this much with this. Only the space it is of can sign one. */
export const WHATS = ["space"], MAYS = ["see", "comment", "edit"];
const shareWords = ({ id, space, person, what, may, at }) => ["void-share-1", id, space, person, what, may, at];
export const signShare = (secret, share) => ({ ...share, sig: sign(secret, shareWords(share)) });
export const isShare = (key, s) => /^[a-z0-9]{16,40}$/.test(s?.id) && WHATS.includes(s.what) && MAYS.includes(s.may) && typeof s.person === "string" && Number.isSafeInteger(s.at) && holds(key, shareWords(s), s.sig);

/** One request of a space to one world: nobody can send it again, change it, or carry it to another world. */
export const FRESH_MS = 60_000;
const requestWords = (world, method, path, at, nonce, body) => ["void-request-1", world, method, path, at, nonce, crypto.createHash("sha256").update(body ?? "").digest("base64url")];
export function signRequest({ secret, space, world, method, path, body }) {
  const at = Date.now(), nonce = crypto.randomBytes(12).toString("base64url");
  return { "Void-Contract": String(CONTRACT), "Void-Signed": [space, at, nonce, sign(secret, requestWords(world, method, path, at, nonce, body))].join(" ") };
}
export function readSigned(header) {
  const [space, at, nonce, sig, more] = String(header ?? "").split(" ");
  return sig && more === undefined && /^[\w-]{8,40}$/.test(nonce) ? { space, at: Number(at), nonce, sig } : null;
}
export const isRequest = (key, { at, nonce, sig }, { world, method, path, body }) => Math.abs(Date.now() - at) <= FRESH_MS && holds(key, requestWords(world, method, path, at, nonce, body), sig);

/** The page of a space on its owner's own computer. Nobody else can be there. */
export const isLoopback = (text) => /^https?:\/\/(([a-z0-9-]+\.)?localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(String(text));

/**
 * A pass: the world says that this person, who signs in as `login`, stands at the door of this space now, by this share. It counts once, in one space.
 * `from`: the page they opened it on, when that is the one on their own computer, which no world knows as an address of theirs.
 */
const passWords = ({ space, share, person, login, name, at, nonce, from }) => [`void-pass-${CONTRACT}`, space, share, person, login, name, at, nonce, from];
export const signPass = (secret, pass) => Buffer.from(JSON.stringify({ ...pass, v: CONTRACT, sig: sign(secret, passWords(pass)) })).toString("base64url");
export function readPass(key, text) {
  try {
    const p = JSON.parse(Buffer.from(String(text), "base64url").toString());
    return p.v === CONTRACT && ["space", "share", "person", "login", "name", "nonce", "from"].every((k) => typeof p[k] === "string") && (!p.from || isLoopback(p.from)) && Number.isSafeInteger(p.at) && holds(key, passWords(p), p.sig) ? p : null;
  } catch { return null; }
}

/** The contract this pass was made under, or null when it is no pass at all. It is only for the words of a refusal. */
export function passContract(text) {
  try { const p = JSON.parse(Buffer.from(String(text), "base64url").toString()); return typeof p.sig === "string" && typeof p.nonce === "string" ? Number(p.v ?? 1) : null; } catch { return null; }
}

/**
 * Where a space is: https and a name of its own. Two spaces under one name would get each other's sign-ins from the
 * browser. On one computer, to try it, names under .localhost do: `local` says that this world is such a one.
 */
export function addressOf(text, local = false) {
  try {
    const u = new URL(text);
    const fine = u.protocol === "https:" ? !/^[\d.]+$|^\[/.test(u.hostname) && u.hostname.includes(".") : local && u.protocol === "http:" && /^[a-z0-9-]+\.localhost$/.test(u.hostname);
    return fine && u.origin === String(text).replace(/\/$/, "") ? u.origin : null;
  } catch { return null; }
}
export const colorOf = (text) => (/^#[0-9a-f]{6}$/i.test(String(text)) ? text : null);
export const nameOf = (text) => String(text ?? "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 80);
