/**
 * Every machine of the person's Arca, side by side: each kernel measures its own machine and the virtual machines on it.
 * Read often while somebody looks, now and then otherwise. It only reads, with the viewer tokens of plugins/arca-fleet.
 */
import fs from "node:fs";
import os from "node:os";
import { callArcaSocket, discoverArcaNodes } from "../plugins/arca-fleet/plugin.mjs";

const EVERY_MS = 5000;
const IDLE_MS = 60_000;
const LOOKING_MS = 15_000; // a page asks every few seconds: after this long nobody is looking
const KEEP_MS = 30 * 60_000;
const GB = 1024 ** 3;

const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const round = (n, digits = 1) => (num(n) === null ? null : Number(n.toFixed(digits)));

/** What one kernel says, in the words of the page. What it cannot measure is null, never zero. */
export function machineOf(id, name, m) {
  const boxes = (m.instanceCpu?.instances || []).map((b) => ({ name: String(b.name), project: String(b.project || ""), busy: round(b.busyThreads, 2) }));
  const threads = num(m.cpu?.threads);
  const inBoxes = boxes.some((b) => b.busy !== null) ? boxes.reduce((a, b) => a + (b.busy || 0), 0) : null;
  const whole = num(m.cpu?.usedPct);
  const total = num(m.memory?.totalBytes), used = num(m.memory?.usedBytes);
  const out = {
    id, name, ok: true,
    // Some machines only tell what their virtual machines use: then it is at least that much.
    cpu: { percent: round(whole ?? (inBoxes !== null && threads ? Math.min(100, (100 * inBoxes) / threads) : null)), at_least: whole === null, threads, temp: round(m.cpuTempC, 0), waiting: num(m.psi?.cpuSomeAvg10) },
    memory: { used, total, percent: total && used !== null ? round((100 * used) / total) : null },
    network: m.network ? { down: num(m.network.rxBytesPerSec), up: num(m.network.txBytesPerSec) } : null,
    watts: round(m.power?.measuredPowerW, 0),
    pools: (m.pools || []).filter((p) => p.totalBytes > 0).map((p) => ({ name: String(p.name), free: p.freeBytes, total: p.totalBytes, percent: Math.round((100 * p.usedBytes) / p.totalBytes) })),
    boxes, stopped: (m.projects || []).reduce((a, p) => a + Math.max(0, p.total - p.running), 0),
  };
  out.problems = problemsOf(out);
  return out;
}

/** What needs a person, in a few words, worst first. */
export function problemsOf(m) {
  const out = [];
  for (const p of m.pools) if (p.percent >= 85) out.push({ level: p.percent >= 95 ? "critical" : "warning", text: `storage ${p.percent}% full`, detail: `${Math.round(p.free / GB)} GB left in ${p.name}` });
  if (m.memory.percent >= 90) out.push({ level: m.memory.percent >= 96 ? "critical" : "warning", text: `memory ${Math.round(m.memory.percent)}% full`, detail: `${Math.round((m.memory.total - m.memory.used) / GB)} GB left` });
  if (m.cpu.temp >= 92) out.push({ level: "warning", text: `${m.cpu.temp} °C`, detail: "The processor is close to its limit" });
  if (m.cpu.waiting >= 40) out.push({ level: "warning", text: "overloaded", detail: `Work waited for the processor ${Math.round(m.cpu.waiting)}% of the time` });
  return out.sort((a, b) => (a.level === "critical" ? 0 : 1) - (b.level === "critical" ? 0 : 1));
}

export function createFleetWatch({ nodes = discoverArcaNodes, call = callArcaSocket, secret = (f) => fs.readFileSync(f, "utf8").trim(), now = Date.now, env = process.env, auto = true } = {}) {
  const machines = new Map(), history = new Map();
  let asked = 0, readAt = 0, reading = null;

  async function read() {
    readAt = now();
    const found = nodes();
    const answers = await Promise.all(found.map(async (n) => {
      const name = n.id === "local" ? os.hostname() : n.label;
      try {
        const answer = await call(n.socket, secret(n.tokenFile), "node_metrics", {}, 8000);
        const latest = answer.structuredContent?.latest;
        if (!latest) throw new Error("no measurements");
        return { ...machineOf(n.id, name, latest), here: n.id === "local" };
      } catch {
        return { id: n.id, name, ok: false, here: n.id === "local" }; // why stays in Arca: it may hold addresses
      }
    }));
    // A second kernel on this same computer measures the same machine.
    const here = answers.find((m) => m.here && m.ok);
    const twin = (m) => here && m !== here && m.ok && m.memory.total === here.memory.total && m.cpu.threads === here.cpu.threads;
    const t = now();
    machines.clear();
    for (const m of answers) {
      if (twin(m)) continue;
      machines.set(m.id, m);
      if (!m.ok) continue;
      const past = (history.get(m.id) || []).filter((h) => t - h.t < KEEP_MS);
      past.push({ t, cpu: m.cpu.percent, memory: m.memory.percent });
      history.set(m.id, past);
    }
  }
  const refresh = () => (reading ||= read().catch((err) => console.error(`[fleet-watch] ${err.message}`)).finally(() => { reading = null; }));
  const tick = () => { if (now() - readAt >= (now() - asked < LOOKING_MS ? EVERY_MS : IDLE_MS) - 200) void refresh(); };

  async function snapshot(since = 0) {
    asked = now();
    if (!readAt || now() - readAt > EVERY_MS * 2) await refresh();
    return {
      ok: true, every: EVERY_MS, at: readAt,
      machines: [...machines.values()].map((m) => ({ ...m, history: (history.get(m.id) || []).filter((h) => h.t > since) })),
    };
  }

  let timer = null;
  if (auto && env.ARCA_VOID_DISABLE_WATCH !== "1") { timer = setInterval(tick, 1000); timer.unref?.(); }
  return {
    refresh, snapshot, close: () => clearInterval(timer),
    /** GET /api/fleet. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/fleet" || req.method !== "GET") return null;
      return Response.json(await snapshot(Number(url.searchParams.get("since")) || 0), { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    },
  };
}
