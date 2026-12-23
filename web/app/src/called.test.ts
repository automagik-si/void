import { expect, test } from "bun:test";
import { callsIn } from "./called";

const all = [["Arca"], ["Arca lead", "arca-lead"], ["José"], ["Jos"], ["Sign-in"], ["Sign"]].map((names) => ({ names }));
const said = (text: string) => callsIn(text, all).map((c) => [text.slice(c.at, c.end), c.who.map((w) => w.names[0]).join()]);

test("@ and a name calls, the longest name that fits, wherever it stands", () => {
  expect(said("@Arca lead, ask @josé and @sign-in.")).toEqual([["@Arca lead", "Arca lead"], ["@josé", "José"], ["@sign-in", "Sign-in"]]);
  expect(said("(@ARCA) and @arca-lead")).toEqual([["@ARCA", "Arca"], ["@arca-lead", "Arca lead"]]);
});
test("what only looks like it calls nobody", () => {
  for (const text of ["Arca lead", "me@arca.example", "@@Arca", "@ Arca", "@arcade", "@arca-leader", "@Sign-up", "@nobody", "@"]) expect(said(text)).toEqual([]);
});
test("two with one name are both called", () => {
  expect(callsIn("@Builder go", [{ names: ["Builder"] }, { names: ["Builder"] }])[0]!.who).toHaveLength(2);
});
