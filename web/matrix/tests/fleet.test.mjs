import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {QUEUE} from "../../app/src/queue.ts";

const window = {};
runInNewContext(readFileSync(new URL("../fleet.js",import.meta.url),"utf8"), {window});
const {STAYS,THINKS,WORDS,moodOf,placeOf,staysFor,actsSince,saysOf,wordOf,SIDE,FEET,STAR,FAR,LIFT,sizeAt,rayAt,standsAt,ASIDE,LIGHT,standsBeside,floats,secondsFor,onTheWay} = window.VoidShipsCore;
const plain = (x) => JSON.parse(JSON.stringify(x));
const now = Date.parse("2030-01-01T10:00:00Z");
const agent = (more) => ({id:"a1",title:"Fix the sign-in",state:"working",ended_at:null,last_at:"2030-01-01T09:59:00Z",doing:"Reads signin.tsx",tool_calls:4,card:"card",asks:false,...more});
const ended = (state,min,more) => agent({state,ended_at:new Date(now-min*60_000).toISOString(),...more});

test("it stands at its card for the whole job, and goes home only when that ended",()=>{
  assert.equal(placeOf(agent()),"card");
  assert.equal(placeOf(agent({state:"quiet"})),"card","thinking is not going home");
  assert.equal(placeOf(agent({asks:true})),"card","a question waits where the work is");
  assert.equal(placeOf(ended("done",0)),null);
  assert.equal(placeOf(ended("failed",0)),"card","one that failed stays where it failed");
  assert.equal(moodOf(ended("failed",0)),"stopped");
  assert.equal(placeOf(agent({card:null})),null);
});

test("an overseer is as its terminal is, whatever time went by, and stays until it is sent away",()=>{
  const lead = (more) => agent({state:"quiet",mood:"rests",word:"",now:"It is not at work right now.",...more});
  assert.equal(moodOf(lead(),THINKS*9),"rests");
  assert.equal(moodOf(lead({mood:"works"}),THINKS*9),"works");
  assert.equal(moodOf(lead({asks:true})),"asks");
  assert.equal(moodOf(lead({mood:"gone",asks:true})),"gone","a closed terminal waits for nobody");
  const lost = lead({word:"Not known",now:"Its computer does not answer."});
  assert.deepEqual([wordOf(lost,"rests"),saysOf(lost),wordOf(lead(),"rests")],["Not known","Its computer does not answer.",""]);
  assert.equal(staysFor(lead({mood:"gone"}),now),Infinity);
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

test("seven kinds of standing, each with its word",()=>{
  const act = (kind,more) => agent({recent:[{n:1,at:"2030-01-01T09:59:00Z",kind}],last_at:"2030-01-01T09:59:04Z",...more});
  assert.equal(moodOf(act("read"),1000),"works");
  assert.equal(moodOf(act("read"),THINKS),"thinks","nothing for a while");
  assert.equal(moodOf(act("run",{last_at:"2030-01-01T09:59:00Z"}),THINKS*9),"works","what it began still goes on");
  assert.equal(moodOf(act("say",{last_at:"2030-01-01T09:59:00Z"}),THINKS),"thinks","words are over when they are said");
  assert.equal(moodOf(agent({state:"quiet"})),"thinks");
  assert.equal(moodOf(act("run",{asks:true})),"asks");
  assert.equal(moodOf(ended("stopped",0,{asks:true})),"stopped");
  assert.equal(moodOf(ended("done",0)),"done");
  assert.deepEqual(Object.keys(WORDS).sort(),["asks","done","gone","rests","stopped","thinks","works"]);
});

test("it holds its card from over its middle, large enough to press at every zoom, and off the words",()=>{
  const card = {x:100,y:100,w:440,h:200};
  for (const z of [FAR,.5,1,1.6]) {
    const cam = {x:30,y:40,z}, paper = (card.y+34)*z+cam.y, at = standsAt(card,cam,{head:34});
    assert.ok(Math.abs(at.x-((card.x+220)*z+cam.x))<1e-9);
    assert.ok(SIDE*at.k>=39.9,"to be pressed");
    assert.ok(Math.abs(at.y+FEET*at.k+rayAt(z)-paper)<1e-9 && rayAt(z)>=28,"the ray fills the way from its feet to the paper");
    const stopped = standsAt(card,cam,{head:34,holds:false});
    assert.ok(Math.abs(stopped.y+FEET*stopped.k-paper)<1e-9,"one that stopped stands on the card");
    const [a,b] = [0,1].map((i)=>standsAt(card,cam,{head:34,i,of:2}));
    assert.ok(b.x-a.x>=SIDE*a.k+50 && Math.abs((a.x+b.x)/2-at.x)<1e-9,"two share it, with room for a word");
  }
});

test("with a card close above, the ship fits between the two and covers no words",()=>{
  const card = {x:100,y:1025,w:560,h:900}, above = {x:100,y:0,w:560,h:985}, beside = {x:700,y:0,w:560,h:1020}, margin = 20;
  const middle = (c) => ({...c,x:c.x+c.w/2,y:c.y+c.h/2}); // as VoidField.cards() gives them
  for (const z of [.5,.7,1]) {
    const cam = {x:0,y:0,z}, at = standsAt(card,cam,{head:34,others:[card,above,beside].map(middle)});
    assert.ok(at.y-STAR*at.k>=(above.y+above.h-margin)*z,`its star stays off the words above, at ${z}`);
    assert.ok(at.ray>=8 && at.ray<rayAt(z) && at.tight);
    assert.equal(at.y+FEET*at.k+at.ray,(card.y+34)*z,"the ray still reaches the card");
    const alone = standsAt(card,cam,{head:34,others:[card,beside].map(middle)});
    assert.ok(alone.ray===rayAt(z) && !alone.tight,"one beside it takes nothing away");
  }
});

test("beside a card that waits in the queue it stands in the free room at its left, off the next one's ship",()=>{
  assert.equal(ASIDE,QUEUE.aside,"the room the queue keeps free");
  for (const z of [.2,.3,.5,.7,1,2]) for (const h of [54,99,700]) for (const of of [1,2]) {
    const cam = {x:30,y:40,z}, card = {x:600,y:300,w:530,h}, wide = z<FAR ? LIGHT : SIDE, left = card.x*z+cam.x, top = card.y*z+cam.y;
    const all = Array.from({length:of},(_,i)=>standsBeside(card,cam,{i,of})), half = wide*all[0].k/2;
    for (const at of all) {
      assert.ok(at.x+half<=left+1e-9 && at.x-half>=left-ASIDE*z-1e-9,`between the two cards, at ${z}`);
      assert.ok(at.y-half>=top-5*z-1e-9 && at.y+half<=top+(h+5)*z+1e-9,`no farther up or down than half the way to the next card, at ${z}, ${h} high`);
    }
    if (of===2) assert.ok(all[1].y-all[0].y>=half*2-1e-9,"two share it, one under the other");
    if (h===700) assert.ok(all[0].y<top+100*z,"at an opened one it stays by the title");
  }
  assert.ok(SIDE*standsBeside({x:0,y:0,w:530,h:54},{x:0,y:0,z:.5}).k>=30,"at half size it is still a ship");
});

test("from far away only its light is left, on the edge of its card and off the one above",()=>{
  const card = {x:100,y:1025,w:560,h:900}, above = {x:380,y:492.5,w:560,h:985};
  for (const z of [.2,.3,.39]) {
    const at = standsAt(card,{x:0,y:0,z},{head:34,others:[above]}), mark = 9;
    assert.ok(Math.abs(at.y-(card.y+34-LIFT)*z)<1e-9 && at.ray===0,"on the edge of the held card");
    assert.ok(at.y-mark>(above.y+above.h/2-20)*z,`off the words above, at ${z}`);
    const [a,b] = [0,1].map((i)=>standsAt(card,{x:0,y:0,z},{head:34,i,of:2}));
    assert.ok(b.x-a.x>=48,"each light has room for its mark");
  }
  assert.ok(standsAt(card,{x:0,y:0,z:FAR},{head:34}).ray>0,"nearer it is a ship with its ray");
});

test("a card floats only for who is at work, in sight, and not while it is used",()=>{
  const now = {moods:["works"],seen:true,used:false,still:false};
  assert.equal(floats(now),true);
  assert.equal(floats({...now,moods:["thinks"]}),true);
  assert.equal(floats({...now,moods:["asks","works"]}),true,"one of two is at work");
  for (const no of [{moods:["asks"]},{moods:["stopped"]},{moods:["done"]},{moods:[]},{seen:false},{used:true},{still:true}]) assert.equal(floats({...now,...no}),false,JSON.stringify(no));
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
