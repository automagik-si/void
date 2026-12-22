import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cardOf, createApprovals, statementOf } from "./approvals.mjs";

const HEX = "ab".repeat(32);
const row = { kind: "action", id: "act-0123456789ab", action: "service_create", summary: "Create web", details: [{ label: "Name", value: "web" }], args: { name: "web" }, argsDigest: HEX, host: "node-a", expiresAt: Date.now() + 600_000, undo: "Remove it" };
const at = Date.parse("2026-01-02T03:04:05.678Z");

// The statement is byte for byte what Arca's verifier reads.
assert.equal(statementOf({ host: "node-a", action: "service_create", target: row.id, digest: HEX }, at, "0".repeat(32)),
  `{"action":"service_create","expiresAt":"2026-01-02T03:19:05.678Z","host":"node-a","issuedAt":"2026-01-02T03:04:05.678Z","nonce":"${"0".repeat(32)}","paramsDigest":"${HEX}","target":"${row.id}"}`);
const del = cardOf("local", { plan: HEX, entry: "web", expiresAt: 1, objects: [{ kind: "instance", project: "p", name: "web" }], paramsDigest: HEX, statement: JSON.stringify({ host: "node-a" }) });
assert.deepEqual([del.kind, del.bind.target, del.details[0].value], ["delete", `plan-${HEX}`, "p / web"]);
assert.equal(cardOf("local", { kind: "action", id: "x" }), null, "a row that cannot be bound is not shown as answerable");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-approvals-"));
const origin = "https://void.localhost:7743", keys = path.join(dir, "keys");
const calls = [], events = [];
let waiting = [row], answer = async () => ({ structuredContent: { status: "done" } }), down = false;
const call = async (socket, token, tool, args) => {
  if (tool === "plan_list") { if (down) throw new Error("no"); return { structuredContent: { plans: waiting } }; }
  calls.push({ socket, token, tool, args });
  return answer();
};
const make = () => createApprovals({ stateDir: dir, call, auto: false, onEvent: (e) => events.push(e), secret: () => "t" });
const owner = { role: "owner" };
const ask = (a, action = "", body, { human = owner, from = origin } = {}) => {
  const url = new URL(`${origin}/api/approvals${action && `/${action}`}`);
  return a.handleHttp(new Request(url, body ? { method: "POST", headers: { "Content-Type": "application/json", ...(from ? { Origin: from } : {}) }, body: JSON.stringify(body) } : {}), url, { human }).then((r) => r.json());
};

try {
  const bare = make();
  assert.deepEqual(await ask(bare), { ok: true, ready: false, cards: [] }, "not set up: nothing is shown");
  assert.equal(bare.origin(), null);

  fs.writeFileSync(path.join(dir, "approvals.json"), JSON.stringify({ origin, passkeys: keys, nodes: [{ name: "local", socket: "/s", tokenFile: "/t" }] }));
  const a = make();
  for (const human of [null, { role: "collaborator" }]) assert.equal((await ask(a, "", null, { human })).error, "owner_only");
  for (const from of [null, "http://127.0.0.1:7777"]) assert.equal((await ask(a, "decline", { id: row.id }, { from })).error, "other_window");

  let l = await ask(a);
  assert.equal(l.cards.length, 1);
  assert.equal(l.cards[0].bind, undefined);
  assert.deepEqual(l.passkeys, []);
  assert.equal((await ask(a)).cards[0].statement, l.cards[0].statement, "what is being signed does not change under the person");

  // The first passkey is added; a second one, or a key Arca cannot use, is not.
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = (k) => k.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const id = crypto.randomBytes(16).toString("base64url");
  assert.equal((await ask(a, "passkey", { id, key: spki(crypto.generateKeyPairSync("ec", { namedCurve: "P-384" })) })).error, "bad_passkey");
  assert.equal((await ask(a, "passkey", { id: 'x" y="', key: spki(pair) })).error, "bad_passkey");
  assert.equal((await ask(a, "passkey", { id, key: spki(pair) })).ok, true);
  assert.equal(fs.readFileSync(keys, "utf8"), `owner namespaces="arca-kernel-approve" rp="void.localhost" origin="${origin}" alg="ES256" cred="${id}" key="${spki(pair)}" void\n`);
  assert.equal(fs.statSync(keys).mode & 0o777, 0o600);
  assert.equal((await ask(a, "passkey", { id, key: spki(pair) })).error, "has_passkey");
  l = await ask(a);
  assert.deepEqual(l.passkeys, [id]);

  // An approval carries the statement that was shown and the passkey's answer, in the order Arca wants, and nothing else.
  assert.equal((await ask(a, "approve", { id: row.id })).error, "bad_proof");
  const proof = { v: 1, kind: "webauthn", alg: "ES256", credentialId: id, authenticatorData: "a", clientDataJSON: "b", signature: "c", extra: "no" };
  const news = events.length;
  waiting = [];
  assert.equal((await ask(a, "approve", { id: row.id, proof })).outcome, "approved");
  const sent = calls.at(-1);
  assert.deepEqual([sent.tool, sent.args.plan], ["action_approve", row.id]);
  const [text, answerText] = sent.args.approval.split(".").map((p) => Buffer.from(p, "base64").toString());
  assert.equal(text, l.cards[0].statement);
  assert.equal(answerText, '{"alg":"ES256","authenticatorData":"a","clientDataJSON":"b","credentialId":"' + id + '","kind":"webauthn","signature":"c","v":1}');
  assert.equal(events.slice(news).find((e) => e.type === "approval").outcome, "approved");
  assert.equal((await ask(a, "approve", { id: row.id, proof })).error, "gone");

  // Arca says no: the person reads why, and the copilot is not told it went through.
  waiting = [row]; await a.refresh(); await ask(a);
  answer = async () => { throw new Error("[-32000]: The approval has expired"); };
  const before = events.length;
  const refused = await ask(a, "approve", { id: row.id, proof });
  assert.deepEqual([refused.ok, refused.message], [false, "The approval has expired"]);
  assert.ok(!events.slice(before).some((e) => e.type === "approval"));

  // Two presses are one approval.
  let done; answer = () => new Promise((r) => { done = () => r({ structuredContent: {} }); });
  await ask(a);
  const first = ask(a, "approve", { id: row.id, proof });
  while (!done) await new Promise((r) => setImmediate(r));
  assert.equal((await ask(a, "approve", { id: row.id, proof })).error, "running");
  assert.equal((await ask(a, "decline", { id: row.id })).error, "running");
  done(); assert.equal((await first).ok, true);

  answer = async () => ({ structuredContent: {} });
  assert.equal((await ask(a, "decline", { id: row.id })).outcome, "declined");
  assert.deepEqual([calls.at(-1).tool, calls.at(-1).args], ["plan_decline", { plan: row.id }]);

  // A machine that does not answer keeps what it said, and says so.
  down = true; await a.refresh(); l = await ask(a);
  assert.deepEqual([l.cards.length, l.machines], [1, [{ name: "local", ok: false }]]);
  console.log("approvals ok");
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
