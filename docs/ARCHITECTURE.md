# Void Architecture

Void separates **truth**, **foresight**, and **rendering** so one codebase runs everywhere (desktop browser, bare-metal `arca-os` kiosk, and Meta Quest 2 WebXR) without maintaining duplicate engines or letting learned models override system rules.

## 1. Standalone Rust World Kernel (`kernel/`)

The kernel (`void-kernel`) is the sole authority for committed world state:

- **Versioned Optimistic Concurrency:** Every entity (`WorldObject`) carries a monotonic `version`. Concurrent claimants race cleanly: the first commits `v+1`, the second receives `StaleVersion` plus a fresh projection.
- **Revocable, Expiring Capabilities:** Every mutation and external dispatch checks `CapabilityGrant` against `logical_clock_ms`. Expired or revoked grants are rejected unconditionally.
- **Actor-Scoped Projections:** `project_for_actor(actor_id)` filters out `Privileged` and unauthorized `ActorOnly` objects and future events (`observed_at_ms > logical_clock_ms`). Mutating hidden state never alters an actor's visible input.
- **Zero-Side-Effect Counterfactual Forks:** `snapshot_sandbox()` forces `live_effects_enabled = false`. Sibling branches draw randomness from named `SplitMix64` streams keyed by `(root_seed, stream_name, logical_occurrence)`, guaranteeing exact order invariance (`[wait, inspect, interrupt] ≡ [interrupt, inspect, wait]`).

## 2. Compact World Model / JEPA Foresight (`world-model/`)

- Reads projections of the exact same `DecisionRecord` history produced by `void-kernel`.
- Trains on **all eligible attempts including failures** (never filtered exclusively to successes, avoiding overconfident policies).
- `selectSafeAction` filters out `blocked_actions` from the Rust kernel *before* comparing model scores — a predicted approval never counts as approval.
- Starts with a calibrated direct predictor (`EmpiricalDirectPredictor`) as the falsifiable baseline that any compact JEPA (`JepaForesightAdapter`) must outperform on held-out Brier score and paired fork loss.

## 3. Single 2.5D Renderer (`web/`)

Instead of maintaining separate native and web UI engines, Void commits to **one GPU-composited WebGPU / Three.js + WebXR renderer**:

- **`web/matrix/`**: Calm spatial workspace with `◇ 2.5D` layered depth planes, live `xterm.js` PTY terminals, Metal River telemetry, Automagik ID RFC 8628 pairing, and `<50ms` SSE HMR.
- **`web/xr/`**: High-DPI 2.5D floating planes in stereo space for **Meta Quest 2** via WebXR (`immersive-vr` and `immersive-ar` passthrough) — accessible by URL with zero sideloaded APK.
- **`AVS-01` Screen-Action Bus (`void_ui` / `POST /api/matrix/ui`)**: Gives agents direct, typed control over live viewport actions (`toggle_metal`, `toggle_fork`, `toggle_25d`, `frame_office`, `open_dm`, `close_dm`, `set_draft`, `read_draft`) with explicit `apply_ms` / `paint_ms` / `transport_ms` telemetry strictly separated from `api_read:*` calls.

## 4. Intentional Presence (Zero Transcript Scraping)

Agents inhabit Void intentionally via MCP (`void_chat`, `void_ui`) or explicit `POST /api/matrix/say` with `reply_to=<id>`. Void never scrapes private terminal logs into chat — deep terminal sessions stay behind interactive PTY attach.
