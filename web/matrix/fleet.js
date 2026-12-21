import { addPlaces } from "./offices/architecture.js";
import * as T from "three";
import { lightFleet, buildShip } from "./ships.js";

const canvas = document.getElementById("fleet");
const renderer = new T.WebGLRenderer({ canvas, alpha:true, antialias:true });
renderer.outputColorSpace = T.SRGBColorSpace;
const scene = new T.Scene();
const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 4000);
camera.position.z = 2000;
lightFleet(scene);
const ships = new Map();
const stations = addPlaces(scene, (model,p) => model.position.set(p.x,-p.y,0));

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.setSize(innerWidth,innerHeight,false);
  Object.assign(camera,{left:-innerWidth/2,right:innerWidth/2,top:innerHeight/2,bottom:-innerHeight/2});
  camera.updateProjectionMatrix();
}
resize();
addEventListener("resize",resize);
canvas.addEventListener("webglcontextlost", () => document.body.classList.remove("has-fleet"));
canvas.addEventListener("webglcontextrestored", () => document.body.classList.add("has-fleet"));

function draw(items,cam) {
  stations.position.set(cam.x,-cam.y,-560);
  stations.scale.setScalar(cam.zoom);
  for (const [id, ship] of ships) {
    const el = items.get(id)?.el;
    const wantKey = el ? `${el.dataset.profile}:${el.dataset.role || "builder"}` : null;
    if (wantKey !== ship.key) {
      scene.remove(ship.model);
      ships.delete(id);
    }
  }
  for (const [id,rp] of items) {
    const profile = rp.el.dataset.profile;
    const role = rp.el.dataset.role || "builder";
    const key = `${profile}:${role}`;
    if (!ships.has(id)) {
      const ship = buildShip(profile, role);
      scene.add(ship.model);
      ships.set(id, { ...ship, key });
    }
    const {model,thrust} = ships.get(id);
    model.visible = rp.visible;
    if (!model.visible) continue;
    const roleScale = Number(rp.el.dataset.roleScale || 1);
    const activity = rp.el.dataset.activity || "";
    const postureScale = activity === "working" ? 1.05 : (activity === "unknown" || activity === "closed") ? 0.90 : 1.0;
    const powerScale = activity === "working" ? Math.max(rp.power, 0.72) : (activity === "unknown" || activity === "closed") ? rp.power * 0.25 : rp.power;
    model.position.set(rp.sx-innerWidth/2, innerHeight/2-rp.sy, rp.layer);
    model.scale.setScalar(rp.scale * roleScale * postureScale);
    model.rotation.set(rp.pitch + (activity === "working" ? 0.14 : 0), rp.yaw, rp.roll, "ZXY");
    thrust(powerScale, rp.seam);
  }
  renderer.render(scene,camera);
}
window.VoidFleet = { draw };
document.body.classList.add("has-fleet");
