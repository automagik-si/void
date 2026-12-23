import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { T, RoundedBoxGeometry, mergeGeometries } from "./pet-stub.mjs";
import { PETS, petOf } from "../pets.js";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
/** A module of the page as a function of what it imports. */
const module = (file, names, out) => new Function(...names,
  `${read(file).replace(/^import .*$/gm, "").replace(/^export /gm, "")}; return { ${out} };`);
const { buildShip } = module("ships.js", ["T", "RoundedBoxGeometry", "mergeGeometries", "petOf"], "buildShip")(T, RoundedBoxGeometry, mergeGeometries, petOf);

const image = (src) => ({ tagName: "IMG", src, getAttribute() { return this.src; }, querySelectorAll: () => [] });

test("a picture that names a pet gets its drawing, now and when it appears later", () => {
  let tell;
  const Observer = class { constructor(f) { tell = f; } observe() {} };
  const { dressPictures } = module("portrait.js", ["T", "MutationObserver"], "dressPictures")(T, Observer);
  const there = image("/matrix/ships/codex.png"), other = image("/ds/photo.png");
  const root = { querySelectorAll: () => [there, other] };
  dressPictures(root, (key) => `data:${key}`);
  assert.deepEqual([there.src, other.src], ["data:codex", "/ds/photo.png"]);
  const card = image("/matrix/ships/violet.png");
  tell([{ type: "childList", addedNodes: [{ querySelectorAll: () => [card] }, { nodeType: 3 }] }]);
  assert.equal(card.src, "data:violet");
  card.src = "/matrix/ships/claude.png";
  tell([{ type: "attributes", target: card }]);
  assert.equal(card.src, "data:claude");
});

test("the still picture is the flying pet on its feet, without its flames, drawn once", () => {
  const drawn = [];
  class Scene { constructor() { this.children = []; } add(c) { this.children.push(c); } remove(c) { this.children = this.children.filter((k) => k !== c); } }
  class Renderer {
    domElement = { toDataURL: () => `data:picture-${drawn.length}` };
    setSize() {}
    render(scene) { drawn.push(scene.children.at(-1)); }
  }
  const still = {
    ...T, Scene, WebGLRenderer: Renderer,
    OrthographicCamera: class { position = new T.Vector3(); },
    Box3: class { setFromObject() { return this; } getCenter(v) { return v; } getSize(v) { return v.set(4, 2, 1); } },
  };
  const { portrait } = module("portrait.js", ["T", "buildShip", "lightFleet", "lay"], "portrait")(still, buildShip, () => {}, "lay");
  assert.equal(portrait("claude"), "data:picture-1");
  assert.equal(portrait("claude"), "data:picture-1");
  assert.equal(drawn.length, 1);
  assert.equal(drawn[0].stood, "lay");
  assert.deepEqual(drawn[0].children.filter((c) => c.visible).map((c) => c.name), ["hull", "eyes", "star"]);
});

test("the sky draws the pets to choose from and the ones of whoever is flying", () => {
  const scene = [];
  const sky = {
    ...T,
    Scene: class { add(m) { scene.push(m); } remove(m) { scene.splice(scene.indexOf(m), 1); } },
    WebGLRenderer: class { setPixelRatio() {} setSize() {} render() {} },
    OrthographicCamera: class { position = {}; updateProjectionMatrix() {} },
  };
  const classes = new Set(), window = {};
  const document = { getElementById: () => ({ addEventListener() {} }), body: { classList: { add: (c) => classes.add(c) } } };
  module("stage.js", ["T", "lightFleet", "buildShip", "dressPictures", "window", "document", "innerWidth", "innerHeight", "devicePixelRatio", "addEventListener"], "")(
    sky, () => {}, buildShip, () => {}, window, document, 1200, 800, 1, () => {});
  assert.ok(classes.has("has-fleet"));
  window.VoidFleet.setHangar({ mode: "select" });
  window.VoidFleet.draw(new Map(), {});
  assert.deepEqual(Object.keys(window.VoidHangarScreen), ["alex", "antigravity", "claude", "codex"]);
  assert.equal(scene.length, 4);
  window.VoidFleet.setHangar({ mode: "off" });
  const rp = { el: { dataset: { profile: "codex" } }, visible: true, power: 1, sx: 1, sy: 1, layer: 1, scale: 30, pitch: 0, yaw: 0, roll: 0 };
  window.VoidFleet.draw(new Map([["a", rp]]), {});
  assert.equal(scene.length, 5);
  window.VoidFleet.draw(new Map(), {});
  assert.equal(scene.length, 4);
});

test("each actor's colour is a colour of its pet", () => {
  const window = {};
  runInNewContext(read("actors.js"), { window, matchMedia: () => ({ matches: false }) });
  assert.deepEqual(Object.keys(window.VoidClay.profiles).sort(), Object.keys(PETS).sort());
  for (const [key, { color }] of Object.entries(window.VoidClay.profiles)) {
    assert.ok(PETS[key].pieces.some((p) => p.blocks.some(([tint]) => tint === color)), key);
  }
});

test("the pages load only scripts that are there", () => {
  for (const page of ["index.html", "signin.html"]) {
    for (const [, file] of read(page).matchAll(/(?:src="|from ")\/matrix\/(?!dist\/|ships\/)([\w./-]+)"/g)) {
      assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${page} asks for ${file}`);
    }
  }
});
