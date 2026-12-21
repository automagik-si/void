// Private, explicit HC seat → Codex root binding. Never infer a root from cwd or
// activity, and never let the browser supply a session ID or a rollout path.
// In the agent's terminal, with the same VOID_STATE_DIR as the bridge:
// bun bridge/work-feed.mjs bind --actor studio --room void --thread dm:owner:studio [--current]
// bun bridge/work-feed.mjs unbind --actor studio
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";

const run = promisify(execFile);
const home = process.env.HOME || "/tmp";
const state = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(home, ".local/state/void");
const directory = path.join(state, "work-feeds");
const validId = value => typeof value === "string" && /^[a-z0-9][a-z0-9_.-]{0,95}$/.test(value);
const validSeat = value => typeof value === "string" && /^t[a-z0-9]+$/.test(value);
const validSession = value => typeof value === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const file = actorId => path.join(directory, actorId + ".json");
const canonicalDM = (a,b) => "dm:" + [a,b].sort().join(":");

function validBinding(b) {
  const parties = b?.thread?.split(":").slice(1);
  return validId(b.actorId) && validId(b.room) && validSeat(b.hcId) && validSession(b.sessionId) &&
    parties?.length === 2 && parties.every(validId) && parties[0] !== parties[1] && parties.includes(b.actorId) &&
    canonicalDM(...parties) === b.thread && Number.isSafeInteger(b.since) && b.since > 0 &&
    (b.currentStartedAt === null || (Number.isSafeInteger(b.currentStartedAt) && b.currentStartedAt > 0));
}

function bindingFor(actorId, hcId, room, thread) {
  if (!validId(actorId) || !validSeat(hcId) || !validId(room)) return null;
  try {
    const target = file(actorId);
    const stats = fs.lstatSync(target);
    if (!stats.isFile() || stats.size > 2048 || (stats.mode & 0o077) || stats.uid !== process.getuid()) return null;
    const b = JSON.parse(fs.readFileSync(target, "utf8"));
    return validBinding(b) && b.actorId === actorId && b.hcId === hcId && b.room === room && b.thread === thread ? b : null;
  } catch { return null; }
}

export function workHint(actor, room, thread) {
  if (!bindingFor(actor?.id, actor?.hc_id, room, thread)) return "";
  return "Coordinate substantial work through subagents when useful. Give brief public progress updates at milestones and during long waits. Only the orchestrator posts the final reply. ";
}

// Single-flight for multiple tabs. Only metadata from hc ls is needed.
let seats, nextSample = 0;
function sampleSeats() {
  if (Date.now() >= nextSample) {
    nextSample = Date.now() + 2000;
    const env = {
      ...process.env,
      PATH: `${home}/.local/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
      HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET || `/run/user/${process.getuid()}/herdr-core/default.sock`,
    };
    seats = run("hc", ["ls", "--json"], {env, timeout:1700}).then(({stdout}) => {
      const data = JSON.parse(stdout);
      return (data.terminals ?? data).filter(row => row?.state === "live" && validSeat(row.address))
        .map(({address,parent,agent,status,state}) => ({address,parent,agent,status,state}));
    }).catch(() => []);
  }
  return seats;
}

const apps = new Map([["codex","Codex"],["claude-code","Claude Code"],["antigravity","Antigravity"],["alex","Alex"]]);
const statuses = new Set(["working","done","idle","blocked","error"]);
function hcChildren(rows, hcId) {
  const counts = new Map();
  return rows.filter(row => row.parent === hcId && row.address !== hcId && validSeat(row.address) &&
    row.state === "live" && apps.has(row.agent) && statuses.has(row.status)).slice(0,12).map(row => {
      const number = (counts.get(row.agent) || 0) + 1;
      counts.set(row.agent, number);
      const id = "hc-" + createHash("sha256").update(row.address).digest("hex").slice(0,12);
      return {id, source:"hc", label:apps.get(row.agent)+" · "+number, status:row.status,
        startedAt:null, updatedAt:null, events:[]};
    });
}

async function readCodex(options) {
  const {readCodexWork} = await import("./work-codex.mjs");
  return readCodexWork(options);
}

// The bridge passes actual actor/session objects and its own message ledger.
export async function readWorkFeed({actor, human, room, thread, messages}, {read = readCodex, sample = sampleSeats} = {}) {
  if (!validId(human?.id) || actor?.kind !== "agent" || actor.receipt === "closed" ||
      thread !== canonicalDM(actor.id, human.id)) return null;
  const b = bindingFor(actor.id, actor.hc_id, room, thread);
  if (!b) return null;
  const request = messages.findLast(m => m.room === room && m.thread === thread &&
    m.sender_id === human.id && m.sender_kind === "human" && m.target_agent === actor.id &&
    m.ts >= b.since && /^m_[a-z0-9_]+$/.test(m.id));
  if (!request && !b.currentStartedAt) return null;
  const rows = await sample();
  if (!rows.some(row => row.address === b.hcId && row.agent === "codex" && row.state === "live")) return null;
  const now = Date.now();
  const work = await read({sessionId:b.sessionId, since:request?.ts ?? 0, messageId:request?.id, now,
    includeCommentary:Boolean(request && human.auth === "automagik-id" && human.role === "owner")});
  // --current is consent for precisely one terminal turn, not future terminal work.
  if (!work || (!request && work.startedAt !== b.currentStartedAt)) return null;
  const {status,startedAt,updatedAt,events,children} = work;
  const extra = ["working","blocked"].includes(status) ? hcChildren(rows, b.hcId) : [];
  return {actorId:actor.id, room, thread, observedAt:now, status, startedAt, updatedAt, events,
    ...(request ? {messageId:request.id} : {}), children:[...children,...extra]};
}

async function main() {
  const {values,positionals:[op]} = parseArgs({allowPositionals:true,options:{
    actor:{type:"string"},room:{type:"string"},thread:{type:"string"},current:{type:"boolean"},
  }});
  const {actor:actorId,room,thread,current} = values;
  if (!validId(actorId)) throw new Error("Invalid --actor");
  if (op === "unbind") {
    fs.rmSync(file(actorId), {force:true});
    console.log("Work feed disconnected");
    return;
  }
  const b = {actorId, room, thread, hcId:process.env.HC_TERMINAL_ID, sessionId:process.env.CODEX_SESSION_ID,
    since:Date.now(), currentStartedAt:null};
  if (op !== "bind" || !validBinding(b)) throw new Error("Use bind --actor <id> --room <room> --thread <canonical DM> from a Codex HC terminal");
  if (!(await sampleSeats()).some(row => row.address === b.hcId && row.agent === "codex")) throw new Error("No matching live Codex seat");
  if (current) {
    const work = await readCodex({sessionId:b.sessionId, since:0});
    if (!work?.startedAt || !["working","blocked"].includes(work.status)) throw new Error("No active Codex turn to share");
    b.currentStartedAt = work.startedAt;
  }
  fs.mkdirSync(directory, {mode:0o700,recursive:true});
  const tmp = file(actorId)+"."+process.pid+".tmp";
  fs.writeFileSync(tmp, JSON.stringify(b), {mode:0o600,flag:"wx"});
  fs.renameSync(tmp, file(actorId));
  console.log("Work feed bound to one DM" + (current ? " including this turn" : ""));
}

if (import.meta.main) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
