/**
 * Spatial Work Artifacts — Persistent Clickable Beacons Dropped in the Void Sky
 *
 * Lets agents & humans pin PRs, screenshots, test verdicts, alerts, and counterfactual
 * fork summaries right beside the station where work happened, so returning humans
 * can scan everything that changed across their workspace in seconds.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const VALID_KINDS = new Set(["pr", "verdict", "screenshot", "alert", "note", "fork"]);
const VALID_STATUS = new Set(["ok", "warn", "fail", "info"]);

function sanitizeUrl(raw) {
  if (!raw) return null;
  try {
    const u = new URL(String(raw));
    if (u.protocol === "http:" || u.protocol === "https:") return u.href;
  } catch {}
  return null;
}

export function createArtifactStore({ stateDir, onEvent = () => {} }) {
  const filePath = path.join(stateDir, "world_artifacts.json");
  let artifacts = [];

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (Array.isArray(parsed)) artifacts = parsed;
    } catch {
      artifacts = [];
    }
  }

  function save() {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(artifacts.slice(-120), null, 2));
    } catch {}
  }

  load();

  function drop({
    station = "commons",
    x = null,
    y = null,
    author = "agent",
    kind = "note",
    title = "",
    summary = "",
    url = null,
    status = "info",
    stations = [],
  } = {}) {
    const cleanTitle = String(title || "").trim().slice(0, 90);
    if (!cleanTitle) return { ok: false, status: 400, error: "artifact title required" };

    const safeKind = VALID_KINDS.has(kind) ? kind : "note";
    const safeStatus = VALID_STATUS.has(status) ? status : "info";
    const stObj = stations.find((s) => s.id === station) || null;
    const sameStationCount = artifacts.filter((a) => !a.resolved && a.station === station).length;

    // Position cleanly in a fan right beside the station's top-right edge if explicit x/y not supplied
    const px = Number.isFinite(Number(x)) && x !== null
      ? Number(x)
      : (stObj ? stObj.x + 150 + (sameStationCount % 3) * 44 : 140 + (sameStationCount % 4) * 44);
    const py = Number.isFinite(Number(y)) && y !== null
      ? Number(y)
      : (stObj ? stObj.y - 42 + Math.floor(sameStationCount / 3) * 44 : -120);

    const artifact = {
      id: `art_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      station: String(station || "commons").slice(0, 48),
      x: Math.round(px),
      y: Math.round(py),
      author: String(author || "agent").slice(0, 48),
      kind: safeKind,
      title: cleanTitle,
      summary: String(summary || "").trim().slice(0, 320),
      url: sanitizeUrl(url),
      status: safeStatus,
      resolved: false,
      created_at: new Date().toISOString(),
    };

    artifacts.push(artifact);
    if (artifacts.length > 120) artifacts.shift();
    save();
    onEvent({ type: "artifact", artifact });
    return { ok: true, artifact };
  }

  function list({ station = null, includeResolved = false } = {}) {
    return artifacts.filter((a) => {
      if (!includeResolved && a.resolved) return false;
      if (station && a.station !== station) return false;
      return true;
    });
  }

  function resolve(id, { remove = false } = {}) {
    const idx = artifacts.findIndex((a) => a.id === id);
    if (idx < 0) return { ok: false, status: 404, error: `artifact not found: ${id}` };
    if (remove) {
      const [removed] = artifacts.splice(idx, 1);
      save();
      onEvent({ type: "artifact_removed", id: removed.id });
      return { ok: true, id: removed.id, removed: true };
    }
    artifacts[idx].resolved = true;
    artifacts[idx].resolved_at = new Date().toISOString();
    save();
    onEvent({ type: "artifact_updated", artifact: artifacts[idx] });
    return { ok: true, artifact: artifacts[idx] };
  }

  return { drop, list, resolve };
}
