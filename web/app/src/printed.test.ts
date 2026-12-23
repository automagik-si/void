import { expect, test } from "bun:test";
import type { Entry } from "./agent-log";
import type { Agent } from "./crew";
import { printed } from "./printed";

const agent = (state: string, doing = "") => ({ id: "a", title: "A", state, doing }) as unknown as Agent;
const lines = (entries: Partial<Entry>[], cols = 60, who?: Agent) => printed({ entries: entries.map((e, n) => ({ n, at: "", kind: "say", text: "", ...e }) as Entry), waiting: [] }, who, cols).map((i) => i.text);
const plain = (text = "") => text.replace(/\x1b\[[\d;]*m/g, "").trimEnd();

test("it reads as Claude Code prints it", () => {
  expect(lines([
    { kind: "heard", text: "Paint the door" },
    { text: "I look at **the door** first." },
    { kind: "tool", tool: "Bash", text: "Looks for the door", command: "ls doors", failed: false, out: ["front", "back", "side"], more: 4 },
    { kind: "tool", tool: "Read", text: "door.txt", failed: false, out: ["a", "b", "c"], more: 97 },
    { kind: "tool", tool: "Bash", text: "Paints", command: "paint", failed: true, out: ["no paint"], more: 0 },
    { kind: "tool", tool: "Bash", text: "Waits", command: "wait" },
  ], 60, agent("working", "Waits")).map(plain)).toEqual([
    "> Paint the door",
    "● I look at the door first.",
    "● Bash(ls doors)\r\n  ⎿  front\r\n     back\r\n     side\r\n     … +4 lines",
    "● Read(door.txt)\r\n  ⎿  Read 100 lines",
    "● Bash(paint)\r\n  ⎿  no paint",
    "● Bash(wait)\r\n  ⎿  Running…",
    "✻ Waits…",
  ]);
  expect(lines([], 60, agent("done")).map(plain)).toEqual(["✻ Finished"]);
});

test("long lines break at words and go in as far as the first", () => {
  const [text] = lines([{ text: "one two three four five six" }], 16);
  expect(plain(text)).toBe("● one two three \r\n  four five six");
  expect(plain(lines([{ text: "x".repeat(30) }], 16)[0])).toBe(`● ${"x".repeat(13)}\r\n  ${"x".repeat(13)}\r\n  xxxx`);
});

test("nothing an agent wrote or a command gave back steers the terminal", () => {
  const steer = "\x1b[2J\x1b]0;title\x07\x1bc\x9b2J\r\x08";
  const all = lines([{ text: `a${steer}b` }, { kind: "heard", text: `a${steer}b` }, { kind: "tool", tool: `T${steer}`, text: "", command: `a${steer}b`, failed: false, out: [`a${steer}b`], more: 0 }]).join("");
  expect(all.replace(/\x1b\[[\d;]*m/g, "").replace(/\r\n/g, "")).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
});
