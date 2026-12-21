import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const load = (file,env) => runInNewContext(readFileSync(new URL(file,import.meta.url),"utf8"),env);
const window = {};
const el = {getContext:()=>({setTransform(){}}),setAttribute(){},classList:{toggle(){}}};
load("../spatial-25d.js", {window,document:{body:el,getElementById:()=>el,
  createElement:()=>({getContext:()=>({createRadialGradient:()=>({addColorStop(){}}),fillRect(){}})})},
  innerHeight:800,innerWidth:1200,devicePixelRatio:1,addEventListener(){},VoidClay:{reduced:{matches:false}}});
const {thrust,steer} = window.VoidFlight;
const origin = () => ({x:0,y:0,vx:0,vy:0});

test("thrust normalizes diagonals, preserves momentum and brakes to rest",()=>{
  const ship = origin();
  for (let i=0;i<60;i++) thrust(ship,1,1,false,1/120);
  assert.ok(Math.abs(Math.hypot(ship.vx,ship.vy)-820)<.01);
  thrust(ship,-1,0,false,1/120);
  assert.ok(ship.vx>0 && ship.vy>0);
  for (let i=0;i<60;i++) thrust(ship,0,0,false,1/120);
  assert.equal(Math.hypot(ship.vx,ship.vy),0);
});

test("warp exits cleanly at different render rates",()=>{
  for (const hz of [30,60,120]) {
    const ship = origin();
    for (let i=0;i<hz;i++) thrust(ship,1,0,true,1/hz);
    assert.equal(ship.vx,4800);
    for (let i=0;i<hz/2;i++) thrust(ship,1,0,false,1/hz);
    assert.equal(ship.vx,820);
    for (let i=0;i<hz;i++) thrust(ship,0,0,false,1/hz);
    assert.equal(ship.vx,0);
  }
});

test("point navigation arrives exactly even when redirected during warp",()=>{
  const ship = origin();
  for (let i=0;i<35;i++) steer(ship,6000,0,1/60,true);
  assert.equal(ship.vx,4800);
  for (let i=0;i<240;i++) steer(ship,1000,500,1/60,false);
  assert.deepEqual(ship,{x:1000,y:500,vx:0,vy:0});
});

test("shared cards, standalone buildings and local edits update without a runtime",async()=>{
  const store = new Map(), window = {dispatchEvent(){}};
  const card = {default_room:"lab",office_zone:"Lab",home_pos:[12,30]};
  const layout = {rooms:{lab:"garden"},buildings:[{id:"site",title:"Tower",type:"tower",x:0,y:0}]};
  load("../offices/places.js",{window,Event,addEventListener(){},setInterval(){},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
    fetch:async url=>({ok:true,json:async()=>url.endsWith("json")?layout:{beings:[{card}]}})});
  const places = window.VoidPlaces;
  await places.refresh();
  assert.equal(places.current.size,2);
  assert.equal(places.current.get("lab").type,"garden");
  places.save([{id:"extra",title:"Hub",type:"studio",x:2,y:3}]);
  assert.equal(JSON.parse(places.exportLayout()).buildings.length,2);
  places.save([]);
  card.home_pos[0]=67;
  layout.buildings=[];
  await places.refresh();
  assert.equal(places.current.size,1);
  assert.equal(places.current.get("lab").x,67);
});

function simulation() {
  const home = {id:"studio",x:20,y:-182,members:[{card:{id:"resident",home_pos:[20,0]}}]};
  const window = {VoidPlaces:{current:new Map([[home.id,home]])}};
  load("../clay.js",{window,matchMedia:()=>({matches:false})});
  return window.VoidClay;
}

test("only assigned ships at home receive a station link",()=>{
  const sim = simulation();
  const resident = {id:"resident",kind:"agent",x:20,y:0};
  const guest = {id:"guest",kind:"agent",x:20,y:1};
  const points = sim.formation([resident,guest]);
  assert.equal(points.get("resident").dock.id,"studio");
  assert.equal(points.get("guest").dock,undefined);
  assert.ok(points.get("guest").y>points.get("resident").y+180);
  assert.equal(guest.y,1);
  for (const patch of [{target_x:300},{receipt:"closed"},{kind:"human"}]) {
    assert.equal(sim.formation([{...resident,...patch}]).get("resident").dock,undefined);
  }
});

test("indicators distinguish absent progress, 0%, blocked sessions and closed work",()=>{
  const sim = simulation();
  const actor = {id:"agent",hc_id:"t01",purpose:"Review",task_progress:{percent:0}};
  const seats = new Map([["agent",{hc_id:"old",activity:"idle"}]]);
  assert.equal(sim.activity(actor,seats),"unknown");
  assert.equal(sim.indicator(actor,"working",false).progress,0);
  assert.equal(sim.indicator(actor,"working",true).label,sim.labels.speaking);
  assert.equal(sim.indicator(actor,"closed",false).progress,null);
  assert.equal(sim.indicator({},"idle",false).progress,null);
  actor.receipt = "blocked";
  const state = sim.activity(actor,seats);
  assert.equal(state,"blocked");
  assert.equal(sim.indicator(actor,state,true).label,sim.labels.blocked);
});
