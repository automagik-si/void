/**
 * Live Station Workspace Context + Active File-Lock / Collision Radar
 *
 * Gives every Void station real operational truth (git branch, dirty files,
 * recently edited files as collision signals, last commit, active members)
 * without hardcoding any personal paths in the public repository.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const WORLD_JSON_PATH = path.join(REPO_ROOT, "web/matrix/offices/world.json");
const CACHE_TTL_MS = 5000;
const RECENT_EDIT_WINDOW_MS = 10 * 60 * 1000; // 10 min

const gitCache = new Map(); // repoPath -> { ts, data }

function loadWorldManifest() {
  try {
    return JSON.parse(fs.readFileSync(WORLD_JSON_PATH, "utf8"));
  } catch {
    return { rooms: {}, buildings: [] };
  }
}

function loadStationRepoMap() {
  const map = {};
  if (process.env.VOID_STATION_REPOS_JSON) {
    try {
      Object.assign(map, JSON.parse(process.env.VOID_STATION_REPOS_JSON));
    } catch {}
  }
  const file = process.env.VOID_STATION_REPOS_FILE;
  if (file && fs.existsSync(file)) {
    try {
      Object.assign(map, JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {}
  }
  return map;
}

function sampleRepoGit(repoPath) {
  if (!repoPath || !fs.existsSync(path.join(repoPath, ".git"))) return null;
  const now = Date.now();
  const cached = gitCache.get(repoPath);
  if (cached && now - cached.ts < CACHE_TTL_MS) return cached.data;

  const git = (args) => {
    const r = spawnSync("git", ["-C", repoPath, ...args], { encoding: "utf8", timeout: 1500 });
    return r.status === 0 ? (r.stdout || "").trim() : "";
  };

  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]) || "detached";
  const headLine = git(["log", "-1", "--format=%h %s"]);
  const [head_sha = "", ...msgParts] = headLine.split(" ");
  const last_commit = msgParts.join(" ").slice(0, 88);
  const statusOut = git(["status", "--porcelain"]);
  const dirtyLines = statusOut ? statusOut.split("\n").filter(Boolean) : [];
  const dirty_files = dirtyLines.slice(0, 24).map((l) => l.slice(3).trim());

  // Collision radar: files modified within the last 10 minutes
  const recent_edits = [];
  for (const rel of dirty_files) {
    const full = path.join(repoPath, rel);
    try {
      const st = fs.statSync(full);
      const ageMs = now - st.mtimeMs;
      if (ageMs >= 0 && ageMs <= RECENT_EDIT_WINDOW_MS) {
        recent_edits.push({ file: rel, age_sec: Math.round(ageMs / 1000) });
      }
    } catch {}
  }

  const data = {
    repo_name: path.basename(repoPath),
    branch,
    head_sha,
    last_commit,
    dirty_count: dirtyLines.length,
    dirty_files: dirty_files.slice(0, 12),
    recent_edits: recent_edits.slice(0, 8),
  };
  gitCache.set(repoPath, { ts: now, data });
  return data;
}

/**
 * Compute live spatial stations (matching web/matrix/offices/places.js coordinates)
 * enriched with real git workspace status & active collision radar.
 */
export function buildStationsSnapshot({ beings = [], actors = [], repoOverrides = null } = {}) {
  const manifest = loadWorldManifest();
  const repoMap = { ...loadStationRepoMap(), ...(repoOverrides || {}) };
  const actorById = new Map(actors.map((a) => [a.id, a]));
  const places = new Map();

  for (const b of beings) {
    const c = b?.card;
    if (!c?.default_room || !(c.office_zone || c.matrix_office) || !Array.isArray(c.home_pos)) continue;
    const id = c.default_room;
    if (!places.has(id)) {
      places.set(id, {
        id,
        title: c.office_zone || id,
        type: manifest.rooms?.[id] || "studio",
        members: [],
        xs: [],
        ys: [],
      });
    }
    const p = places.get(id);
    p.xs.push(Number(c.home_pos[0]) || 0);
    p.ys.push(Number(c.home_pos[1]) || 0);
    const live = actorById.get(c.id);
    p.members.push({
      id: c.id,
      name: c.name || c.id,
      role: c.role || "",
      hc_id: live?.hc_id ?? b.runtime?.hc_id ?? null,
      status: live?.status || b.runtime?.status || "",
      pose: live?.pose || "idle",
      working: live?.pose === "working" || /working|trabalhando/i.test(String(live?.status || "")),
    });
  }

  const stations = [];
  for (const p of places.values()) {
    const x = Math.round((Math.min(...p.xs) + Math.max(...p.xs)) / 2);
    const y = Math.round(Math.min(...p.ys) - 166);
    const repoPath = repoMap[p.id] || (fs.existsSync(path.join(REPO_ROOT, ".git")) ? REPO_ROOT : null);
    const git = sampleRepoGit(repoPath);
    const active_editors = p.members.filter((m) => m.working).length + (git?.recent_edits?.length ? 1 : 0);

    stations.push({
      id: p.id,
      title: p.title,
      type: p.type,
      x,
      y,
      member_count: p.members.length,
      members: p.members,
      git,
      collision_radar: {
        active_editors,
        locked_files: (git?.recent_edits || []).map((e) => e.file),
        risk: active_editors > 1 || (git?.recent_edits?.length || 0) > 0 ? "caution" : "clear",
      },
    });
  }

  for (const b of manifest.buildings || []) {
    if (b?.id && !places.has(b.id)) {
      stations.push({
        id: b.id,
        title: b.title || b.id,
        type: b.type || "studio",
        x: Number(b.x) || 0,
        y: Number(b.y) || 0,
        member_count: 0,
        members: [],
        git: sampleRepoGit(repoMap[b.id] || null),
        collision_radar: { active_editors: 0, locked_files: [], risk: "clear" },
      });
    }
  }

  return stations;
}

export function clearStationGitCacheForTests() {
  gitCache.clear();
}
