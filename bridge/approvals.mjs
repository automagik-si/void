/**
 * What waits for the owner's yes in Arca, shown and answered inside Void.
 *
 * Void is a second approval page for the person's own Arca. It lists the waiting cards, words the statement each one
 * needs, and carries the answer back. The yes itself is a passkey's signature over that statement, made by the person in
 * their browser and checked by Arca's own verifier, so neither Void nor an agent in it can approve anything.
 *
 * `scripts/arca-approvals.sh` sets it up and writes approvals.json in the state folder:
 *   { "origin": "https://void.localhost:7743",           this window's address, which Arca lists in `approval.pages`
 *     "page": "https://…",                               Arca's own approval page: the owner's passkeys belong to its host
 *     "passkeys": "/…/owner-passkeys",                   Arca's list of them; only the ids are read
 *     "nodes": [{ "name", "socket", "tokenFile" }] }     the token may list, relay and decline, and nothing else
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isOwner } from "./roles.mjs";
import { callArcaSocket } from "../plugins/arca-fleet/plugin.mjs";

const EVERY_MS = 3000, STATEMENT_MS = 15 * 60_000, FRESH_MS = 10 * 60_000, RUN_MS = 310_000;
const PROOF = ["alg", "authenticatorData", "clientDataJSON", "credentialId", "kind", "signature", "v"];
const B64URL = /^[A-Za-z0-9_-]+$/, HEX64 = /^[0-9a-f]{64}$/;
const b64 = (text) => Buffer.from(text).toString("base64");
/** What Arca takes on its own page alone (`approved_from_pages` in Arca): Void shows it and links there. */
const ARCA_ONLY = new Set(["github_link", "os_update_apply"]);
const words = (v) => (typeof v === "string" ? v : JSON.stringify(v));

/** The exact bytes Arca's verifier expects: these keys, in this order. */
export function statementOf({ host, action, target, digest }, now = Date.now(), nonce = crypto.randomBytes(16).toString("hex")) {
  const iso = (ms) => new Date(ms).toISOString();
  return JSON.stringify({ action, expiresAt: iso(now + STATEMENT_MS), host, issuedAt: iso(now), nonce, paramsDigest: digest, target });
}

const say = (text) => String(text || "").replace(/^\[?-?\d+\]?:?\s*/, "").slice(0, 300);

/** One waiting row of Arca, in the words of the page. Null for what this page cannot answer. */
export function cardOf(node, row) {
  if (row.kind === "action" && row.id && row.action && HEX64.test(row.argsDigest || "") && row.host) {
    return {
      id: row.id, node, kind: "action", host: row.host, action: row.action, summary: String(row.summary || row.action),
      details: (row.details || []).map((d) => ({ label: words(d.label), value: words(d.value) })),
      uses: row.uses || "", undo: row.undo || "", expires: row.expiresAt, onArca: ARCA_ONLY.has(row.action) ? `/ap/${row.id}?createdAt=${row.createdAt}` : "", bind: { host: row.host, action: row.action, target: row.id, digest: row.argsDigest },
    };
  }
  if (HEX64.test(row.plan || "") && row.statement) {
    let s; try { s = JSON.parse(row.statement); } catch { return null; }
    return {
      id: row.plan, node, kind: "delete", host: s.host, action: "delete", summary: `Delete ${row.entry}`,
      details: (row.objects || []).map((o) => ({ label: words(o.kind), value: [o.project, o.name].filter(Boolean).join(" / ") })),
      uses: "", undo: "This cannot be undone.", expires: row.expiresAt, onArca: "", bind: { host: s.host, action: "delete", target: `plan-${row.plan}`, digest: row.paramsDigest },
    };
  }
  return null;
}

export function createApprovals({ stateDir, call = callArcaSocket, onEvent = () => {}, now = Date.now, auto = true, secret = (f) => fs.readFileSync(f, "utf8").trim() } = {}) {
  const file = path.join(stateDir, "approvals.json");
  const readConfig = () => {
    try {
      const c = JSON.parse(fs.readFileSync(file, "utf8"));
      return new URL(c.origin).protocol === "https:" && new URL(c.page).protocol === "https:" && path.isAbsolute(c.passkeys) && Array.isArray(c.nodes) ? c : null;
    } catch { return null; }
  };
  let cards = [], reach = [], seen = "", readAt = 0, reading = null;
  const minted = new Map(); // card id -> { statement, at }
  const running = new Map(); // card id -> what is happening to it

  const ask = (config, name, tool, args, ms) => {
    const node = config.nodes.find((n) => n.name === name);
    if (!node) throw new Error("That machine is not set up for approvals here.");
    return call(node.socket, secret(node.tokenFile), tool, args, ms).then((r) => r.structuredContent || {});
  };

  async function read() {
    const config = readConfig();
    readAt = now();
    if (!config) { cards = []; reach = []; return; }
    const lists = await Promise.all(config.nodes.map((n) => ask(config, n.name, "plan_list", {}, 6000).then((r) => r.plans || [], () => null)));
    reach = config.nodes.map((n, i) => ({ name: n.name, ok: lists[i] !== null }));
    // A machine that did not answer keeps what it said last, until that runs out.
    cards = config.nodes.flatMap((n, i) => (lists[i] ? lists[i].map((row) => cardOf(n.name, row)).filter(Boolean) : cards.filter((c) => c.node === n.name)))
      .filter((c) => !c.expires || c.expires > now());
    for (const id of minted.keys()) if (!cards.some((c) => c.id === id)) minted.delete(id);
    const state = JSON.stringify([cards.map((c) => c.id), reach]);
    if (state !== seen) { seen = state; onEvent({ type: "approvals", waiting: cards.length }); }
  }
  const refresh = () => (reading ||= read().catch((e) => console.error(`[approvals] ${e.message}`)).finally(() => { reading = null; }));

  /** The passkeys the owner already has in Arca. Only their ids leave the server. */
  const passkeys = (config) => {
    try {
      const rp = new URL(config.page).hostname;
      return fs.readFileSync(config.passkeys, "utf8").split("\n").filter((l) => l.includes(` rp="${rp}" origin="${new URL(config.page).origin}" `)).map((l) => / cred="([^"]+)"/.exec(l)?.[1]).filter(Boolean);
    } catch { return []; }
  };
  const statementFor = (card) => {
    const had = minted.get(card.id);
    if (had && now() - had.at < FRESH_MS) return had.statement;
    const statement = statementOf(card.bind, now());
    minted.set(card.id, { statement, at: now() });
    return statement;
  };

  async function list() {
    const config = readConfig();
    if (!config) return { ok: true, ready: false, cards: [] };
    if (now() - readAt > EVERY_MS * 2) await refresh();
    return {
      ok: true, ready: true, origin: config.origin, rp: new URL(config.page).hostname, page: config.page, passkeys: passkeys(config), machines: reach,
      cards: cards.map(({ bind, ...c }) => ({ ...c, onArca: c.onArca && config.page + c.onArca, statement: statementFor({ ...c, bind }), running: running.has(c.id) })),
    };
  }

  async function answer(kind, { id, proof } = {}) {
    const config = readConfig();
    const card = cards.find((c) => c.id === id);
    if (!config || !card) return fail(404, "gone", "This is no longer waiting.");
    if (running.has(id)) return fail(409, "running", "This was answered already.");
    let args = { plan: id };
    if (kind === "approve") {
      const statement = minted.get(id)?.statement;
      if (!statement || !proof || proof.kind !== "webauthn" || proof.v !== 1 || PROOF.some((k) => k !== "v" && typeof proof[k] !== "string")) return fail(400, "bad_proof", "The passkey's answer did not arrive whole. Try again.");
      args = { plan: id, approval: `${b64(statement)}.${b64(JSON.stringify(Object.fromEntries(PROOF.map((k) => [k, proof[k]]))))}` };
    }
    running.set(id, kind);
    try {
      const tool = kind === "decline" ? "plan_decline" : card.kind === "delete" ? "approval_submit" : "action_approve";
      const result = await ask(config, card.node, tool, args, kind === "approve" ? RUN_MS : 10_000);
      onEvent({ type: "approval", id, summary: card.summary, outcome: kind === "approve" ? "approved" : "declined" });
      return { ok: true, outcome: kind === "approve" ? "approved" : "declined", result };
    } catch (e) {
      return fail(502, "refused", say(e.message) || "Arca did not accept it.");
    } finally {
      running.delete(id);
      minted.delete(id); // a statement counts once
      await refresh();
    }
  }

  let timer = null;
  if (auto && process.env.ARCA_VOID_DISABLE_WATCH !== "1") { timer = setInterval(() => void refresh(), EVERY_MS); timer.unref?.(); }
  return {
    list, answer, refresh, close: () => clearInterval(timer),
    origin: () => readConfig()?.origin || null,
    /** /api/approvals. Only the owner of this Void, only from its own window. */
    async handleHttp(req, url, { human = null, corsHeaders = {} } = {}) {
      const action = /^\/api\/approvals(?:\/(approve|decline))?$/.exec(url.pathname);
      if (!action) return null;
      const reply = (out) => Response.json(out, { status: out.status || 200, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      if (!isOwner(human)) return reply(fail(403, "owner_only", "Only the owner of this Void sees its approvals."));
      if (!action[1]) return req.method === "GET" ? reply(await list()) : reply(fail(405, "method", "GET only."));
      if (req.method !== "POST" || !req.headers.get("content-type")?.startsWith("application/json")) return reply(fail(405, "method", "POST JSON only."));
      if (req.headers.get("origin") !== readConfig()?.origin) return reply(fail(403, "other_window", "Open Void at its own address to approve."));
      const body = await req.json().catch(() => ({}));
      return reply(await answer(action[1], body));
    },
  };
}
const fail = (status, error, message) => ({ ok: false, status, error, message });
