import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../update.js", import.meta.url), "utf8"), { window });
const { newer, signs, lineOf } = window.VoidUpdateCore, plain = (value) => JSON.parse(JSON.stringify(value));

test("a version is newer by its numbers, not by its letters", () => {
  assert.deepEqual([newer("0.1.123", "0.1.122"), newer("0.1.100", "0.1.99"), newer("0.2.1", "0.1.300"), newer("0.1.122", "0.1.122"), newer("0.1.121", "0.1.122")], [true, true, true, false, false]);
});

test("only the signs that differ turn, also when the number gets longer", () => {
  const turning = (from, to) => plain(signs(from, to)).map((s, i) => [i, s.was, s.now]).filter(([, was, now]) => was !== now);
  assert.deepEqual(turning("v0.1.122", "v0.1.123"), [[7, "2", "3"]]);
  assert.deepEqual(turning("v0.1.129", "v0.1.130"), [[6, "2", "3"], [7, "9", "0"]]);
  assert.equal(plain(signs("v0.1.99", "v0.1.100")).map((s) => s.now).join(""), "v0.1.100");
});

test("the line says the newest, and how many more came with it", () => {
  const now = { version: "0.1.123", changes: [{ version: "0.1.123", words: "Ships fly home" }, { version: "0.1.122", words: "Words stay" }] };
  assert.equal(lineOf(now, "0.1.122"), "Ships fly home");
  assert.equal(lineOf(now, "0.1.115"), "Ships fly home · and 7 more", "more than the server names");
  assert.equal(lineOf({ version: "0.1.0" }, "0.1.0"), "", "a copy without its history");
});
