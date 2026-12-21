// bun bridge/work-feed.test.mjs — no real terminal access or message delivery.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const dir = fs.mkdtempSync(path.join(os.tmpdir(),"void-work-feed-"));
const before = process.env.VOID_STATE_DIR;
process.env.VOID_STATE_DIR = dir;

try {
  const {readWorkFeed,workHint} = await import("./work-feed.mjs");
  const actor = {id:"studio",hc_id:"t123",kind:"agent"};
  const human = {id:"owner",role:"owner",auth:"automagik-id"};
  const room = "void", thread = "dm:owner:studio";
  const scope = {actor, human, room, thread, messages:[]};
  const original = {actorId:actor.id, room, thread, hcId:actor.hc_id,
    sessionId:randomUUID(), since:101, currentStartedAt:90};
  const target = path.join(dir,"work-feeds","studio.json");
  const request = {id:"m_a_1",room,thread,sender_kind:"human",sender_id:human.id,target_agent:actor.id,ts:120};
  const root = {address:actor.hc_id,agent:"codex",state:"live",status:"working"};
  const child = {...root,address:"t124",parent:actor.hc_id,cwd:"never-forward",name:"never-forward"};
  const rows = [root,child,{...child,address:"t125",agent:"bash"},
    {...child,address:"t126",state:"finished"},{...child,address:"remote/t127"},
    {...child,address:"t128",parent:"t999"},{...child,address:"t129",status:"arbitrary"}];
  let args;
  const work = {status:"working",startedAt:90,updatedAt:180,
    events:[{id:"e1",kind:"started",at:90,text:"Trabalho iniciado"}],children:[]};
  const sources = {sample:async()=>rows, read:options=>{args=options;return work;}};
  const read = (patch, overrides) => readWorkFeed({...scope,...patch},{...sources,...overrides});
  assert.equal(await read(),null);
  assert.equal(workHint(actor,room,thread),"");
  fs.mkdirSync(path.dirname(target));
  const save = data => fs.writeFileSync(target,JSON.stringify(data),{mode:0o600});
  save(original);
  assert.match(workHint(actor,room,thread),/subagents/);
  assert.equal(workHint(actor,"other",thread),"");
  const current = await read();
  assert.equal(current.children.length,1);
  assert.equal(current.children[0].source,"hc");
  assert.equal(current.messageId,undefined);
  assert.equal(args.includeCommentary,false);
  assert.doesNotMatch(JSON.stringify(current),/never-forward|sessionId|t124|t123/);
  assert.equal(await read({}, {read:()=>({...work,startedAt:91})}),null);
  for (const patch of [{room:"other"},{thread:"dm:operator:studio"},{human:null},{human:{id:"other"}},
    {actor:{...actor,hc_id:"another/t123"}},{actor:{...actor,receipt:"closed"}},{actor:{...actor,hc_id:"t500"}}]) {
    assert.equal(await read(patch),null);
  }
  assert.equal(await read({},{sample:async()=>[]}),null);
  assert.equal(await read({},{sample:async()=>[{...root,state:"finished"}]}),null);
  save({...original,currentStartedAt:null});
  assert.equal(await read(),null);
  for (const patch of [{ts:100},{room:"other"},{thread:"dm:other:studio"},{target_agent:"other"},
    {sender_id:"other"},{sender_kind:"agent"},{id:"unexpected"}]) {
    assert.equal(await read({messages:[{...request,...patch}]}),null);
  }
  const messages = [request,{...request,id:"m_b_2",ts:160}];
  const dm = await read({messages});
  assert.equal(args.messageId,"m_b_2");
  assert.equal(dm.messageId,"m_b_2");
  assert.equal(args.since,160);
  assert.equal(args.includeCommentary,true);
  assert.equal(await read({messages},{read:()=>null}),null);
  await read({messages,human:{id:human.id}});
  assert.equal(args.includeCommentary,false);
  const done = await read({messages},{read:()=>({...work,status:"done"})});
  assert.deepEqual(done.children,[]);
  fs.chmodSync(target,0o644);
  assert.equal(await read({messages}),null);
  console.log("Work feed scope, opt-in, authorization, activity and redaction checks passed");
} finally {
  if (before == null) delete process.env.VOID_STATE_DIR;
  else process.env.VOID_STATE_DIR = before;
  fs.rmSync(dir,{recursive:true,force:true});
}
