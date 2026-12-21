// bun bridge/work-codex.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {Database} from "bun:sqlite";
import {readCodexWork} from "./work-codex.mjs";

const home = fs.mkdtempSync(path.join(os.tmpdir(),"void-work-"));
const start = Date.now()-4000;
const root = randomUUID();
const first = randomUUID(), stale = randomUUID(), wrong = randomUUID(), escaped = randomUUID();
const messageId = "m_work_1";
const envelope = "[Void · room:void · thread:dm:owner:probe · id:m_work_1 · from:Owner]: PRIVATE_PROMPT";
const line = (ms,payload,type="event_msg") => JSON.stringify({type, timestamp:new Date(start+ms),payload})+"\n";
const call = (ms,item) => line(ms,{type:"item_completed",item});
const begin = (ms,turn_id,root_turn_id=turn_id) => line(ms,{type:"task_started",turn_id,root_turn_id});
const message = (ms,text,role="user",phase=null) => line(ms,{type:"message",role,phase,content:[{text}]},"response_item");
const read = (options={}) => readCodexWork({sessionId:root, codexHome:home,now:start+5000,...options});
const filename = id => path.join(home,"sessions","rollout-"+id+".jsonl");
const append = (id,lines) => fs.appendFileSync(filename(id), lines);

try {
  fs.mkdirSync(path.join(home,"sessions"));
  const db = new Database(path.join(home,"state_5.sqlite"));
  db.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,agent_path TEXT,agent_role TEXT,rollout_path TEXT,created_at_ms INTEGER,updated_at_ms INTEGER);
    CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT,status TEXT)`);
  for (const id of [root,first,wrong,stale,escaped]) {
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?)").run(id,id===first || id===stale?"/root/interaction":"/root/PRIVATE_LABEL","worker",filename(id),start+(id===root || id===stale?-100:25),start+40);
    if (id!==root) db.query('INSERT INTO thread_spawn_edges VALUES (?,?,"open")').run(root,id);
  }
  db.close();
  const outside = path.join(home,"rollout-"+escaped+".jsonl");
  fs.writeFileSync(outside,begin(50,"forbidden","active"));
  fs.symlinkSync(outside,filename(escaped));
  append(root, begin(-200,"prior")+line(-199,{type:"user_message",message:envelope})+
    line(-100,{type:"task_complete"})+begin(0,"active")+
    line(1,{type:"reasoning",text:envelope},"response_item")+message(3,envelope,"assistant","final_answer"));
  assert.equal(read({messageId}),null,"no first-party user marker in the latest turn");
  assert.equal(read({sessionId:"../other"}),null);
  assert.equal(read({sessionId:first}),null,"children cannot be bound as a root");
  assert.equal(read({since:start+1}),null);
  append(root, message(10,envelope)+call(11,{type:"UserMessage",content:[{text:envelope}]})+
    line(12,{type:"reasoning",summary_text:"PRIVATE_REASON"},"response_item")+
    call(15,{type:"SubAgentActivity",kind:"started",agent_path:"PRIVATE_LABEL"})+
    call(16,{type:"CommandExecution",command:"bun test PRIVATE_CALL",aggregated_output:"PRIVATE_OUTPUT"})+
    message(17,"I'm testing the fix now.","assistant","commentary")+
    message(18,"Check /file PRIVATE_VALUE","assistant","commentary")+
    message(19,"PRIVATE_FINAL","assistant","final_answer"));
  // Inherited records can be re-timestamped at the exact moment the child was spawned.
  append(first,begin(25,"active")+call(26,{type:"ImageView"})+begin(28,"worker","active")+
    call(30,{type:"CommandExecution",parsed_cmd:[{type:"read",path:"PRIVATE_PATH"}]})+
    message(32,"I'm testing the fix now.","assistant","commentary")+
    line(40,{type:"task_complete",turn_id:"worker",last_agent_message:"PRIVATE_RESULT"}));
  append(wrong,begin(30,"wrong","prior"));
  append(stale,begin(25,"active"));
  const current = read();
  assert.equal(current.startedAt,start);
  assert.equal(current.status,"working");
  assert.equal(current.children.length,1);
  assert.equal(current.children[0].label,"Interface");
  assert.equal(current.children[0].status,"done");
  assert.deepEqual(current.children[0].events.map(e=>e.kind),["started","tool","done"]);
  assert.equal(read({messageId:"m_work_11"}),null);
  const scoped = read({messageId,since:start+5,includeCommentary:true});
  assert.equal(scoped.startedAt,start+10);
  assert.ok(scoped.events.some(e=>e.text==="I'm testing the fix now."));
  assert.ok(scoped.events.some(e=>e.kind==="delegate"));
  assert.ok(scoped.events.some(e=>e.text==="Verificação do projeto"));
  assert.doesNotMatch(JSON.stringify(scoped),/PRIVATE|rollout-|dm:owner|m_work_1/);
  for (const id of [first,root]) assert.ok(!JSON.stringify(scoped).includes(id));
  assert.doesNotMatch(JSON.stringify(read({messageId})),/I'm testing/);
  assert.doesNotMatch(JSON.stringify(current),/I'm testing/);
  assert.deepEqual(read({messageId,includeCommentary:true}),scoped,"warm reads do not duplicate events");
  assert.equal(read({now:start+400000}).status,"offline");
  // Follow-up on an older worker with the same role. Child activity refreshes
  // the parent heartbeat without exposing its prompt or command output.
  append(stale,begin(41,"reused","active")+call(100,{type:"FileChange",status:"failed"})+
    call(310000,{type:"ImageView",path:"PRIVATE_PATH"}));
  const refreshed = read({now:start+400000});
  assert.equal(refreshed.status,"working");
  assert.equal(refreshed.children[1].label,"Interface 2");
  assert.equal(refreshed.children[1].events[1].kind,"error");
  assert.ok(refreshed.events.some(e=>e.text==="Interface concluiu a tarefa"));
  assert.ok(refreshed.events.some(e=>e.text==="Interface 2 recebeu uma tarefa"));
  assert.equal(read({messageId,since:start+11}),null);
  const stop = line(200,{type:"turn_aborted",turn_id:"active"});
  append(root,stop.slice(0,-5));
  assert.equal(read().status,"working");
  append(root,stop.slice(-5));
  assert.equal(read().status,"stopped");
  append(root,begin(300,"next")+line(301,{type:"user_message",message:"quoted "+envelope}));
  assert.equal(read({messageId}),null,"do not reuse a previous DM");
  assert.equal(read().children.length,0);
  fs.writeFileSync(filename(root),begin(400,"last")+line(450,{type:"task_complete"}));
  assert.equal(read().status,"done");
  assert.equal(read().startedAt,start+400);
  console.log("Codex scope, child lifecycle, incremental tails and privacy checks passed");
} finally {
  fs.rmSync(home,{recursive:true,force:true});
}
