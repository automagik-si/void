/**
 * What the computer that runs Void is doing: processor, memory, graphics, drives, network, programs, and what is wrong.
 * The basics are read every few seconds and kept for half an hour, in memory only. What costs more (programs, disks,
 * services, agents) is read only while somebody is looking. Nothing here changes the computer.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

const EVERY_MS = 3000;
const KEEP = 600; // half an hour of readings
const SLOW_MS = 20_000;
const LOOKING_MS = 15_000; // a page asks every few seconds: after this long nobody is looking
const GB = 1024 ** 3;
const DISK_TYPES = new Set(["ext4", "xfs", "btrfs", "zfs", "f2fs"]);
const RUNNERS = /^(node|bun|deno|python[\d.]*|MainThread|sh|bash|ruby|java)$/;

const text = (file) => { try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; } };
const number = (file) => { const t = text(file); return t && Number.isFinite(Number(t)) ? Number(t) : null; };
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const link = (file) => { try { return fs.readlinkSync(file); } catch { return ""; } };
const round = (n, digits = 1) => Number(n.toFixed(digits));

/** `idle` and `total` of all processors together, in clock ticks. */
export function cpuTimes(stat) {
  const n = (/^cpu\s+(.+)$/m.exec(stat)?.[1] || "").trim().split(/\s+/).map(Number);
  return { idle: (n[3] || 0) + (n[4] || 0), total: n.slice(0, 8).reduce((a, b) => a + b, 0) };
}

/** One line of /proc/<pid>/stat. The name is in brackets and may hold spaces and brackets itself. */
export function processOf(stat) {
  const open = stat.indexOf("("), close = stat.lastIndexOf(")");
  if (open < 0 || close < 0) return null;
  const f = stat.slice(close + 2).split(" ");
  return { name: stat.slice(open + 1, close), parent: Number(f[1]), ticks: Number(f[11]) + Number(f[12]), born: f[19], pages: Number(f[21]) };
}

/** The project a program works in, by its folder. */
export function projectOf(cwd) {
  return /\/(?:repos|var-tmp-arca)\/([^/]+)/.exec(cwd)?.[1] || null;
}

const gb = (n) => `${Math.round(n / GB)} GB`;

/** What a person should know about, worst first. Only what stays wrong for a while, not every peak. */
export function problemsOf({ cpu, memory, drives, failed, recent }) {
  const out = [];
  const add = (level, id, title, detail) => out.push({ level, id, title, detail });
  for (const drive of drives) {
    for (const f of drive.filesystems) {
      if (f.percent >= 90) add(f.percent >= 96 ? "critical" : "warning", `disk:${f.path}`, `${f.name}: ${f.percent}% full`, `${gb(f.free)} left of ${gb(f.total)}, on the ${drive.name} drive`);
    }
  }
  const last = recent.slice(-10), mean = (key) => (last.length >= 5 ? last.reduce((a, r) => a + (r[key] || 0), 0) / last.length : 0);
  const heat = mean("temp");
  if (heat >= 92) add(heat >= 98 ? "critical" : "warning", "heat", `The processor is at ${Math.round(heat)} °C`, "It slows itself down when it gets hotter");
  for (const drive of drives) {
    const busy = last.length >= 5 ? last.reduce((a, r) => a + (r.busy?.[drive.id] || 0), 0) / last.length : 0;
    if (busy >= 90) add("warning", `busy:${drive.id}`, `The ${drive.name} drive cannot keep up`, `Busy ${Math.round(busy)}% of the time`);
  }
  const free = memory.total ? (memory.total - memory.used) / memory.total : 1;
  if (free < 0.1) add(free < 0.05 ? "critical" : "warning", "memory", "Memory is almost full", `${gb(memory.total - memory.used)} left of ${gb(memory.total)}`);
  else if (memory.waiting >= 10) add("warning", "memory", "Programs are waiting for memory", `${Math.round(memory.waiting)}% of the last minute`);
  if (cpu.waiting >= 50) add("warning", "cpu", "More work than the processor can do", `Something waited for it ${Math.round(cpu.waiting)}% of the last 5 minutes`);
  if (failed.length > 2) add("warning", "services", `${failed.length} services stopped with an error`, failed.map((f) => f.name).join(", "));
  else for (const f of failed) add("warning", `service:${f.name}`, `${f.name} stopped with an error`, f.about);
  return out.sort((a, b) => (a.level === "critical" ? 0 : 1) - (b.level === "critical" ? 0 : 1));
}

const command = (cmd, args) => new Promise((done) => execFile(cmd, args, { timeout: 5000, maxBuffer: 8e6 }, (err, out) => done(err && !out ? "" : String(out))));

export function createServerWatch({ proc = "/proc", sys = "/sys", run = command, statfs = fs.promises.statfs, now = Date.now, env = process.env, auto = true } = {}) {
  const at = (...p) => path.join(proc, ...p), dev = (...p) => path.join(sys, ...p);
  const cores = Math.max(1, (text(at("stat")).match(/^cpu\d+/gm) || []).length);
  const cpuName = (/^model name\s*:\s*(.+)$/m.exec(text(at("cpuinfo")))?.[1] || "Processor").replace(/\s+(w\/|with|@).*$/, "").replace(/\((R|TM)\)/g, "");
  const gpu = list(dev("class/drm")).filter((c) => /^card\d+$/.test(c)).map((c) => dev("class/drm", c, "device")).find((d) => fs.existsSync(path.join(d, "gpu_busy_percent"))) || null;
  const gpuSensors = gpu && list(path.join(gpu, "hwmon"))[0] ? path.join(gpu, "hwmon", list(path.join(gpu, "hwmon"))[0]) : null;
  const cpuSensor = list(dev("class/hwmon")).map((h) => dev("class/hwmon", h)).find((h) => /^(k10temp|coretemp|zenpower)$/.test(text(path.join(h, "name"))));
  const wires = list(dev("class/net")).filter((n) => fs.existsSync(dev("class/net", n, "device")));
  const drives = list(dev("block")).filter((d) => /^(nvme\d+n\d+|sd[a-z]+|vd[a-z]+|mmcblk\d+)$/.test(d)).map((id) => {
    const model = text(dev("block", id, "device/model")) || id;
    const word = /^CT\d/.test(model) ? "Crucial" : model.split(/\s+/)[0];
    return { id, name: /^[A-Z]{4,}$/.test(word) ? word[0] + word.slice(1).toLowerCase() : word, model, size: (number(dev("block", id, "size")) || 0) * 512 };
  });

  const history = [];
  let before = null, latest = null, asked = 0;

  const pressure = (what, span) => Number(new RegExp(`some.*${span}=([\\d.]+)`).exec(text(at("pressure", what)))?.[1] || 0);

  function read() {
    const t = now();
    const cpu = cpuTimes(text(at("stat")));
    const net = { down: 0, up: 0 };
    for (const w of wires) { net.down += number(dev("class/net", w, "statistics/rx_bytes")) || 0; net.up += number(dev("class/net", w, "statistics/tx_bytes")) || 0; }
    const io = {};
    for (const line of text(at("diskstats")).split("\n")) {
      const f = line.trim().split(/\s+/);
      if (drives.some((d) => d.id === f[2])) io[f[2]] = { read: Number(f[5]) * 512, write: Number(f[9]) * 512, busy: Number(f[12]) };
    }
    return { t, cpu, net, io };
  }

  function tick() {
    const cur = read(), was = before;
    before = cur;
    const mem = Object.fromEntries([...text(at("meminfo")).matchAll(/^(\w+):\s+(\d+)/gm)].map((m) => [m[1], Number(m[2]) * 1024]));
    const seconds = was ? Math.max(0.001, (cur.t - was.t) / 1000) : 0;
    const rate = (a, b) => (was ? Math.max(0, Math.round((a - b) / seconds)) : 0);
    const spent = was ? cur.cpu.total - was.cpu.total : 0;
    const percent = spent > 0 ? Math.min(100, Math.max(0, 100 * (1 - (cur.cpu.idle - was.cpu.idle) / spent))) : 0;
    const heat = cpuSensor ? number(path.join(cpuSensor, "temp1_input")) : null;
    const watts = gpuSensors ? number(path.join(gpuSensors, "power1_average")) ?? number(path.join(gpuSensors, "power1_input")) : null;
    latest = {
      at: cur.t,
      uptime: Number(text(at("uptime")).split(" ")[0] || 0),
      cpu: { name: cpuName, cores, percent: round(percent), temp: heat === null ? null : Math.round(heat / 1000), load: Number(text(at("loadavg")).split(" ")[0] || 0), waiting: pressure("cpu", "avg300") },
      memory: {
        total: mem.MemTotal || 0, used: Math.max(0, (mem.MemTotal || 0) - (mem.MemAvailable || 0)),
        swap_total: mem.SwapTotal || 0, swap_used: (mem.SwapTotal || 0) - (mem.SwapFree || 0), waiting: pressure("memory", "avg60"),
      },
      gpu: gpu && {
        percent: number(path.join(gpu, "gpu_busy_percent")) ?? 0,
        temp: gpuSensors && number(path.join(gpuSensors, "temp1_input")) !== null ? Math.round(number(path.join(gpuSensors, "temp1_input")) / 1000) : null,
        watts: watts === null ? null : Math.round(watts / 1e6),
        used: (number(path.join(gpu, "mem_info_vram_used")) || 0) + (number(path.join(gpu, "mem_info_gtt_used")) || 0),
      },
      network: { down: rate(cur.net.down, was?.net.down), up: rate(cur.net.up, was?.net.up) },
      io: Object.fromEntries(Object.entries(cur.io).map(([id, d]) => {
        const old = was?.io[id];
        return [id, old ? { read: rate(d.read, old.read), write: rate(d.write, old.write), busy: Math.min(100, Math.round((d.busy - old.busy) / seconds / 10)) } : { read: 0, write: 0, busy: 0 }];
      })),
    };
    if (was) {
      history.push({
        t: cur.t, cpu: latest.cpu.percent, memory: latest.memory.total ? round((100 * latest.memory.used) / latest.memory.total) : 0, gpu: latest.gpu?.percent ?? null,
        down: latest.network.down, up: latest.network.up, temp: latest.cpu.temp, busy: Object.fromEntries(Object.entries(latest.io).map(([id, d]) => [id, d.busy])),
      });
      if (history.length > KEEP) history.shift();
    }
    if (looking()) scan(cur.cpu.total);
  }
  const looking = () => now() - asked < LOOKING_MS;

  // ---- Programs: the same program in the same project counts as one ----
  let seen = new Map(), seenAt = 0, programs = null;
  function scan(total) {
    const next = new Map(), groups = new Map();
    const span = total - seenAt;
    for (const pid of list(proc)) {
      if (!/^\d+$/.test(pid)) continue;
      const p = processOf(text(at(pid, "stat")));
      if (!p) continue;
      const old = seen.get(pid);
      const same = old?.born === p.born;
      const who = same ? old.who : name(pid, p);
      next.set(pid, { born: p.born, ticks: p.ticks, who });
      const key = `${who.name}\0${who.project || ""}`;
      const g = groups.get(key) || { ...who, count: 0, cpu: 0, memory: 0 };
      g.count++;
      g.memory += p.pages * 4096;
      if (same && seenAt && span > 0) g.cpu += (100 * Math.max(0, p.ticks - old.ticks)) / span;
      groups.set(key, g);
    }
    const all = [...groups.values()];
    if (seenAt) {
      const top = (key) => [...all].sort((a, b) => b[key] - a[key]).slice(0, 7);
      programs = [...new Set([...top("cpu"), ...top("memory")])].map((g) => ({ ...g, cpu: round(g.cpu) }));
    }
    seen = next;
    seenAt = total;
  }
  function name(pid, p) {
    if (pid === "2" || p.parent === 2) return { name: "Linux itself", project: null };
    let own = p.name;
    if (RUNNERS.test(own)) { // say what is run, not what runs it
      const script = text(at(pid, "cmdline")).split("\0").slice(1).find((a) => a && !a.startsWith("-") && /^[\w@./+-]+$/.test(a));
      if (script) own = path.basename(script).replace(/\.(m?js|ts|py|sh)$/, "") || own;
    }
    return { name: own.slice(0, 40), project: projectOf(link(at(pid, "cwd"))) };
  }

  // ---- What changes slowly ----
  let slow = null, slowAt = 0, reading = null;
  function driveOf(device) {
    let id = path.basename(link(device) || device);
    for (let i = 0; i < 8; i++) {
      const under = list(dev("block", id, "slaves"))[0];
      if (!under) break;
      id = under;
    }
    return drives.find((d) => id === d.id || id.startsWith(d.id))?.id || null;
  }
  async function filesystems() {
    const byDevice = new Map();
    for (const line of text(at("mounts")).split("\n")) {
      const [device, where, type] = line.split(" ");
      if (!DISK_TYPES.has(type) || /^\/(boot|snap)\b/.test(where)) continue;
      const old = byDevice.get(device);
      if (!old || where.length < old.length) byDevice.set(device, where);
    }
    const out = [];
    for (const [device, where] of byDevice) {
      try {
        const s = await statfs(where);
        const total = s.blocks * s.bsize, free = s.bavail * s.bsize, used = (s.blocks - s.bfree) * s.bsize;
        if (total < 5 * GB) continue;
        out.push({ path: where, name: where === "/" ? "System" : /\/incus\/storage-pools\//.test(where) ? "Virtual machines" : path.basename(where), total, free, used, percent: Math.ceil((100 * used) / (used + free || 1)), drive: driveOf(device) });
      } catch {} // not ours to read
    }
    return out;
  }
  async function readSlow() {
    const failedOf = (out) => out.split("\n").map((l) => l.replace(/^[●*\s]+/, "").trim().split(/\s+/)).filter((f) => /\.\w+$/.test(f[0] || "")).map((f) => ({ name: f[0].replace(/\.service$/, ""), about: f.slice(4).join(" ") === f[0] ? "" : f.slice(4).join(" ") }));
    const units = ["list-units", "--failed", "--plain", "--no-legend", "--no-pager", "--full"];
    const [disks, system, user, terminals, boxes] = await Promise.all([
      filesystems(), run("systemctl", units), run("systemctl", ["--user", ...units]), run("hc", ["ls", "--json"]), run("incus", ["list", "-f", "json"]),
    ]);
    const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
    const agents = json(terminals)?.terminals?.filter((t) => t.status && t.agent && t.agent !== "bash") || [];
    slow = {
      disks, failed: [...failedOf(system), ...failedOf(user)],
      agents: { working: agents.filter((t) => t.status === "working").length, blocked: agents.filter((t) => ["blocked", "error"].includes(t.status)).length, waiting: agents.filter((t) => ["done", "idle"].includes(t.status)).length },
      boxes: (json(boxes) || []).map((b) => ({ name: b.name, running: b.status === "Running", memory: b.state?.memory?.usage || 0 })),
    };
    slowAt = now();
  }

  async function snapshot(since = 0) {
    asked = now();
    if (!latest) tick();
    if (!slow || now() - slowAt > SLOW_MS) {
      reading ||= readSlow().catch((err) => console.error(`[server-watch] ${err.message}`)).finally(() => { reading = null; });
      if (!slow) await reading;
    }
    const { disks = [], failed = [], agents = null, boxes = [] } = slow || {};
    const { io, ...rest } = latest;
    const shown = drives.map((d) => ({ ...d, ...io[d.id], filesystems: disks.filter((f) => f.drive === d.id) }));
    return {
      ok: true, host: os.hostname(), every: EVERY_MS, ...rest, drives: shown, agents, boxes, programs,
      problems: problemsOf({ cpu: latest.cpu, memory: latest.memory, drives: shown, failed, recent: history }),
      history: history.filter((h) => h.t > since).map(({ t, cpu, memory, gpu: g, down, up }) => ({ t, cpu, memory, gpu: g, down, up })),
    };
  }

  let timer = null;
  if (auto && env.ARCA_VOID_DISABLE_WATCH !== "1") { tick(); timer = setInterval(() => { try { tick(); } catch (err) { console.error(`[server-watch] ${err.message}`); } }, EVERY_MS); timer.unref?.(); }
  return {
    tick, snapshot, close: () => clearInterval(timer),
    /** GET /api/server. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/server" || req.method !== "GET") return null;
      return Response.json(await snapshot(Number(url.searchParams.get("since")) || 0), { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    },
  };
}
