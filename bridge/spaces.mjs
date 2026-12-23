/**
 * Void Sovereign Spaces Manager
 *
 * On Day 0, ZERO spaces exist — the ship cruises upward in empty Void until
 * the human (or their paired copilot via Void MCP) creates their first space.
 * Each space lives as a real directory (`~/.void/spaces/<slug>/space.json`)
 * and synchronizes its appearance/lens directly into the live Rust `void-kernel`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.HOME || os.homedir() || "/tmp";

export const SPACE_VIBES = {
  clean: {
    label: "Clean Sky",
    lens: "sky",
    theme_name: "clean",
    tokens: {},
  },
  "midnight-gospel": {
    label: "Midnight Gospel",
    lens: "sky",
    theme_name: "midnight-gospel",
    tokens: {
      "--space-mode": "dark",
      "--ground": "#120726",
      "--surface": "rgba(28, 12, 54, 0.90)",
      "--surface-raised": "rgba(52, 22, 92, 0.78)",
      "--space-ink": "#ffeaf8",
      "--space-muted": "#caa0eb",
      "--space-accent": "#ff4fd8",
      "--sky-glow-a": "rgba(255, 79, 216, 0.28)",
      "--sky-glow-b": "rgba(46, 242, 224, 0.22)",
      "--hair": "rgba(255, 79, 216, 0.28)",
    },
  },
  obsidian: {
    label: "Dark Studio",
    lens: "sky",
    theme_name: "obsidian",
    tokens: {
      "--space-mode": "dark",
      "--ground": "#0c0d12",
      "--surface": "rgba(20, 22, 30, 0.90)",
      "--surface-raised": "rgba(32, 35, 46, 0.80)",
      "--space-ink": "#eef2fa",
      "--space-muted": "#8e97ad",
      "--space-accent": "#6ad2f8",
      "--sky-glow-a": "rgba(106, 210, 248, 0.12)",
      "--sky-glow-b": "rgba(148, 118, 255, 0.12)",
      "--hair": "rgba(235, 240, 255, 0.14)",
    },
  },
  workspace: {
    label: "Slack / Workspace",
    lens: "workspace",
    theme_name: "workspace",
    tokens: {},
  },
};

function slugify(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "home";
}

export function createSpaceManager({
  stateDir,
  spacesDir = process.env.VOID_SPACES_DIR || path.join(HOME, ".void", "spaces"),
  kernelUrl = "http://127.0.0.1:7788",
  ask = fetch, // how the world is asked (kernel.mjs)
  onEvent = () => {},
}) {
  const activeFile = path.join(stateDir, "active_space.json");

  function listSpaces() {
    try {
      if (!fs.existsSync(spacesDir)) return [];
      const out = [];
      for (const entry of fs.readdirSync(spacesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const metaPath = path.join(spacesDir, entry.name, "space.json");
        if (!fs.existsSync(metaPath)) continue;
        try {
          out.push(JSON.parse(fs.readFileSync(metaPath, "utf8")));
        } catch {}
      }
      return out.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    } catch {
      return [];
    }
  }

  function getActiveSlug() {
    try {
      if (!fs.existsSync(activeFile)) return null;
      return JSON.parse(fs.readFileSync(activeFile, "utf8"))?.slug || null;
    } catch {
      return null;
    }
  }

  function getActiveSpace() {
    const spaces = listSpaces();
    if (!spaces.length) return null;
    const slug = getActiveSlug();
    return spaces.find((s) => s.slug === slug) || spaces[0];
  }

  async function syncSpaceToKernel(space, actorId = "owner") {
    if (!space) return;
    try {
      await ask(`${kernelUrl}/node/appearance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor_id: actorId,
          lens: space.lens || "sky",
          theme_name: space.theme_name || "clean",
          tagline: space.tagline || space.name,
          tokens: space.tokens || {},
        }),
        signal: AbortSignal.timeout(1200),
      });
    } catch {}
  }

  async function createSpace({ name, vibe = "clean", folder = "", tagline = "", createdBy = "owner" } = {}) {
    const cleanName = String(name || "").trim();
    if (!cleanName) return { ok: false, status: 400, error: "space name required" };
    const slug = slugify(cleanName);
    const preset = SPACE_VIBES[vibe] || SPACE_VIBES.clean;
    const spaceRoot = path.join(spacesDir, slug);
    const cwd = folder && String(folder).trim()
      ? String(folder).trim().replace(/^~(?=\/|$)/, HOME)
      : spaceRoot;

    fs.mkdirSync(spaceRoot, { recursive: true });
    if (cwd !== spaceRoot) {
      try { fs.mkdirSync(cwd, { recursive: true }); } catch {}
    }

    const space = {
      slug,
      name: cleanName,
      vibe: SPACE_VIBES[vibe] ? vibe : "clean",
      lens: preset.lens,
      theme_name: preset.theme_name,
      tokens: preset.tokens,
      tagline: String(tagline || "").trim(),
      folder: cwd,
      meta_dir: spaceRoot,
      created_by: createdBy,
      created_at: new Date().toISOString(),
    };

    fs.writeFileSync(path.join(spaceRoot, "space.json"), JSON.stringify(space, null, 2));
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(activeFile, JSON.stringify({ slug }, null, 2));

    await syncSpaceToKernel(space, createdBy);
    onEvent({ type: "space_created", space, spaces: listSpaces() });
    return { ok: true, space, spaces: listSpaces() };
  }

  async function selectSpace(slug, actorId = "owner") {
    const spaces = listSpaces();
    const match = spaces.find((s) => s.slug === slug);
    if (!match) return { ok: false, status: 404, error: "space_not_found" };
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(activeFile, JSON.stringify({ slug: match.slug }, null, 2));
    await syncSpaceToKernel(match, actorId);
    onEvent({ type: "space_active", space: match, spaces });
    return { ok: true, space: match, spaces };
  }

  return {
    vibes: Object.entries(SPACE_VIBES).map(([id, v]) => ({ id, label: v.label, lens: v.lens })),
    listSpaces,
    getActiveSpace,
    createSpace,
    selectSpace,
  };
}
