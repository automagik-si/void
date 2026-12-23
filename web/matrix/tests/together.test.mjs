import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../together.js",import.meta.url),"utf8"), {window});
const {signAt,apart,step} = window.VoidTogetherCore;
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

test("a figure glides to its place, is there within a third of a second, and then rests",()=>{
  const at = {x:0,y:0}, to = {x:600,y:0};
  assert.equal(step(at,to,1/60,1),false);
  assert.ok(at.x>0&&at.x<300,"no jump");
  let n = 1;
  while (Math.abs(to.x-at.x)>6) { step(at,to,1/60,1); n++; }
  assert.ok(n/60<0.34,`${n} frames`);
  while (!step(at,to,1/60,1)) n++;
  assert.deepEqual({...at},to);
  assert.equal(step(at,to,1/60,1),true);
});
