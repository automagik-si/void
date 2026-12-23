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
  return { "Void-Signed": [space, at, nonce, sign(secret, requestWords(world, method, path, at, nonce, body))].join(" ") };
}
export function readSigned(header) {
  const [space, at, nonce, sig, more] = String(header ?? "").split(" ");
  return sig && more === undefined && /^[\w-]{8,40}$/.test(nonce) ? { space, at: Number(at), nonce, sig } : null;
}
export const isRequest = (key, { at, nonce, sig }, { world, method, path, body }) => Math.abs(Date.now() - at) <= FRESH_MS && holds(key, requestWords(world, method, path, at, nonce, body), sig);

/** A pass: the world says that this person stands at the door of this space now, by this share. It counts once, in one space. */
const passWords = ({ space, share, person, name, at, nonce }) => ["void-pass-1", space, share, person, name, at, nonce];
export const signPass = (secret, pass) => Buffer.from(JSON.stringify({ ...pass, sig: sign(secret, passWords(pass)) })).toString("base64url");
export function readPass(key, text) {
  try {
    const p = JSON.parse(Buffer.from(String(text), "base64url").toString());
    return ["space", "share", "person", "name", "nonce"].every((k) => typeof p[k] === "string") && Number.isSafeInteger(p.at) && holds(key, passWords(p), p.sig) ? p : null;
  } catch { return null; }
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
