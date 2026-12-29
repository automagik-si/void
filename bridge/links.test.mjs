/** What a message to the owner may link to: only what is there, and nothing in the address that tells what it is. `bun bridge/links.test.mjs` */
import assert from "node:assert/strict";
import { isPlace, placeOf } from "../web/app/src/address.ts";
import { createLinks } from "./links.mjs";

const OUT = "https://void.example:8443";
const make = (more = {}) => createLinks({
  origin: OUT, card: (id) => (["fix-login", "thing:fix-login"].includes(id) ? "fix-login" : null), agents: async () => [{ id: "a1b2", title: "Paint the fence" }, { id: "harbour-lead", title: "Harbour lead" }],
  terminal: (address) => ["t9", "ryzen/t52w"].includes(address), waits: (address) => ({ "": "question", "ryzen/t52w": placeOf("question", "ryzen/t52w") })[address ?? ""] ?? null, ...more,
});
const { to, at } = make(), link = async (about) => (await to(about)).link;

assert.equal(await link("fix-login"), `${OUT}/matrix?at=${placeOf("card", "fix-login")}`);
assert.equal(await link("thing:fix-login"), await link("fix-login"), "a card and what stands on it are one place");
assert.equal(await link("harbour-lead"), `${OUT}/matrix?at=${placeOf("talk", "harbour-lead")}`);
assert.equal(await link("question"), `${OUT}/matrix?at=question`);
assert.equal(await link("talk"), `${OUT}/matrix?at=talk`);
assert.equal(await link("terminal"), `${OUT}/matrix?at=terminal`);
assert.equal(await link("ryzen/t52w"), `${OUT}/matrix?at=${placeOf("question", "ryzen/t52w")}`, "a terminal that asks something leads to the question");
assert.equal(await link("t9"), `${OUT}/matrix?at=${placeOf("terminal", "t9")}`);
for (const about of ["fix-login", "harbour-lead", "t9"]) assert.ok(!(await link(about)).includes(about) && isPlace(new URL(await link(about)).searchParams.get("at")), "no name in it");
for (const no of ["fix-logout", "t8", "", " ", null, 7, {}, "https://evil.example", "//evil.example", "__proto__"]) { const r = await to(no); assert.deepEqual([r.ok, r.error, r.link], [false, "no_such_place", undefined], String(no)); }
assert.deepEqual([(await make({ waits: () => null }).to("question")).error], ["nothing_waits"]);
// A card that asks something says what, so that the answer finds the very same question. Nothing else does.
const asking = make({ asks: (id) => ({ "fix-login": { id: "q_1", text: "Now?", options: ["Yes"] } })[id] ?? null });
assert.deepEqual([(await asking.to("thing:fix-login")).asks, (await asking.to("harbour-lead")).asks, (await to("fix-login")).asks], [{ card: "fix-login", id: "q_1", text: "Now?" }, undefined, undefined]);
// With no address outside this computer there is no link, and that is said. What does not exist is refused all the same.
const home = make({ origin: "" });
assert.deepEqual([(await home.to("fix-login")).link, (await home.to("nope")).ok, home.at("question")], ["", false, ""]);
assert.equal(at("question"), `${OUT}/matrix?at=question`);
console.log("links.test.mjs: passed");
