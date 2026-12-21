/**
 * Void Plugin: Arca Fleet (`plugins/arca-fleet/plugin.mjs`)
 *
 * Connects Void directly to local and SSH-forwarded Arca kernel Unix sockets
 * over MCP JSON-RPC (zero shell spawning, least-privilege viewer/propose tokens):
 * - `inspect` : Discover nodes, services, Firecracker microVMs, and tenants
 * - `propose` : Submit passkey-gated `action_propose` mutations (e.g. Firecracker `service_create`)
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const RUNTIME_DIR = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;

function firstExisting(paths) {
  for (const p of paths) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

export function discoverArcaNodes() {
  const nodes = [];
  const seen = new Set();

  // 1. Optional explicit env override: JSON array of { id, label?, socket, tokenFile }
  if (process.env.VOID_ARCA_NODES) {
    try {
      const parsed = JSON.parse(process.env.VOID_ARCA_NODES);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item?.id && item?.socket && !seen.has(item.id)) {
            seen.add(item.id);
            nodes.push({
              id: String(item.id),
              label: String(item.label || item.id),
              socket: String(item.socket),
              tokenFile: item.tokenFile ? String(item.tokenFile) : null,
            });
          }
        }
      }
    } catch {}
  }

  // 2. Auto-discover `$XDG_RUNTIME_DIR/arca*/arca.sock`
  try {
    const entries = fs.readdirSync(RUNTIME_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name !== "arca" && !ent.name.startsWith("arca-")) continue;
      if (ent.name === "arca-shim") continue;
      const sock = path.join(RUNTIME_DIR, ent.name, "arca.sock");
      if (!fs.existsSync(sock)) continue;
      const id = ent.name === "arca" ? "local" : ent.name.slice("arca-".length);
      if (seen.has(id)) continue;
      const cfgDir = ent.name === "arca" ? path.join(HOME, ".config", "arca") : path.join(HOME, ".config", ent.name);
      const tokenFile = firstExisting([
        path.join(cfgDir, "viewer.secret"),
        path.join(cfgDir, "antigravity.secret"),
        path.join(HOME, ".config", "arca", `${id}-relay.secret`),
      ]);
      if (!tokenFile) continue;
      seen.add(id);
      nodes.push({ id, label: id, socket: sock, tokenFile });
    }
  } catch {}

  // 3. Local personal Firecracker node (`~/.local/share/automagik/arca-alex/node.sock`)
  const personalSock = path.join(HOME, ".local", "share", "automagik", "arca-alex", "node.sock");
  if (!seen.has("alex-local") && fs.existsSync(personalSock)) {
    const tokenFile = firstExisting([
      path.join(HOME, ".local", "share", "automagik", "arca-alex", "antigravity.secret"),
      path.join(HOME, ".local", "share", "automagik", "arca-alex", "viewer.secret"),
    ]);
    if (tokenFile) {
      seen.add("alex-local");
      nodes.push({ id: "alex-local", label: "alex-local (firecracker)", socket: personalSock, tokenFile });
    }
  }

  return nodes;
}

export function callArcaSocket(socketPath, token, toolName, args = {}, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    });
    const req = http.request(
      {
        socketPath,
        path: "/mcp",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { raw += chunk; });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(raw);
            if (parsed.error) return reject(new Error(parsed.error.message || "arca_rpc_error"));
            const result = parsed.result || {};
            if (result.isError) {
              const txt = (result.content || []).map((c) => c.text).filter(Boolean).join(" ").trim();
              return reject(new Error(txt || "arca_tool_error"));
            }
            resolve(result);
          } catch (err) {
            reject(new Error(`arca_invalid_json: ${err?.message || err}`));
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error(`arca_timeout_${timeoutMs}ms`));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function readToken(tokenFile) {
  try {
    return fs.readFileSync(tokenFile, "utf8").trim();
  } catch {
    return null;
  }
}

function parseServiceLines(result) {
  const sc = result?.structuredContent;
  if (Array.isArray(sc?.services)) {
    return sc.services.map((s) => ({
      name: s.name,
      template: s.template,
      state: s.state,
      address: s.address || null,
      runtime: s.runtime || null,
    }));
  }
  const text = (result?.content || [])
    .map((c) => c.text || "")
    .filter((t) => !t.startsWith("UNTRUSTED:"))
    .join("\n");
  const out = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*-\s+([a-z0-9-]+)\s+\(([^)]+)\):\s+([a-z]+)(?:,\s+no address|\s+at\s+([^\s]+))?/i);
    if (m) out.push({ name: m[1], template: m[2], state: m[3], address: m[4] || null });
  }
  return out;
}

export async function inspectNode(node, { includeTenants = true } = {}) {
  const token = readToken(node.tokenFile);
  if (!token) return { id: node.id, label: node.label, online: false, error: "token_unreadable" };

  try {
    const [stRes, svcRes] = await Promise.all([
      callArcaSocket(node.socket, token, "arca_status", {}),
      callArcaSocket(node.socket, token, "service_list", {}).catch(() => null),
    ]);
    const stText = (stRes.content || []).map((c) => c.text).filter(Boolean).join(" ").trim();
    const stStruct = stRes.structuredContent || {};
    const services = svcRes ? parseServiceLines(svcRes) : [];

    let tenants = [];
    if (includeTenants) {
      const tRes = await callArcaSocket(node.socket, token, "tenant_list", {}).catch(() => null);
      const rawTenants = tRes?.structuredContent?.tenants || [];
      tenants = await Promise.all(
        rawTenants.map(async (t) => {
          const tsRes = await callArcaSocket(node.socket, token, "service_list", { tenant: t.id }).catch(() => null);
          return {
            id: t.id,
            label: t.label || null,
            block: t.block || null,
            use: t.use || null,
            services: tsRes ? parseServiceLines(tsRes) : [],
          };
        }),
      );
    }

    return {
      id: node.id,
      label: node.label,
      online: true,
      summary: stText,
      version: stStruct.version || null,
      mode: stStruct.mode || null,
      applied_seq: stStruct.appliedSeq ?? null,
      incus: stStruct.incus ?? null,
      services,
      tenants,
    };
  } catch (err) {
    return {
      id: node.id,
      label: node.label,
      online: false,
      error: err?.message || "unreachable",
    };
  }
}

export async function inspectFleet({ includeTenants = true } = {}) {
  const discovered = discoverArcaNodes();
  const nodes = await Promise.all(discovered.map((n) => inspectNode(n, { includeTenants })));
  return { ok: true, count: nodes.length, nodes };
}

export async function proposeOnNode(nodeId, { action, args = {}, targetNode = null } = {}) {
  const discovered = discoverArcaNodes();
  const node = discovered.find((n) => n.id === String(nodeId || "").trim());
  if (!node) return { ok: false, status: 404, error: `unknown_arca_node: ${nodeId}` };
  if (!action || typeof action !== "string") return { ok: false, status: 400, error: "action_required" };
  const token = readToken(node.tokenFile);
  if (!token) return { ok: false, status: 500, error: "token_unreadable" };

  try {
    const payload = { action, args };
    if (targetNode) payload.node = targetNode;
    const res = await callArcaSocket(node.socket, token, "action_propose", payload, 8000);
    return {
      ok: true,
      node: node.id,
      summary: (res.content || []).map((c) => c.text).filter(Boolean).join("\n").trim(),
      proposal: res.structuredContent || null,
    };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "action_propose_failed" };
  }
}

export default {
  id: "arca-fleet",
  name: "Arca Fleet",
  description: "Inspect Arca nodes, tenants, and Firecracker microVMs, and submit passkey-gated proposals directly from Void.",
  defaultEnabled: true,
  capabilities: { inspect: true, propose: true },
  capabilityLabels: {
    inspect: "Inspect Fleet & MicroVMs",
    propose: "Passkey Proposals (action_propose)",
  },
  status: () => ({ discovered: discoverArcaNodes().map((n) => n.id) }),
  discoverArcaNodes,
  inspectFleet,
  proposeOnNode,

  async handleHttp(req, url, { corsHeaders, interactive, human, loginRequired, isEnabled }) {
    if (!url.pathname.startsWith("/api/arca/")) return null;

    if (url.pathname === "/api/arca/nodes" && req.method === "GET") {
      if (!isEnabled("inspect")) {
        return Response.json({ ok: false, error: "plugin_disabled: arca-fleet.inspect" }, { status: 403, headers: corsHeaders });
      }
      const includeTenants = url.searchParams.get("tenants") !== "0";
      const out = await inspectFleet({ includeTenants });
      return Response.json(out, { headers: corsHeaders });
    }

    if (url.pathname === "/api/arca/propose" && req.method === "POST") {
      if (!isEnabled("propose")) {
        return Response.json({ ok: false, error: "plugin_disabled: arca-fleet.propose" }, { status: 403, headers: corsHeaders });
      }
      if (interactive && !human) return loginRequired();
      const body = await req.json().catch(() => ({}));
      const out = await proposeOnNode(body.node, {
        action: body.action,
        args: body.args || {},
        targetNode: body.linked_node || null,
      });
      return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
    }

    return null;
  },
};
