import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../fleet.js",import.meta.url),"utf8"), {window});
const {LIGHTS,STAYS,lightOf,moodOf,placeOf,staysFor,actsSince,saysOf,secondsFor,onTheWay} = window.VoidShipsCore;
const plain = (x) => JSON.parse(JSON.stringify(x));
const now = Date.parse("2030-01-01T10:00:00Z");
const agent = (more) => ({id:"a1",title:"Fix the sign-in",state:"working",ended_at:null,last_at:"2030-01-01T09:59:00Z",doing:"Reads signin.tsx",tool_calls:4,card:"card",asks:false,...more});
const ended = (state,min,more) => agent({state,ended_at:new Date(now-min*60_000).toISOString(),...more});

test("each ship has its own light, the same one after a reload",()=>{
  const taken = [];
  for (let i=0;i<LIGHTS.length;i++) taken.push(lightOf(`agent-${i}`,taken));
  assert.equal(new Set(taken).size,LIGHTS.length);
  assert.equal(lightOf("agent-0"),taken[0]);
  assert.ok(LIGHTS.includes(lightOf("one too many",taken)));
});

test("it stands at its card for the whole job, and goes home only when that ended",()=>{
  assert.equal(placeOf(agent()),"card");
  assert.equal(placeOf(agent({state:"quiet"})),"card","thinking is not going home");
  assert.equal(placeOf(agent({asks:true})),"card","a question waits where the work is");
  assert.equal(placeOf(ended("done",0)),null);
  assert.equal(placeOf(ended("failed",0)),"card","one that failed stays where it failed");
  assert.equal(moodOf(ended("failed",0)),"dark");
  assert.equal(placeOf(agent({card:null})),null);
});

test("an ended one leaves the fleet some minutes later; a failed one only when it has no card",()=>{
  assert.equal(staysFor(agent(),now),Infinity);
  assert.equal(staysFor(ended("done",1),now),STAYS-60_000);
  assert.ok(staysFor(ended("done",6),now)<=0);
  assert.equal(staysFor(ended("failed",600),now),Infinity);
  assert.ok(staysFor(ended("failed",6,{card:null}),now)<=0);
});

test("only what is new since the last look is shown, and nothing at the first look",()=>{
  const recent = [1,2,3].map((n)=>({n,kind:"read",what:"x"}));
  assert.deepEqual(plain(actsSince(null,agent({recent}))),{seen:3,acts:[]});
  assert.deepEqual(plain(actsSince(1,agent({recent}))).acts.map((a)=>a.n),[2,3]);
  assert.deepEqual(plain(actsSince(3,agent({recent}))).acts,[]);
  assert.deepEqual(plain(actsSince(9,agent({recent}))),{seen:3,acts:[]},"counted anew");
  // Without a list of acts, the number of tool calls says that there was one.
  assert.deepEqual(plain(actsSince(4,agent())).acts,[]);
  assert.equal(actsSince(3,agent()).acts.length,1);
});

test("what it says of an agent is one human sentence, never a file or a command",()=>{
  for (const kind of ["read","write","run","check","say","other"]) {
    const says = saysOf(agent({recent:[{n:1,kind,what:"Runs bun test signin.tsx"}]}));
    assert.match(says,/^It [a-z ]+\.$/);
  }
  assert.match(saysOf(agent()),/^It is at work\.$/);
  assert.match(saysOf(agent({asks:true,recent:[{n:1,kind:"run",what:""}]})),/waits for your answer/);
});

test("the way leaves from where it stood and ends exactly at the card, also when the card moved meanwhile",()=>{
  const from = {x:30,y:1700,k:.7}, to = {x:900,y:200,k:1};
  assert.deepEqual([onTheWay(from,to,0)].map(({x,y,k})=>({x,y,k})),[{x:30,y:1700,k:.7}]);
  const moved = {x:400,y:900,k:.5}, end = onTheWay(from,moved,1);
  assert.ok(Math.hypot(end.x-400,end.y-900)<1e-6 && Math.abs(end.k-.5)<1e-9 && Math.abs(end.lean)<1e-9 && !end.burns);
  for (let t=0;t<=1;t+=.01) { const p = onTheWay(from,to,t); assert.ok(Math.abs(p.lean)<=1 && [p.x,p.y,p.k].every(Number.isFinite)); }
  assert.ok(Number.isFinite(onTheWay(from,from,.5).lean),"no way to go");
  assert.ok(secondsFor(from,from)>=.7 && secondsFor({x:0,y:0},{x:9e5,y:0})<=1.5);
});
