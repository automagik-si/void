import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../purposes.js",import.meta.url),"utf8"), {window});
const {CARD,ZOOM,zoomAt,fit,timeLeft,duration,eta,stepWindow,keepOrder,ease,step} = window.VoidPurposesCore;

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
  for (const file of ["purposes.js","cockpit.js","dock.js","fleet.js"]) {
    const code = readFileSync(new URL(`../${file}`,import.meta.url),"utf8");
    const names = [...code.matchAll(/^ {2}(?:async )?function (\w+)/gm)].map((m)=>m[1]);
    assert.ok(names.length>0,file);
    assert.deepEqual(names.filter((n,i)=>names.indexOf(n)!==i),[],file);
  }
});

// A page with just enough in it for the form: elements that keep what they are given.
function page() {
  const made = [], posts = [], listeners = {};
  class El {
    constructor(tag) {
      Object.assign(this,{tag,children:[],dataset:{},hidden:false,value:"",textContent:"",offsetWidth:0,offsetHeight:0});
      this.style = {setProperty(){}};
      const names = new Set();
      this.classList = {add:n=>names.add(n),remove:n=>names.delete(n),contains:n=>names.has(n),toggle:(n,on=!names.has(n))=>on?names.add(n):names.delete(n)};
      made.push(this);
    }
    set defaultChecked(on) { this.checked = on; }
    append(...c) { this.children.push(...c); }
    prepend(...c) { this.children.unshift(...c); }
    replaceChildren(...c) { this.children = c; }
    contains() { return false; }
    querySelector() { return null; }
    getClientRects() { return []; } // nothing is laid out here
    setAttribute() {} addEventListener() {} focus() {} remove() {} reset() {}
  }
  const all = (e) => [e,...e.children.filter(c=>c instanceof El).flatMap(all)];
  const body = new El("body");
  const observer = class { observe() {} };
  const context = {
    window:{}, addEventListener(name,fn){ listeners[name] = fn; }, setTimeout, clearTimeout, setInterval:()=>0, clearInterval(){}, innerWidth:1200, innerHeight:800,
    matchMedia:()=>({matches:true,addEventListener(){}}), ResizeObserver:observer, MutationObserver:observer, localStorage:{getItem:()=>null,setItem(){}},
    document:{body,documentElement:new El("html"),hidden:false,createElement:t=>new El(t),getElementById:()=>null,querySelector:()=>null,addEventListener(){},readyState:"complete"},
    FormData:class { constructor(f) { this.f = f; } get(n) { return all(this.f).find(e=>e.name===n && e.checked)?.value ?? null; } },
    fetch:async(url,o)=>{ if (o?.method==="POST") posts.push(JSON.parse(o.body)); return {json:async()=>({ok:false,message:"Codex is not installed on this computer."})}; },
  };
  runInNewContext(readFileSync(new URL("../purposes.js",import.meta.url),"utf8"),context);
  return {made,posts,all,listeners};
}

test("the form offers the agents Void has, claude first, and sends the one chosen",async()=>{
  const {AGENTS} = await import("../../../bridge/purpose-agents.mjs");
  assert.deepEqual(JSON.parse(JSON.stringify(window.VoidPurposesCore.AGENTS)),Object.values(AGENTS).map(a=>[a.id,a.name]));
  const {made,posts,all} = page();
  const form = made.find(e=>e.className==="pf-panel pf-new");
  const radios = all(form).filter(e=>e.name==="agent");
  assert.deepEqual(radios.map(r=>[r.value,Boolean(r.checked)]),[["claude",true],["codex",false]]);
  all(form).find(e=>e.tag==="textarea").value = "Fix it";
  await form.onsubmit({preventDefault(){}});
  radios[0].checked = false; radios[1].checked = true;
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(posts,[{goal:"Fix it",ttl_min:60,agent:"claude"},{goal:"Fix it",ttl_min:60,agent:"codex"}]);
  assert.equal(all(form).find(e=>e.className==="pf-error").textContent,"Codex is not installed on this computer.","the reason is shown in the form");
});

test("a working Codex purpose parks the Codex ship on its card",()=>{
  const {made,listeners} = page();
  const purposes = [{id:"p1",status:"working",agent:{id:"codex",name:"Codex"}}];
  listeners["void-sse-event"]({detail:{type:"purposes",purposes}});
  const arrow = made.find(e=>e.className==="pf-arrow in");
  assert.equal(arrow.children[0].src,"/matrix/ships/codex.png");
});

const min = 60000;
const plan = (...states) => states.map((state,i)=>({title:`s${i}`,state}));

test("when it will be done comes only from steps that were done",()=>{
  const steps = plan("done","done","active","todo","todo");
  const say = (work,now,ends=1000*min) => eta(work,now,ends)?.words;
  assert.equal(eta({steps:[]},0,1),null);
  assert.equal(eta(undefined,0,1),null);
  assert.equal(say({steps,pace:{from:0,last:0,done:0}},9*min),"Too early to say when");
  assert.equal(say({steps:plan("done","todo"),pace:{from:0,last:4*min,done:1}},5*min),"Too early to say when");
  const pace = {from:0,last:10*min,done:2}; // five minutes each
  assert.equal(say({steps,pace},10*min),"Done in about 15 min");
  assert.equal(say({steps,pace},14*min),"Done in about 10 min"); // rounded to five
  assert.equal(say({steps:plan("done","done","active"),pace},11*min),"Done in about 4 min");
  assert.equal(say({steps:plan("done","done","done"),pace},11*min),"All steps done, finishing");
  assert.match(eta({steps,pace},10*min,1000*min).why,/^2 steps took 10 min; 3 to go\.$/);
});

test("a step that takes longer than the others makes the guess grow, never shrink to nothing",()=>{
  const steps = plan("done","done","active","todo","todo"), pace = {from:0,last:10*min,done:2};
  const at = (now) => eta({steps,pace},now,1e12).words;
  assert.equal(at(15*min),"Done in about 10 min");
  assert.equal(at(16*min),"Done in more than 10 min");
  assert.equal(at(60*min),"Done in more than 40 min");
  assert.equal(eta({steps:plan("done","done","active"),pace},30*min,1e12).words,"Last step, longer than the others");
});

test("a guess that does not fit in the time left says so",()=>{
  const work = {steps:plan("done","done","todo","todo"),pace:{from:0,last:20*min,done:2}};
  assert.deepEqual({...eta(work,20*min,30*min)},{words:"Needs about 20 min: too long",late:true,why:"2 steps took 20 min; 2 to go."});
  assert.equal(eta(work,20*min,41*min).late,false);
});

test("the steps in sight are those around the one it is on",()=>{
  const names = (steps,room) => stepWindow(steps,room).map((s)=>s.title).join(" ");
  const many = plan("done","done","done","done","active","todo","todo","todo","todo");
  assert.equal(names(many,4),"s3 s4 s5 s6");
  assert.equal(names(many.slice(0,3),4),"s0 s1 s2");
  assert.equal(names(plan("done","done","done","done","done"),3),"s2 s3 s4");
  assert.equal(names(plan("todo","todo","todo","todo"),3),"s0 s1 s2");
  assert.equal(names([],3),"");
});

test("rows keep their place until another one comes",()=>{
  assert.deepEqual([...keepOrder(["a","b","c"],["b","c","a"])],["a","b","c"]);
  assert.deepEqual([...keepOrder(["a","b","c"],["c","a","d"])],["a","c","d"]);
});
