/** Builds the chat and canvas into web/matrix/dist, plus the instructions that teach copilots to use them. */
import { $ } from "bun";
import { createHash } from "node:crypto";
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
fs.writeFileSync(`${next}/face.html`, await faceFrame());
fs.rmSync(out, { recursive: true, force: true });
fs.renameSync(next, out);
console.log(`built ${out}`);

/** The one document every thing is drawn in (src/face/frame.ts), whole in one file: it may load nothing. */
async function faceFrame() {
  const bundle = async (entry, define = {}) => {
    const made = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', ...define } });
    if (!made.success) throw new AggregateError(made.logs, `${entry} failed`);
    return (await made.outputs[0].text()).trim();
  };
  const script = (await bundle("src/face/frame.ts", { WORKER: JSON.stringify(await bundle("src/face/worker.ts")) })).replaceAll("</", "<\\/");
  const font = fs.readFileSync("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2").toString("base64");
  const style = `@font-face{font-family:"DM Sans";font-weight:100 1000;src:url(data:font/woff2;base64,${font}) format("woff2")}\n${fs.readFileSync("src/face/frame.css", "utf8")}`;
  const only = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
  const policy = `default-src 'none'; script-src ${only(script)}; worker-src blob:; style-src ${only(style)}; img-src data:; font-src data:; frame-src 'self'; form-action 'none'; base-uri 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>A thing</title><style>${style}</style></head><body><script>${script}</script></body></html>\n`;
}
