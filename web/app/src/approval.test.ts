import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { b64url, challengeOf, fromB64url, split } from "./approval";

test("the passkey signs Arca's namespace and the statement", async () => {
  const want = createHash("sha256").update('arca-kernel-approval/v1\narca-kernel-approve\n{"a":1}').digest("hex");
  expect(Buffer.from(await challengeOf('{"a":1}')).toString("hex")).toBe(want);
});
test("bytes survive the web's base64", () => {
  const bytes = Uint8Array.from([251, 255, 0, 62, 63]);
  expect(b64url(bytes.buffer)).toBe(Buffer.from(bytes).toString("base64url"));
  expect([...fromB64url(b64url(bytes.buffer))]).toEqual([...bytes]);
});
test("digests and long sentences do not crowd the card", () => {
  const { short, long } = split([{ label: "Name", value: "web" }, { label: "Digest", value: "ab".repeat(16) }, { label: "Effect", value: "x ".repeat(40) }]);
  expect([short.map((d) => d.label), long.map((d) => d.label)]).toEqual([["Name"], ["Digest", "Effect"]]);
});
