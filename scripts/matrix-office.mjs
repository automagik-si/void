// Build a floor from existing local Squad terminals. No new identities or processes.
// bun scripts/matrix-office.mjs ux-dogfood "UX Dogfood" 0 455 t01 t02
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const [room, team, cx, cy, ...sessions] = process.argv.slice(2);
assert(/^[a-z][a-z0-9-]{1,39}$/.test(room || "") && team?.trim() && team.length <= 40);
assert(Number.isFinite(+cx) && Number.isFinite(+cy) && sessions.length && new Set(sessions).size === sessions.length);
const base = "http://127.0.0.1:" + (process.env.VOID_PORT || process.env.ARCA_VOID_MCP_PORT || 7777);
const root = process.env.VOID_BEINGS_DIR || process.env.ARCA_VOID_BEINGS_DIR || join(homedir(), ".agents/beings");
const world = await (await fetch(base + "/api/matrix/world")).json();
const live = world.hc_terminals.terminals || world.hc_terminals;
const desks = sessions.map((hc_id, i) => {
  assert(/^t[a-z0-9]+$/.test(hc_id) && live.some(t => (t.address || t.id) === hc_id && t.state === "live"), "Missing local terminal " + hc_id);
  const a = world.actors.find(a => a.hc_id === hc_id);
  assert(a && !a.paired && ["codex","claude","agy","antigravity"].some(k => a.id === k + "-" + hc_id), "Expected Squad actor " + hc_id);
  const home_pos = [+cx + 300 * (i - (sessions.length - 1) / 2), +cy];
  const role = a.pet === "codex" ? "Codex" : a.pet === "claude" ? "Claude Code" : "Antigravity";
  const harness = live.find(t => (t.address || t.id) === hc_id).agent;
  const card = {schema:"arca.being.card.v1", id:a.id, name:role, team, role, kind:"agent", pet:a.pet,
    ...(a.color !== undefined && {color:a.color}), ...(harness !== undefined && {harness}),
    office_zone:team, default_room:room, home_pos, matrix_office:true};
  const runtime = {hc_id, host:hostname() || "localhost", status:team, updated_at:new Date().toISOString()};
  return {dir:join(root,a.id), card, runtime};
});
// Check the complete roster before creating files. Never replace a card from another team.
const pending = [];
for (const {dir,card,runtime} of desks) {
  for (const [name, data] of Object.entries({card,runtime})) {
    const file = join(dir,name+".json");
    try {
      const prior = JSON.parse(await readFile(file,"utf8"));
      if (name === "card") assert.deepEqual(prior,card, "Existing card differs " + dir);
      else assert.equal(prior.hc_id,runtime.hc_id);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      pending.push({dir,file,data});
    }
  }
}
for (const {dir,file,data} of pending) {
  await mkdir(dir,{recursive:true});
  await writeFile(file,JSON.stringify(data,null,2)+"\n",{flag:"wx"});
}
for (const {card:{id,home_pos:[x,y]},runtime:{hc_id}} of desks) {
  const actorNow = world.actors.find(a => a.id === id);
  if (actorNow.target_x === x && actorNow.target_y === y) {
    console.log(id, "already seated", x, y);
    continue;
  }
  const r = await fetch(base+"/api/matrix/walk",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({id,x,y,status:team,teleport:true})});
  const {actor} = await r.json();
  assert(r.ok && actor?.hc_id === hc_id && actor.target_x === x && actor.target_y === y);
  console.log(id,x,y);
}
// A new visitor can open any requested office directly, including in a fresh tab.
console.log("Abrir no Matrix · /matrix/#" + encodeURIComponent(room));
