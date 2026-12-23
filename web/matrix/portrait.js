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

/** The pet of this profile as a data: address. */
export function portrait(key) {
  if (made.has(key)) return made.get(key);
  if (!studio) {
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.setSize(SIZE, SIZE, false);
    const scene = new T.Scene();
    lightFleet(scene);
    studio = { renderer, scene };
  }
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
