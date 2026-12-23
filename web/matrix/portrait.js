/**
 * The still picture of a pet, standing and facing you, drawn by the same renderer as the flying one.
 *
 * Pages name a pet by the address /matrix/ships/<profile>.png (purposes.js, matrix.js). No such file exists: any
 * image that asks for one is given the drawing instead. Without 3D there is no drawing and the image stays hidden.
 */
import * as T from "three";
import { buildShip, lightFleet, lay } from "./ships.js";

const SIZE = 256;
const NAME = /^\/matrix\/ships\/([a-z]+)\.png$/;
const made = new Map();
let studio;

function open() {
  if (studio) return studio;
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.setSize(SIZE, SIZE, false);
  const scene = new T.Scene();
  lightFleet(scene);
  return (studio = { renderer, scene });
}

/** The pet of this profile as a data: address. */
export function portrait(key) {
  if (made.has(key)) return made.get(key);
  open();
  const { model } = buildShip(key);
  for (const part of model.children) if (!part.name) part.visible = false; // the pieces have names, the flames do not
  model.quaternion.setFromRotationMatrix(lay); // back on its feet
  const box = new T.Box3().setFromObject(model);
  const middle = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
  const half = Math.max(size.x, size.y) * .535;
  const camera = new T.OrthographicCamera(-half, half, half, -half, .1, 100);
  camera.position.set(middle.x, middle.y, 20);
  studio.scene.add(model);
  studio.renderer.render(studio.scene, camera);
  made.set(key, studio.renderer.domElement.toDataURL());
  studio.scene.remove(model);
  return made.get(key);
}

/**
 * A small ship from several sides, for who moves many of them (fleet.js): one picture per turn, beside each other, each
 * `side` px large. The upper row rests, the lower one burns. Its star has a colour of its own.
 */
export function poses(key, light, turns, side) {
  const { renderer, scene } = open();
  const { model, thrust } = buildShip(key);
  const star = model.getObjectByName("star"), own = new T.MeshBasicMaterial({ color: light });
  star.scale.setScalar(1.55);
  star.traverse((part) => { if (part.isMesh) part.material = own; });
  const camera = new T.OrthographicCamera(-POSE.half, POSE.half, POSE.up + POSE.half, POSE.up - POSE.half, .1, 100);
  camera.position.z = 20;
  const sheet = document.createElement("canvas");
  Object.assign(sheet, { width: side * turns.length, height: side * 2 });
  const pen = sheet.getContext("2d");
  pen.imageSmoothingQuality = "high";
  scene.add(model);
  turns.forEach((turn, i) => [0, 1.5].forEach((power, row) => {
    model.quaternion.setFromRotationMatrix(lay).premultiply(new T.Quaternion().setFromEuler(new T.Euler(.16, turn, 0)));
    thrust(power, light);
    renderer.render(scene, camera);
    pen.drawImage(renderer.domElement, i * side, row * side, side, side);
  }));
  scene.remove(model);
  own.dispose();
  return sheet;
}
/** What a pose shows, in the units of the pets: `half` a side, around a point `up` from the middle of its body. */
export const POSE = { half: 2.2, up: .25 };

/** Gives every image under `root` that names a pet its drawing, now and as they appear. */
export function dressPictures(root, draw = portrait) {
  const dress = (img) => {
    const key = img.getAttribute("src")?.match(NAME)?.[1];
    if (key) img.src = draw(key);
  };
  const all = (node) => {
    if (node.tagName === "IMG") dress(node);
    node.querySelectorAll?.("img").forEach(dress);
  };
  new MutationObserver((records) => {
    for (const r of records) if (r.type === "attributes") dress(r.target); else r.addedNodes.forEach(all);
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  all(root);
}
