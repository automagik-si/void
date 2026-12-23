import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const load = (file,env) => runInNewContext(readFileSync(new URL(file,import.meta.url),"utf8"),env);

function simulation() {
  const home = {id:"studio",x:20,y:-182,members:[{card:{id:"resident",home_pos:[20,0]}}]};
  const window = {VoidPlaces:{current:new Map([[home.id,home]])}};
  load("../actors.js",{window,matchMedia:()=>({matches:false})});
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
