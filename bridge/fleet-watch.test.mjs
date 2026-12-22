import assert from "node:assert/strict";
import { createFleetWatch, machineOf, problemsOf } from "./fleet-watch.mjs";

const GB = 1024 ** 3;
const says = (more = {}) => ({
  cpu: { threads: 24, usedPct: 41.26, reason: null }, cpuTempC: 77.6, memory: { usedBytes: 30 * GB, totalBytes: 90 * GB },
  pools: [{ name: "big", freeBytes: 12 * GB, totalBytes: 100 * GB, usedBytes: 88 * GB }], projects: [{ project: "a", running: 2, total: 5 }],
  instanceCpu: { instances: [{ name: "web", project: "a", busyThreads: 1.234 }, { name: "db", project: "a", busyThreads: null }] }, psi: { cpuSomeAvg10: 3 }, ...more,
});

const m = machineOf("x", "X", says());
assert.deepEqual(m.cpu, { percent: 41.3, at_least: false, threads: 24, temp: 78, waiting: 3 });
assert.deepEqual(m.memory, { used: 30 * GB, total: 90 * GB, percent: 33.3 });
assert.deepEqual(m.boxes.map((b) => [b.name, b.busy]), [["web", 1.23], ["db", null]], "what was not measured is not zero");
assert.equal(m.stopped, 3);
assert.deepEqual(m.problems.map((p) => p.text), ["storage 88% full"]);

// A machine that only tells what its virtual machines use, and one that tells nothing.
const part = machineOf("x", "X", says({ cpu: { threads: 10, usedPct: null }, instanceCpu: { instances: [{ name: "a", busyThreads: 4 }, { name: "b", busyThreads: 1 }] } }));
assert.deepEqual([part.cpu.percent, part.cpu.at_least], [50, true]);
const bare = machineOf("x", "X", {});
assert.deepEqual([bare.cpu.percent, bare.memory.percent, bare.network, bare.boxes, bare.problems], [null, null, null, [], []]);
const bad = { pools: [{ name: "p", percent: 86, free: 1 }, { name: "q", percent: 97, free: 1 }], memory: { percent: 50 }, cpu: { temp: null, waiting: 60 } };
assert.deepEqual(problemsOf(bad).map((p) => p.level), ["critical", "warning", "warning"], "worst first");

// ---- The whole fleet ----
let clock = 1_000_000;
const asked = [];
const list = ["local", "twin", "far", "off"].map((id) => ({ id, label: id, socket: `/${id}`, tokenFile: `/${id}.key` }));
const fleet = createFleetWatch({
  auto: false, now: () => clock, nodes: () => list, secret: (f) => `key of ${f}`,
  call: async (socket, key, tool) => {
    asked.push([socket, key, tool]);
    if (socket === "/off") throw new Error("connect ECONNREFUSED 10.0.0.7:22");
    return { structuredContent: { latest: says(socket === "/far" ? { memory: { usedBytes: 1, totalBytes: 700 * GB } } : {}) } };
  },
});
let s = await fleet.snapshot();
assert.deepEqual(asked[0], ["/local", "key of /local.key", "node_metrics"]);
assert.deepEqual(s.machines.map((x) => [x.id, x.ok, x.here]), [["local", true, true], ["far", true, false], ["off", false, false]], "two kernels on one computer are one machine");
assert.ok(!JSON.stringify(s).includes("10.0.0.7") && !JSON.stringify(s).includes("key of"), "no address and no key reaches the page");
const calls = asked.length;
clock += 1000; await fleet.snapshot();
assert.equal(asked.length, calls, "two pages do not ask twice");
clock += 11_000; s = await fleet.snapshot(1_000_000);
assert.equal(asked.length, calls * 2);
assert.deepEqual(s.machines[0].history.map((h) => h.t), [1_012_000], "a page asks only for what it has not seen");
clock += 31 * 60_000; s = await fleet.snapshot();
assert.equal(s.machines[0].history.length, 1, "half an hour is kept");
assert.equal(await fleet.handleHttp(new Request("http://v/api/fleet", { method: "POST" }), new URL("http://v/api/fleet")), null, "it can only be read");
console.log("fleet-watch: all tests passed");
