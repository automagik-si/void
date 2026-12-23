/**
 * The commands a Claude Code session on this computer has asked for and not run yet, from its own record: it writes one down before it
 * asks. A terminal shows only the end of a command that is taller than itself, and `hc` then says none of it.
 */
import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";

const TAIL = 512 * 1024, DAY = 86_400_000;

/** [{ id, command, description, helper }]: `helper` when one of its subagents asks. Newest records only, and of each the end. */
export async function askedFor(claudeDir, session) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(session ?? "")) return [];
  const root = path.join(claudeDir, "projects"), out = [];
  for (const project of await readdir(root).catch(() => [])) {
    const helpers = path.join(root, project, session, "subagents");
    const files = [[path.join(root, project, `${session}.jsonl`), false], ...(await readdir(helpers).catch(() => [])).filter((f) => f.endsWith(".jsonl")).map((f) => [path.join(helpers, f), true])];
    for (const [file, helper] of files) {
      const s = await stat(file).catch(() => null);
      if (!s || Date.now() - s.mtimeMs > DAY) continue;
      const from = Math.max(0, s.size - TAIL), bytes = Buffer.alloc(s.size - from), f = await open(file);
      try { await f.read(bytes, 0, bytes.length, from); } finally { await f.close(); }
      const asked = new Map();
      for (const line of bytes.toString("utf8").split("\n")) {
        if (!/"tool_(use|result)"/.test(line)) continue;
        let content;
        try { content = JSON.parse(line).message?.content; } catch { continue; } // the first one is cut in two
        for (const b of Array.isArray(content) ? content : []) {
          if (b.type === "tool_result") asked.delete(b.tool_use_id);
          if (b.type === "tool_use" && b.name === "Bash" && typeof b.input?.command === "string") asked.set(b.id, { id: b.id, command: b.input.command, description: b.input.description ?? "", helper });
        }
      }
      out.push(...asked.values());
    }
  }
  return out;
}
