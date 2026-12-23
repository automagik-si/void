/** The page of Void with one card for a made-up helper, whose work the real crew reads, and one for a made-up terminal. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "../../../bridge/canvas.mjs";
import { createCrew } from "../../../bridge/crew.mjs";
import { createThings } from "../../../bridge/things.mjs";
import { openVoid } from "./void.mjs";
import { createWorld } from "./world.mjs";

export async function openHelper(more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-helper-")), subs = path.join(dir, "projects/-made-up/s1/subagents"), file = path.join(subs, "agent-a1.jsonl");
  fs.mkdirSync(subs, { recursive: true });
  fs.writeFileSync(path.join(subs, "agent-a1.meta.json"), JSON.stringify({ description: "Paint the door" }));
  let page, calls = 0;
  const add = (record) => fs.appendFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), ...record })}\n`);
  const writes = (content, stop_reason = "tool_use") => add({ type: "assistant", message: { model: "claude-sonnet-5-6", stop_reason, content } });
  const helper = {
    says: (text, end) => writes([{ type: "text", text }], end && "end_turn"),
    hears: (text) => add({ type: "user", origin: { kind: "coordinator" }, message: { content: text } }),
    /** Begins a command, and gives what ends it. */
    runs(command, name = "Bash") {
      const id = `u${++calls}`;
      writes([{ type: "tool_use", id, name, input: name === "Bash" ? { command } : { file_path: command } }]);
      return (content, is_error = false) => add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
    },
  };
  helper.hears("Paint the front door blue.");
  const tell = (e) => page?.push(e), human = { id: "ada", role: "owner", name: "Ada" };
  const canvas = createCanvas({ stateDir: dir, onEvent: tell, author: () => ({ id: "claude", name: "Claude" }) });
  const crew = createCrew({ session: () => "s1", claudeDir: dir, onEvent: () => tell({ type: "crew" }) });
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: tell, canvas, onAnswer: async () => ({ ok: true }) });
  await things.define({ kind: "task", actions: ["answer"] });
  const put = (id, data, place) => things.tool("thing_put", { id, kind: "task", data: { state: "now", ...data }, place }, "copilot");
  await put("door", { title: "A blue front door", agent: "a1", results: [{ text: "The door is blue", state: "open" }] }, { x: 0, y: 0, w: 440 });
  await put("shed", { title: "A tidy shed", agent: "t7" }, { x: 480, y: 0, w: 440 });
  page = await openVoid({ terminal: true, ...more, answer: async (url, req) => (await crew.handleHttp(req, url, { human })) || (await canvas.handleHttp(req, url, { human })) || (await things.handleHttp(req, url, { human })) || more.answer?.(url, req) });
  const { close } = page;
  return { ...page, helper, close: () => { close(); crew.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
