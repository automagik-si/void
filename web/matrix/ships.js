// The one renderer of pets (pets.js). The dock, the canvas, the purpose cards and the choosing screen all use it.
// World units inside a ship. The head points along +Z and the thrust goes toward -Z, the face looks up from the deck.
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { petOf } from "./pets.js";

export function lightFleet(scene) {
  scene.add(new T.HemisphereLight(0xfff8f3, 0xc6b8ef, 1.65));
  for (const [color, power, xyz] of [
    [0xfff5e5, 2.25, [-4, 6, 3]], [0xc3eaff, 3.1, [2, 3, -4]], [0xffd4e8, .6, [4, 1, 1]],
  ]) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(...xyz);
    scene.add(light);
  }
}

const molds = new Map();
const clay = new T.MeshStandardMaterial({ vertexColors:true, roughness:.65 });
const signal = new T.MeshBasicMaterial({ vertexColors:true });
/** From a pet standing and facing you to a ship lying down. It is its own opposite: applied twice, nothing moved. */
export const lay = new T.Matrix4().set(-1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1);

/** Builds the blocks of a pet. Few draws whatever their number: one per material in each piece. */
function sculpt(pet) {
  const ship = new T.Group();
  // A flat plate with this outline and soft edges.
  function plate(points, thick) {
    const soft = .035;
    const geo = new T.ExtrudeGeometry(new T.Shape(points.map(p=>new T.Vector2(...p))), {depth:thick-soft*2,bevelSize:soft,bevelThickness:soft,bevelSegments:3});
    return geo.translate(0,0,-thick/2+soft);
  }
  for (const { name, blocks, at = [0,0,0] } of pet.pieces) {
    const byMaterial = new Map();
    for (const [tint, xyz, size, { r = .07, turn = [0,0,0], glow, shape } = {}] of blocks) {
      const material = glow ? signal : clay;
      const geo = shape ? plate(shape, size[2]) : new RoundedBoxGeometry(...size, 4, Math.min(r, ...size.map(n=>n/2.01)));
      const pigment = new T.Color(tint), pos = geo.attributes.position, colors = [];
      for (let i = 0; i < pos.count; i++) {
        const lit = glow ? 1 : .86 + .14 * (pos.getY(i) / (size[1]/2)); // darker towards the feet
        colors.push(pigment.r*lit, pigment.g*lit, pigment.b*lit);
      }
      geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      geo.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...turn)));
      geo.translate(...xyz);
      geo.applyMatrix4(lay);
      byMaterial.set(material, [...(byMaterial.get(material) || []), geo]);
    }
    const group = new T.Group();
    group.name = name;
    group.position.set(...at).applyMatrix4(lay);
    for (const [material, list] of byMaterial) {
      group.add(new T.Mesh(mergeGeometries(list), material));
      for (const geo of list) geo.dispose();
    }
    ship.add(group);
  }
  return ship;
}

const exhaust = new T.SphereGeometry(1, 14, 10);
const colors = new Map();
const hot = new T.MeshBasicMaterial({color:"#fffdf6"});
/** A pet ready to fly. `key` is its profile: see PETS. */
export function buildShip(key) {
  const pet = petOf(key);
  if (!molds.has(pet)) molds.set(pet, sculpt(pet));
  const model = molds.get(pet).clone();
  const nozzles = pet.jets.map(at => new T.Vector3(...at).applyMatrix4(lay));
  const jets = nozzles.map(at => {
    const jet = new T.Mesh(exhaust,signal);
    jet.position.set(at.x, at.y, at.z);
    model.add(jet);
    const core = new T.Mesh(exhaust,hot); // the hot heart of the flame
    core.scale.set(.5,.62,.6);
    core.position.set(0,.6,.34);
    jet.add(core);
    return jet;
  });
  function thrust(power, seam) {
    const color = seam || pet.light;
    if (!colors.has(color)) colors.set(color, new T.MeshBasicMaterial({color}));
    jets.forEach((jet, i) => {
      jet.material = colors.get(color);
      const long = power*.5;
      jet.scale.set(.085, .085, Math.max(.001,long));
      jet.position.z = nozzles[i].z + .03 - long*.8;
    });
  }
  thrust(0);
  const eyes = model.getObjectByName("eyes"), star = model.getObjectByName("star");
  const height = eyes.position.z;
  return {
    model, thrust,
    /** 1 is open, 0 is shut. x and y, from -1 to 1, are where it looks. */
    look(open, x = 0, y = 0) {
      eyes.scale.z = Math.max(.08, open);
      eyes.position.set(-x*.09, eyes.position.y, height + y*.07);
    },
    turnStar(angle) { star.rotation.y = angle; },
  };
}
