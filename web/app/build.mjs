/** Builds the chat and canvas into web/matrix/dist, plus the instructions that teach copilots to use them. */
import { $ } from "bun";
import fs from "node:fs";
import path from "node:path";
import { canvasPrompt, previewPrompt } from "./src/catalog.ts";

process.chdir(import.meta.dir);
const out = path.resolve("../matrix/dist");
const next = `${out}.next`;
fs.rmSync(next, { recursive: true, force: true });
const built = await Bun.build({
  entrypoints: ["src/main.tsx"],
  outdir: next,
  naming: { entry: "chat.[ext]", chunk: "chunk-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  target: "browser",
  splitting: true,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!built.success) throw new AggregateError(built.logs, "build failed");
await $`bunx tailwindcss -i src/app.css -o ${next}/chat.css --minify`.quiet();
// The whole page asks for "DM Sans"; the package calls itself "DM Sans Variable".
fs.writeFileSync(`${next}/chat.css`, fs.readFileSync(`${next}/chat.css`, "utf8").replaceAll("DM Sans Variable", "DM Sans"));
fs.cpSync("node_modules/@fontsource-variable/dm-sans/files", `${next}/files`, { recursive: true, filter: (f) => !f.includes(".") || /latin(-ext)?-wght/.test(f) });
fs.writeFileSync(`${next}/canvas-prompt.md`, canvasPrompt());
fs.writeFileSync(`${next}/preview-prompt.md`, previewPrompt());
fs.rmSync(out, { recursive: true, force: true });
fs.renameSync(next, out);
console.log(`built ${out}`);
