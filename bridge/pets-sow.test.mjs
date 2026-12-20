import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "void-pets-sow-"));
const stateDir = path.join(tmpRoot, "state");
const beingsDir = path.join(tmpRoot, "beings");
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(path.join(beingsDir, "mentor-owl"), { recursive: true });
fs.mkdirSync(path.join(beingsDir, "alex"), { recursive: true });

const nowIso = new Date(Date.now() - 4 * 3600 * 1000).toISOString(); // 4h elapsed => 20h left
fs.writeFileSync(
  path.join(beingsDir, "mentor-owl/card.json"),
  JSON.stringify({
    id: "mentor-owl",
    name: "Old Owl · Mentor",
    role: "Teacher & Architect",
    purpose: "Fostering Alex's Escape Velocity",
    kind: "agent",
    pet: "owl-mentor",
    color: "#D9B45A",
  }),
);
fs.writeFileSync(
  path.join(beingsDir, "mentor-owl/runtime.json"),
  JSON.stringify({
    hc_id: "t01",
    host: "local-host",
    task_id: "task-foster-alex",
    generation: 1,
    started_at: nowIso,
    task_deadline_at: new Date(Date.now()+3600000).toISOString(),
    ttl_hours: 24,
    phase: "executar/observar",
    receipt: "ready",
  }),
);
fs.writeFileSync(
  path.join(beingsDir, "alex/card.json"),
  JSON.stringify({
    id: "alex",
    name: "Alex",
    kind: "agent",
    pet: "alex",
    color: "#33D6A8",
  }),
);
fs.writeFileSync(
  path.join(beingsDir, "alex/runtime.json"),
  JSON.stringify({ hc_id: null, host: "arca-firecracker", status: "ready" }),
);

process.env.VOID_STATE_DIR = stateDir;
process.env.VOID_BEINGS_DIR = beingsDir;
process.env.ARCA_VOID_DISABLE_WATCH = "1";

const sow = await import("./pets-sow.mjs");
const backend = await import("./matrix-backend.mjs");

try {
  // 1. Unified pet catalog always exposes built-in specials (and external 33/19 pack if installed)
  const cat = await sow.getUnifiedPetCatalog();
  assert.ok(cat.specials.some((s) => s.id === "owl-mentor"), "owl-mentor special must exist");
  if (fs.existsSync(sow.PET_ENGINE_DIR)) {
    assert.ok(cat.characters.length >= 1, "external pet engine characters loaded");
  }

  // 2. Canonical mentor-owl & honest TTL ring calculation
  assert.equal(backend.canonicalActorId("old-owl"), "mentor-owl");
  assert.equal(backend.canonicalActorId("mentor"), "mentor-owl");
  const actors = backend.listActors();
  const mentor = actors.find((a) => a.id === "mentor-owl");
  const alex = actors.find((a) => a.id === "alex");
  assert.ok(mentor && mentor.ttl.known === true);
  assert.equal(mentor.ttl.state, "healthy");
  assert.ok(mentor.ttl.fraction > 0.7 && mentor.ttl.fraction < 0.9, "20h/24h remaining");
  assert.ok(alex && alex.ttl.known === false && alex.ttl.state === "unknown", "missing started_at must be unknown");

  // 3. Customize pet + purpose persists cleanly to card.json
  const cust = backend.customizeActor({
    id: "mentor-owl",
    pet: "kitty-aurora",
    purpose: "Mentoring Alex inside the Void",
  });
  assert.equal(cust.ok, true);
  assert.equal(cust.actor.pet, "kitty-aurora");
  assert.equal(cust.actor.purpose, "Mentoring Alex inside the Void");
  const savedCard = JSON.parse(fs.readFileSync(path.join(beingsDir, "mentor-owl/card.json"), "utf8"));
  assert.equal(savedCard.pet, "kitty-aurora");
  assert.equal(savedCard.purpose, "Mentoring Alex inside the Void");

  // 4. Receipt-gated closure refuses missing evidence (marks blocked, never kills blindly!)
  const blocked = backend.closeActorRuntime("mentor-owl", {
    decision: "aceite",
    evidence: "",
    confirmed_closed: true,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.actor.receipt, "blocked");
  assert.equal(blocked.actor.hc_id, "t01", "blocked must NOT drop runtime");

  // 5. Valid closure persists BRT daily report, deduplicates, preserves Being/pet, emits poof!
  const poofEvents = [];
  const unsub = backend.subscribeMatrixEventsForTests((e) => {
    if (e.type === "poof") poofEvents.push(e);
  });
  const terminal = {address:"t01", state:"finished", finished_ms:Date.now()-1000};
  const closed1 = backend.closeActorRuntime("mentor-owl", {
    decision: "aceite",
    evidence: "Escape Velocity live verified on alex-hands and alex",
    coverage: "100% live endpoints",
    next_action: "hand off to Alex learner",
    confirmed_closed: true,
  }, () => terminal);
  assert.equal(closed1.ok, true);
  assert.equal(closed1.deduplicated, false);
  assert.equal(closed1.poof, true);
  assert.equal(closed1.actor.hc_id, null, "closed runtime retired");
  assert.equal(closed1.actor.pet, "kitty-aurora", "Being & pet preserved after poof");
  assert.equal(poofEvents.length, 1);

  // Deduplication by (task_id, generation, outcome_id)
  const closed2 = backend.closeActorRuntime("mentor-owl", {
    decision: "aceite",
    evidence: "Escape Velocity live verified on alex-hands and alex",
    outcome_id: closed1.report.outcome_id,
    confirmed_closed: true,
  });
  assert.equal(closed2.ok, true);
  assert.equal(closed2.deduplicated, true);
  assert.equal(poofEvents.length, 1);
  assert.equal(closed2.poof, false);
  assert.equal("report" in poofEvents[0],false);
  for (const decision of ["cancelamento","abandono"]) {
    assert.equal(sow.onTimeReceipt(mentor,{...closed1.report,decision},terminal),null);
  }
  for (const task_deadline_at of [null,"invalid",nowIso]) {
    assert.equal(sow.onTimeReceipt({...mentor,task_deadline_at},closed1.report,terminal),null);
  }
  assert.equal(sow.onTimeReceipt(mentor,closed1.report,{...terminal,state:"live"}),null);
  const scope = [{id:mentor.task_id,subtask_ids:["a","b"]},{id:"a",done:true},{id:"b",done:false}];
  assert.deepEqual(sow.taskProgress(mentor,scope),{done:1,total:2,percent:50});
  assert.equal(sow.taskProgress(mentor,scope.slice(0,2)),null);
  assert.equal(sow.taskProgress(alex,scope),null);
  const daily = backend.getDailyReports(closed1.report.date_brt);
  assert.equal(daily.reports.length, 1, "daily report pile deduplicated");
  unsub();

  console.log("ALL VOID PETS + SOW TESTS PASSED (5/5)");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
