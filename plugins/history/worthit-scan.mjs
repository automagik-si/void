/**
 * Runs worthit's own reading and pricing from its source and prints what Void needs of it: `node worthit-scan.mjs <source> <days>`,
 * with WORTHIT_HOME a folder of Void's. It reads local files only: no other machine, no git, no model. Its collector needs no
 * package, so nothing is installed. The names it uses are not public, which is why Void runs one commit that it was tested with (worthit.json).
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

const [, , source, days] = process.argv;
if (!process.env.WORTHIT_HOME) throw new Error("WORTHIT_HOME is not set"); // never the person's own ~/.worthit
const { scan, analyse, buildData } = await import(pathToFileURL(path.join(source, "src/collect.mjs")).href);
const cfg = { days: Number(days), hosts: [], git: false };
const info = await scan(cfg, () => {}), report = await analyse(info.runDir), data = buildData(report, null, cfg, info);
process.stdout.write(JSON.stringify({ since: report.history_since, activity: report.project_activity, plans: data.plans, waste: data.waste, prices: report.prices.plan_usd_per_week }));
