import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { T, RoundedBoxGeometry, mergeGeometries, describe } from "./pet-stub.mjs";
import { PETS, claudeIn, petOf } from "../pets.js";

/** ships.js as the page runs it, with the stand-in instead of three.js. */
const source = readFileSync(new URL("../ships.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace(/^export /gm, "");
const { buildShip } = new Function("T", "RoundedBoxGeometry", "mergeGeometries", "petOf", `${source}; return { buildShip };`)(T, RoundedBoxGeometry, mergeGeometries, petOf);

test("Claude's pet is built exactly as before it became data", () => {
  const ship = buildShip("claude");
  const states = [describe(ship.model)];
  ship.thrust(.7); ship.look(.4, 1, -1); ship.turnStar(2); states.push(describe(ship.model));
  ship.thrust(1.3, "#000000"); states.push(describe(ship.model));
  // Recorded from the code that sculpted it by hand. Change it only if Claude is meant to look different.
  assert.equal(createHash("sha256").update(JSON.stringify(states)).digest("hex"), "e7e0b2b6c623576044954e92b780672b461fb0388fc0bd668a3f7ec62bc35cde");
});

test("every pet is a list of blocks with eyes, something that turns on its head, and thrusters", () => {
  for (const [key, pet] of Object.entries(PETS)) {
    assert.deepEqual(pet.pieces.map((p) => p.name), ["hull", "eyes", "star"], key);
    assert.ok(pet.jets.length >= 2, key);
    for (const { blocks } of pet.pieces) for (const [tint, xyz, size, options = {}] of blocks) {
      assert.match(tint, /^#[0-9a-f]{6}$/i, key);
      assert.equal(xyz.length + size.length, 6, key);
      assert.ok(Object.keys(options).every((o) => ["r", "turn", "glow", "shape"].includes(o)), key);
    }
    const ship = buildShip(key);
    ship.thrust(1); ship.look(0); ship.turnStar(1);
    assert.equal(ship.model.children.length, 3 + pet.jets.length, key);
  }
});

test("Alex, Antigravity and Codex have pets of their own, in their colours", () => {
  const colors = (key) => new Set(petOf(key).pieces.flatMap((p) => p.blocks.map(([tint]) => tint)));
  for (const [id, key, color] of [["alex", "human", "#24D7B2"], ["antigravity", "violet", "#AC8AFF"], ["codex", "codex", "#438EFF"]]) {
    assert.equal(petOf(id), PETS[key]);
    assert.ok(colors(id).has(color), id);
    assert.notDeepEqual(PETS[key].pieces[0], PETS.claude.pieces[0], id);
  }
  assert.equal(petOf("somebody else"), PETS.human);
});

test("an agent's Claude has another colour and nothing else that is different", () => {
  const blue = claudeIn("#35AEEF"), shape = (pet) => pet.pieces.map((p) => [p.name, p.at, p.blocks.map(([, ...block]) => block)]);
  const tints = (pet) => new Set(pet.pieces.flatMap((p) => p.blocks.map(([tint]) => tint)));
  assert.deepEqual(shape(blue), shape(PETS.claude));
  assert.ok(tints(blue).has("#35AEEF") && !tints(blue).has("#D97757") && tints(PETS.claude).has("#D97757"), "the clay stays the copilot's");
  assert.equal(claudeIn("#35AEEF"), blue);
  assert.equal(petOf(blue), blue);
});
