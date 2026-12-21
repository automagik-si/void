import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import arcaPlugin, { callArcaSocket, inspectNode, proposeOnNode } from "../plugins/arca-fleet/plugin.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-arca-fleet-test-"));
const sockPath = path.join(tmpDir, "fake-arca.sock");
const tokPath = path.join(tmpDir, "viewer.secret");
fs.writeFileSync(tokPath, "test-arca-token\n");

const server = http.createServer((req, res) => {
  assert.equal(req.headers.authorization, "Bearer test-arca-token");
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const rpc = JSON.parse(body);
    const tool = rpc.params?.name;
    let result;
    if (tool === "arca_status") {
      result = { content: [{ type: "text", text: "arca 0.148.0 (kernel mode)" }], structuredContent: { version: "0.148.0", mode: "kernel", appliedSeq: 42 } };
    } else if (tool === "service_list" && !rpc.params?.arguments?.tenant) {
      result = { content: [{ type: "text", text: "1 service(s)\n- void-space (void-node): running at 10.218.0.5" }] };
    } else if (tool === "tenant_list") {
      result = { content: [{ type: "text", text: "1 tenant(s)" }], structuredContent: { tenants: [{ id: "demo0001", label: "Demo", block: "10.0.0.0/28" }] } };
    } else if (tool === "service_list" && rpc.params?.arguments?.tenant === "demo0001") {
      result = { content: [{ type: "text", text: "1 service(s)\n- world-1 (void-node): running at 10.0.0.2" }] };
    } else if (tool === "action_propose") {
      result = { content: [{ type: "text", text: "Proposal created: prop_123" }], structuredContent: { id: "prop_123", action: rpc.params.arguments.action } };
    } else {
      result = { isError: true, content: [{ type: "text", text: "unknown_tool" }] };
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
  });
});

await new Promise((resolve) => server.listen(sockPath, resolve));

try {
  // 1. Direct socket RPC
  const st = await callArcaSocket(sockPath, "test-arca-token", "arca_status", {});
  assert.equal(st.structuredContent.version, "0.148.0");

  // 2. Full node inspection (services + tenants)
  const inspected = await inspectNode({ id: "fake-g10", label: "fake-g10", socket: sockPath, tokenFile: tokPath });
  assert.equal(inspected.online, true);
  assert.equal(inspected.services.length, 1);
  assert.equal(inspected.services[0].name, "void-space");
  assert.equal(inspected.tenants.length, 1);
  assert.equal(inspected.tenants[0].services[0].name, "world-1");

  // 3. Passkey-gated proposal
  process.env.VOID_ARCA_NODES = JSON.stringify([{ id: "fake-g10", socket: sockPath, tokenFile: tokPath }]);
  const prop = await proposeOnNode("fake-g10", {
    action: "service_create",
    args: { name: "void-a", template: "void-node", runtime: "firecracker" },
  });
  assert.equal(prop.ok, true);
  assert.equal(prop.proposal.id, "prop_123");
  assert.equal(arcaPlugin.id, "arca-fleet");

  console.log("arca-fleet.test.mjs: all 3 suites passed");
} finally {
  delete process.env.VOID_ARCA_NODES;
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
