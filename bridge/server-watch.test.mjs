import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cpuTimes, createServerWatch, problemsOf, processOf, projectOf } from "./server-watch.mjs";

// ---- Reading what Linux writes ----
assert.deepEqual(cpuTimes("cpu  10 0 10 70 10 0 0 0 5 5\ncpu0 1 1 1 1\n"), { idle: 80, total: 100 }, "guest time is already in user time");
const odd = processOf("42 (a) b (c)) S 1 42 42 0 -1 0 0 0 0 0 7 3 0 0 20 0 1 0 999 1000 25 0");
assert.deepEqual(odd, { name: "a) b (c)", parent: 1, ticks: 10, born: "999", pages: 25 }, "a name may hold brackets and spaces");
assert.equal(processOf("broken"), null);
assert.equal(projectOf("/home/ada/repos/void/web"), "void");
assert.equal(projectOf("/home/ada"), null);

// ---- What is worth a person's attention ----
const GB = 1024 ** 3;
const calm = { cpu: { waiting: 5 }, memory: { total: 64 * GB, used: 20 * GB, waiting: 0 }, drives: [], failed: [], recent: [] };
const disk = (percent) => ({ id: "d", name: "Big", filesystems: [{ path: "/", name: "System", percent, free: GB, total: 100 * GB }] });
const ids = (more) => problemsOf({ ...calm, ...more }).map((p) => `${p.level} ${p.id}`);
assert.deepEqual(ids({}), []);
assert.deepEqual(ids({ drives: [disk(89)] }), []);
assert.deepEqual(ids({ drives: [disk(90)] }), ["warning disk:/"]);
assert.deepEqual(ids({ drives: [disk(97)], failed: [{ name: "a", about: "" }] }), ["critical disk:/", "warning service:a"], "worst first");
assert.deepEqual(ids({ failed: ["a", "b", "c"].map((name) => ({ name, about: "" })) }), ["warning services"], "many stopped services are one line");
assert.deepEqual(ids({ memory: { total: 64 * GB, used: 62 * GB, waiting: 0 } }), ["critical memory"]);
const hot = (n, temp) => Array.from({ length: n }, () => ({ temp, busy: { d: 95 } }));
assert.deepEqual(ids({ recent: hot(2, 99) }), [], "one peak is not a problem");
assert.deepEqual(ids({ recent: hot(10, 99), drives: [disk(10)] }), ["critical heat", "warning busy:d"]);

// ---- A made-up computer ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), "void-server-"));
const put = (file, text) => { const f = path.join(home, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const proc = path.join(home, "proc"), sys = path.join(home, "sys");
let clock = 1_000_000;
const at = ({ busy, idle, chrome, sectors, ms, rx }) => {
  put("proc/stat", `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 0 0 0 0\ncpu1 0 0 0 0\n`);
  put("proc/100/stat", `100 (chrome) S 1 1 1 0 -1 0 0 0 0 0 ${chrome} 0 0 0 20 0 1 0 5 0 262144 0`);
  put("proc/101/stat", `101 (node) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 6 0 1024 0`);
  put("proc/diskstats", ` 259 0 nvme0n1 1 0 ${sectors} 0 1 0 0 0 0 ${ms} 0\n 259 1 nvme0n1p1 1 0 9 0 1 0 0 0 0 9 0\n`);
  put("sys/class/net/eth0/statistics/rx_bytes", String(rx));
};
try {
  put("proc/cpuinfo", "model name\t: AMD Ryzen AI 9 HX 470 w/ Radeon 890M\n");
  put("proc/meminfo", "MemTotal: 1000 kB\nMemFree: 1 kB\nMemAvailable: 600 kB\nSwapTotal: 100 kB\nSwapFree: 25 kB\n");
  put("proc/loadavg", "1.50 1 1 1/1 1\n"); put("proc/uptime", "90000.5 1\n");
  put("proc/pressure/cpu", "some avg10=1.00 avg60=2.00 avg300=3.50 total=1\n");
  put("proc/mounts", `/dev/nvme0n1p1 /srv/data ext4 rw 0 0\n/dev/nvme0n1p1 /srv/data/again/deeper ext4 rw 0 0\ntmpfs /tmp tmpfs rw 0 0\n/dev/nvme0n1p2 /boot ext4 rw 0 0\n`);
  put("proc/101/cmdline", "node\0--flag\0/srv/repos/shop/server.mjs\0--token\0secret\0");
  put("sys/block/nvme0n1/device/model", "KINGSTON SNV3S1000G\n"); put("sys/block/nvme0n1/size", "1000\n"); fs.mkdirSync(path.join(home, "sys/block/loop0"));
  put("sys/class/net/eth0/device/id", ""); put("sys/class/net/eth0/statistics/tx_bytes", "0"); put("sys/class/net/veth1/statistics/rx_bytes", "999999");
  put("sys/class/hwmon/hwmon0/name", "k10temp\n"); put("sys/class/hwmon/hwmon0/temp1_input", "61500\n");
  fs.symlinkSync("/srv/repos/shop", path.join(proc, "101/cwd"));
  const asked = [];
  const run = async (cmd, args) => {
    asked.push([cmd, ...args].join(" "));
    if (cmd === "systemctl") return args.includes("--user") ? "" : "● backup.service loaded failed failed Nightly backup\n";
    if (cmd === "hc") return JSON.stringify({ terminals: [{ agent: "claude-code", status: "working" }, { agent: "codex", status: "done" }, { agent: "bash" }] });
    return "not json"; // no virtual machines on this one
  };
  const statfs = async () => ({ bsize: GB, blocks: 100, bfree: 10, bavail: 5 });
  at({ busy: 0, idle: 0, chrome: 0, sectors: 0, ms: 0, rx: 0 });
  const watch = createServerWatch({ proc, sys, run, statfs, now: () => clock, auto: false });

  watch.tick();
  assert.deepEqual(asked, [], "with nobody looking, nothing but the basics is read");
  let s = await watch.snapshot();
  assert.equal(s.programs, null, "programs need two readings");
  assert.deepEqual(s.history, []);

  clock += 2000; at({ busy: 150, idle: 50, chrome: 100, sectors: 4000, ms: 500, rx: 2_000_000 });
  watch.tick();
  clock += 2000; at({ busy: 250, idle: 150, chrome: 150, sectors: 4000, ms: 500, rx: 2_000_000 });
  watch.tick();
  s = await watch.snapshot();
  assert.deepEqual(s.cpu, { name: "AMD Ryzen AI 9 HX 470", cores: 2, percent: 50, temp: 62, load: 1.5, waiting: 3.5 });
  assert.deepEqual([s.memory.total, s.memory.used, s.memory.swap_used], [1_024_000, 409_600, 76_800]);
  assert.equal(s.gpu, null, "no graphics card is not an error");
  assert.deepEqual(s.history.map((h) => [h.cpu, h.memory, h.down]), [[75, 40, 1_000_000], [50, 40, 0]]);
  assert.deepEqual((await watch.snapshot(s.history[0].t)).history.length, 1, "a page asks only for what it has not seen");
  assert.deepEqual(s.programs.map((p) => [p.name, p.project, p.cpu]), [["chrome", null, 25], ["server", "shop", 0]], "a script goes by its own name");
  assert.ok(!JSON.stringify(s).includes("secret"), "what a program was started with stays private");
  assert.equal(s.drives.length, 1);
  assert.equal(s.drives[0].name, "Kingston");
  assert.deepEqual(s.drives[0].filesystems.map((f) => [f.path, f.percent]), [["/srv/data", 95]], "each disk once, without the boot one");
  assert.deepEqual(s.agents, { working: 1, blocked: 0, waiting: 1 });
  assert.deepEqual(s.boxes, []);
  assert.deepEqual(s.problems.map((p) => p.title), ["data: 95% full", "backup stopped with an error"]);

  const before = asked.length;
  await watch.snapshot();
  assert.equal(asked.length, before, "what changes slowly is not read again at once");
  assert.equal(await watch.handleHttp(new Request("http://v/api/other"), new URL("http://v/api/other")), null);
  assert.equal(await watch.handleHttp(new Request("http://v/api/server", { method: "POST" }), new URL("http://v/api/server")), null, "it can only be read");
  console.log("server-watch: all tests passed");
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
