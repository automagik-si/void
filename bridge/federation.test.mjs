import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const KERNEL_BIN = [
  process.env.VOID_KERNEL_BIN || path.resolve(import.meta.dirname, "..", "kernel", "target", "release", "void-kernel"),
].find((p) => fs.existsSync(p));
const Authorization = "Bearer the-secret-of-both";

async function waitHealth(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${url}/health`, { headers: { Authorization } });
      if (r.ok) return r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`node did not become healthy at ${url}`);
}

async function postJson(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

test("two live Rust void-kernel World Nodes link, enforce TrustedPeersOnly border & Council quorum", async (t) => {
  if (!KERNEL_BIN) {
    t.skip("void-kernel release binary not built");
    return;
  }
  const portA = 17788;
  const portB = 17789;
  const urlA = `http://127.0.0.1:${portA}`;
  const urlB = `http://127.0.0.1:${portB}`;

  const secret = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "void-federation-")), "secret");
  fs.writeFileSync(secret, Authorization.slice(7));
  t.after(() => fs.rmSync(path.dirname(secret), { recursive: true, force: true }));

  const nodeA = spawn(KERNEL_BIN, [
    "serve", "--port", String(portA), "--node-id", "node-alpha", "--name", "Origin Alpha",
    "--token-file", secret, "--origin-x", "0", "--origin-y", "0", "--steward", "owner",
  ], { stdio: "ignore" });
  const nodeB = spawn(KERNEL_BIN, [
    "serve", "--port", String(portB), "--node-id", "node-beta", "--name", "Frontier Beta",
    "--token-file", secret, "--origin-x", "1180", "--origin-y", "0", "--steward", "owner",
    "--entry-policy", "trusted_peers_only",
  ], { stdio: "ignore" });

  t.after(() => {
    try { nodeA.kill("SIGTERM"); } catch {}
    try { nodeB.kill("SIGTERM"); } catch {}
  });

  const ha = await waitHealth(urlA);
  const hb = await waitHealth(urlB);
  assert.equal(ha.node_id, "node-alpha");
  assert.equal(hb.node_id, "node-beta");

  // Stranger crossing into node-beta before peering must be rejected by TrustedPeersOnly
  const denied = await postJson(`${urlB}/border/cross`, {
    actor_id: "traveler-1",
    display_name: "Traveler",
    from_node: "node-alpha",
    x: 900,
    y: 0,
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.error, "entry_denied_untrusted_peer_node");

  // Bilateral link: Alpha <-> Beta with Collaborator treaty
  const linkAB = await postJson(`${urlA}/peers/link`, {
    actor_id: "owner",
    peer_id: "node-beta",
    name: "Frontier Beta",
    endpoint: urlB,
    link_kind: "adjacent",
    direction: "east",
    portal_x: 560,
    portal_y: 0,
    remote_x: 1180,
    remote_y: 0,
    treaty: "collaborator",
  });
  assert.equal(linkAB.status, 200);

  const linkBA = await postJson(`${urlB}/peers/link`, {
    actor_id: "owner",
    peer_id: "node-alpha",
    name: "Origin Alpha",
    endpoint: urlA,
    link_kind: "adjacent",
    direction: "west",
    portal_x: -560,
    portal_y: 0,
    remote_x: 0,
    remote_y: 0,
    treaty: "collaborator",
  });
  assert.equal(linkBA.status, 200);

  // Now traveler from Alpha crosses into Beta and is admitted under Collaborator treaty!
  const admitted = await postJson(`${urlB}/border/cross`, {
    actor_id: "traveler-1",
    display_name: "Traveler",
    from_node: "node-alpha",
    x: 1180,
    y: 0,
  });
  assert.equal(admitted.status, 200);
  assert.equal(admitted.data.visitor.treaty, "collaborator");

  // Upgrade Beta to a 2-steward Council requiring quorum=2
  const addS2 = await postJson(`${urlB}/governance/propose`, {
    proposer: "owner",
    title: "Add steward-b",
    kind: "add_steward",
    payload: { actor_id: "steward-b" },
  });
  assert.equal(addS2.data.proposal.status, "enacted");

  const setQ2 = await postJson(`${urlB}/governance/propose`, {
    proposer: "owner",
    title: "Require 2 votes",
    kind: "update_policy",
    payload: { model: "council", quorum_votes: 2 },
  });
  assert.equal(setQ2.data.constitution.quorum_votes, 2);

  // New proposal stays open at 1/2 votes until steward-b approves!
  const lockProp = await postJson(`${urlB}/governance/propose`, {
    proposer: "owner",
    title: "Stewards only builds",
    kind: "update_policy",
    payload: { build_policy: "stewards_only" },
  });
  assert.equal(lockProp.data.proposal.status, "open");
  assert.equal(lockProp.data.constitution.build_policy, "members");

  const vote2 = await postJson(`${urlB}/governance/vote`, {
    proposal_id: lockProp.data.proposal.id,
    voter: "steward-b",
    approve: true,
  });
  assert.equal(vote2.data.proposal.status, "enacted");
  assert.equal(vote2.data.constitution.build_policy, "stewards_only");
});
