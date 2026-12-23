# Void Architecture

Void separates **truth**, **foresight**, and **rendering** so one codebase runs everywhere (desktop browser, bare-metal `arca-os` kiosk, and Meta Quest 2 WebXR) without maintaining duplicate engines or letting learned models override system rules.

## 1. Standalone Rust World Kernel (`kernel/`)

The kernel (`void-kernel`) is the sole authority for committed world state:

- **Versioned Optimistic Concurrency:** Every entity (`WorldObject`) carries a monotonic `version`. Concurrent claimants race cleanly: the first commits `v+1`, the second receives `StaleVersion` plus a fresh projection.
- **Revocable, Expiring Capabilities:** Every mutation and external dispatch checks `CapabilityGrant` against `logical_clock_ms`. Expired or revoked grants are rejected unconditionally.
- **Actor-Scoped Projections:** `project_for_actor(actor_id)` filters out `Privileged` and unauthorized `ActorOnly` objects and future events (`observed_at_ms > logical_clock_ms`). Mutating hidden state never alters an actor's visible input.
- **Zero-Side-Effect Counterfactual Forks:** `snapshot_sandbox()` forces `live_effects_enabled = false`. Sibling branches draw randomness from named `SplitMix64` streams keyed by `(root_seed, stream_name, logical_occurrence)`, guaranteeing exact order invariance (`[wait, inspect, interrupt] ≡ [interrupt, inspect, wait]`).

### Things, kinds and faces

A thing is a world object. Its kind is an ontology type, defined while Void runs. Either may carry a `face`, the text of the module that draws it; the kernel keeps faces and never reads them.

| Route | What it does |
|---|---|
| `POST /ontology/define` | `{ kind, label, schema, actions, face, registered_by }`. A `face` that is left out stays as it was; `null` or `""` takes it away. |
| `GET /ontology` | Every kind, with its `face` when it has one. |
| `POST /objects` | Makes or changes a thing. Its own face is `data.face`; `data` replaces all of the old `data`. |
| `GET /objects/<id>` | One thing: `{ ok, object }`, or 404. Percent-encode the id. |
| `POST /objects/remove` | `{ id, actor_id }` takes a thing out of the world: `{ ok, removed }`. Who may build may remove. Its events stay. |
| `GET /events?object=<id>&last=<n>&since=<seq>` | What happened, oldest first; each part of the query is optional. `last` gives only the newest `n`. `more` is true when more matched than the answer holds. |

To undo, take `payload.object` from an earlier `object.created` or `object.updated` event of the thing and send its `data` to `POST /objects`. A thing made again after it was removed starts at version 1; the `seq` of an event never repeats.

Limits, answered with 413 and `{ error: "too_large", path, reason }`: a kind's `face` 128 KiB, a thing's `data` 512 KiB as JSON, a request 1 MiB. One answer of `/events` reads at most 16 MiB of the log; ask on with `since`.

### On disk

With `--state-dir`, every change is one line at the end of `void-kernel-log.jsonl`, on disk before it is answered. `void-kernel-world.json` is the whole world after one of those lines. It is written at the start and whenever the log has grown by 8 MiB, or by the size of the world if that is more. A start reads it and replays the lines after it. An unfinished last line belongs to a change that was never answered and is dropped; any other damage stops the start. The log is never shortened, so it takes disk space for every version of every face.

A world that an earlier version kept in one file is carried over at its first start. Earlier versions cannot open it after that.

Without `--state-dir` nothing is kept after a stop, and only the newest 64 MiB of events are held.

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
