import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../purposes.js",import.meta.url),"utf8"), {window});
const {CARD,ZOOM,zoomAt,fit,timeLeft,duration,ease,step} = window.VoidPurposesCore;

test("zoom keeps the point under the pointer still, also at its limits",()=>{
  let cam = {x:37,y:-12,z:1};
  for (const factor of [1.3,1.3,9,0.5,0.01,2]) {
    const under = [(400-cam.x)/cam.z,(250-cam.y)/cam.z];
    cam = zoomAt(cam,400,250,factor);
    assert.ok(cam.z>=ZOOM.min && cam.z<=ZOOM.max);
    assert.ok(Math.abs(under[0]*cam.z+cam.x-400)<1e-9);
    assert.ok(Math.abs(under[1]*cam.z+cam.y-250)<1e-9);
  }
});

test("fit handles no card, one and many",()=>{
  const view = {w:1200,h:700};
  assert.deepEqual({...fit([],view)},{x:600,y:350,z:1});
  const one = fit([{x:500,y:300}],view);
  assert.equal(one.z,1);
  assert.equal(500*one.z+one.x,600);
  assert.equal(300*one.z+one.y,350);
  const many = Array.from({length:40},(_,i)=>({x:(i%7)*420,y:Math.floor(i/7)*320}));
  const cam = fit(many,view);
  for (const c of many) {
    assert.ok((c.x-CARD.w/2)*cam.z+cam.x>=0 && (c.x+CARD.w/2)*cam.z+cam.x<=view.w);
    assert.ok((c.y-CARD.h/2)*cam.z+cam.y>=0 && (c.y+CARD.h/2)*cam.z+cam.y<=view.h);
  }
  assert.equal(fit([{x:0,y:0},{x:1e6,y:0}],view).z,ZOOM.min);
  assert.ok(Number.isFinite(fit([{x:NaN,y:undefined}],{w:0,h:0}).x));
});

test("time is said in words",()=>{
  assert.equal(timeLeft(35*60000),"35 min left");
  assert.equal(timeLeft(2*60000),"ends in 2 min");
  assert.equal(timeLeft(20000),"ends in less than a minute");
  assert.equal(timeLeft(65*60000),"1 h 5 min left");
  assert.equal(timeLeft(-1),"time is up");
  assert.equal(duration(24*3600000),"24 h");
});

test("arrows stay finite and near where they are sent, whatever the frame length",()=>{
  assert.equal(ease(0),0);
  assert.equal(ease(1),1);
  const a = {x:0,y:0,wait:0,hop:null};
  const next = () => ({x:Math.random()*800,y:Math.random()*500,wait:Math.random()});
  const frames = [1/60,1/30,0,5,3600,-1,NaN,Infinity];
  for (let i=0;i<20000;i++) {
    const before = {x:a.x,y:a.y};
    step(a,frames[i%frames.length],next);
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
    assert.ok(a.x>-250 && a.x<1050 && a.y>-250 && a.y<750,`${a.x} ${a.y}`);
    assert.ok(Math.hypot(a.x-before.x,a.y-before.y)<600);
  }
});

// In one scope the second function of a name silently replaces the first: `build` twice once emptied the whole
// canvas as soon as a purpose existed.
test("no function of the canvas is declared twice",()=>{
  for (const file of ["purposes.js","cockpit.js","dock.js"]) {
    const code = readFileSync(new URL(`../${file}`,import.meta.url),"utf8");
    const names = [...code.matchAll(/^ {2}(?:async )?function (\w+)/gm)].map((m)=>m[1]);
    assert.ok(names.length>0,file);
    assert.deepEqual(names.filter((n,i)=>names.indexOf(n)!==i),[],file);
  }
});
