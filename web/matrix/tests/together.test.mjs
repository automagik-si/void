import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../together.js",import.meta.url),"utf8"), {window});
const {signAt,apart,way,changed} = window.VoidTogetherCore;
const box = {x:30,y:100,w:1000,h:600};

test("a sign stands where they are, and at the edge on the way to them when that is out of sight",()=>{
  assert.deepEqual({...signAt({x:200,y:300},box)},{x:200,y:300,edge:false,turn:0});
  const right = signAt({x:9000,y:400},box);
  assert.deepEqual([right.x,right.y,right.edge,right.turn],[1030,400,true,0]);
  const above = signAt({x:530,y:-5000},box);
  assert.deepEqual([above.x,above.y],[530,100]);
  assert.ok(Math.abs(above.turn+Math.PI/2)<1e-9);
  for (const p of [{x:-400,y:9000},{x:4000,y:-900},{x:31,y:701}]) {
    const s = signAt(p,box);
    assert.ok(s.edge && s.x>=30-1e-9 && s.x<=1030+1e-9 && s.y>=100-1e-9 && s.y<=700+1e-9);
  }
});

test("several at one place of the edge stand beside each other, and those in sight stay where they are",()=>{
  const signs = apart([signAt({x:9000,y:690},box),signAt({x:9000,y:700},box),signAt({x:9000,y:705},box),signAt({x:500,y:500},box),signAt({x:501,y:500},box)],box);
  const edge = signs.filter((s)=>s.edge);
  for (const a of edge) for (const b of edge) if (a!==b) assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>=46);
  assert.ok(edge.every((s)=>s.y>=100&&s.y<=700&&s.x===1030));
  assert.deepEqual(signs.filter((s)=>!s.edge).map((s)=>s.x),[500,501]);
});

/** Somebody goes 600 px in 3 s, evenly. How they are seen, 60 times a second: [when, where]. */
function crossing({rtt,jitter,clocks=0}) {
  let r = 7919, a = 0, b = 0;
  const some = ()=>(r=(r*48271)%2147483647)/2147483647, news = [], w = way(), seen = [];
  for (let t=0;t<=3000;t+=100+some()*6) { a = Math.max(a,t+rtt/2+some()*jitter); b = Math.max(b,a+rtt/2+some()*jitter); news.push({t,x:t/5,at:b}); }
  w.take(0,undefined,[0]);
  for (let now=rtt;now<4500;now+=1000/60) { while (news[0]?.at<=now) { const n = news.shift(); w.take(n.at,n.t+clocks,[n.x]); } const {spot:[x],rests} = w.at(now,1/60); seen.push([now,x,rests]); }
  return seen;
}
test("a ship that goes evenly is seen to go evenly, also on a slow and uneven line, and rests where it is",()=>{
  for (const [rtt,jitter,least,most,behind] of [[0,0,0.9,1.1,130],[60,10,0.85,1.15,220],[150,40,0.7,1.3,380]]) for (const clocks of [0,-5e6]) {
    const seen = crossing({rtt,jitter,clocks}), mid = seen.filter(([,x])=>x>60&&x<540);
    for (let k=3;k<mid.length;k++) { const speed = (mid[k][1]-mid[k-3][1])/(mid[k][0]-mid[k-3][0])*5; assert.ok(speed>least&&speed<most,`${rtt} ms: ${speed} of the true speed`); }
    for (const [now,x] of mid) assert.ok(now-x*5<behind,`${rtt} ms: ${now-x*5} ms behind`);
    assert.ok(seen.at(-1)[2]&&seen.at(-1)[1]>590);
  }
});
test("after a rest they glide on from where they were, and a page with another clock changes nothing",()=>{
  const w = way(), go = (from,to)=>{ let out; for (let now=from;now<=to;now+=16) out = w.at(now,0.016); return out; };
  w.take(1000,1000,[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(go(1000,1200))),{spot:[0],rests:true});
  w.take(9000,9000,[100]);
  const soon = go(9000,9060).spot[0];
  assert.ok(soon>=0&&soon<80,`no jump: ${soon}`);
  assert.deepEqual([...go(9060,9300).spot],[100]);
  w.take(9500,77,[200]);
  assert.ok(go(9500,9540).spot[0]<200);
  assert.deepEqual([...go(9540,9800).spot],[200]);
  w.take(9900,undefined,[200]);
  assert.equal(go(9900,9916).rests,true,"the same place again is no way");
});

test("a step says only what changed",()=>{
  const plain = (v)=>JSON.parse(JSON.stringify(v)), was = {x:1,y:2,pose:"look",view:{x:1,y:2,w:900}};
  assert.deepEqual(plain(changed(null,was)),was);
  assert.deepEqual(plain(changed(was,{...was,x:5})),{x:5});
  assert.deepEqual(plain(changed(was,{...was,pose:"point",view:{x:1,y:3,w:900}})),{pose:"point",view:{y:3}});
  assert.deepEqual(plain(changed(was,was)),{});
  assert.deepEqual(plain(changed({...was,t:1},{...was,x:5,t:100})),{x:5,t:100},"and always when that was");
  assert.deepEqual(plain(changed({away:true},was)),was);
  assert.deepEqual(plain(changed(was,{away:true})),{away:true});
});
