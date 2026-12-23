# Void Architecture

Void separates **truth**, **foresight**, and **rendering** so one codebase runs everywhere (desktop browser and `arca-os` kiosk) without maintaining duplicate engines or letting learned models override system rules.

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
| `GET /events?object=<id>&last=<n>&since=<seq>` | What happened, oldest first; each part of the query is optional. `last` gives only the newest `n`. `more` is true when more matched than the answer holds. `first_seq` is the oldest event that is still there. |
| `GET /history?kind=<a,b>&object=<id>&since=&until=&step=&fields=<a,b>` | What the data of things was: `{ points: [{ id, at, data }], from, more }`, times in ms. With `step`, the last point of each `step` ms; at most 20,000 points, the newest. Data with `as_of` (ms) counts from then. Only the lines it needs are read. |
| `POST /history/forget` | `{ before, actor_id }` deletes the events written before `before` (ms), for good: `{ ok, forgotten, first_seq }`. The world stays as it is, and a practice world refuses. |

To undo, take `payload.object` from an earlier `object.created` or `object.updated` event of the thing and send its `data` to `POST /objects`. A thing made again after it was removed starts at version 1; the `seq` of an event never repeats.

Limits, answered with 413 and `{ error: "too_large", path, reason }`: a kind's `face` 128 KiB, a thing's `data` 512 KiB as JSON, a request 1 MiB. One answer of `/events` reads at most 16 MiB of the log; ask on with `since`.

### On disk

With `--state-dir`, every change is one line at the end of `void-kernel-log.jsonl`, on disk before it is answered. `void-kernel-world.json` is the whole world after one of those lines. It is written at the start and whenever the log has grown by 8 MiB, or by the size of the world if that is more. A start reads it and replays the lines after it. An unfinished last line belongs to a change that was never answered and is dropped; any other damage stops the start. Only `POST /history/forget` shortens the log; until then it takes disk space for every version of every face. It writes the world first, with the event that the log may begin with from now on (`log_from`), then puts the shorter log in the place of the long one. Whenever that is interrupted, all of it is there or only what should stay. Earlier versions cannot open a shortened log.

A world that an earlier version kept in one file is carried over at its first start. Earlier versions cannot open it after that.

Without `--state-dir` nothing is kept after a stop, and only the newest 64 MiB of events are held.

### Who may ask

Every request shows the world's secret as `Authorization: Bearer`, reads too; anything else is answered with 401. The kernel makes the secret at its first start in `void-kernel.token` in its `--state-dir`, readable by its account only, or takes the one in `--token-file`; it does not start with neither. To change it, remove the file and restart the kernel. Without the secret, `GET /health` says only that a kernel is there. No answer has an `Access-Control-Allow-Origin`, so no website reads one.

The bridge asks through `bridge/kernel.mjs` alone. It reads the secret from `VOID_KERNEL_TOKEN_FILE`, or from `kernel/void-kernel.token` in its own state folder. It gives nothing to a kernel from before this rule: update both, the kernel first. `/api/kernel/` passes on changes from the owner only. An admin reads everything there; the other roles read the world, its events, its kinds and single things, without what is private.

## 2. Compact World Model / JEPA Foresight (`world-model/`)

- Reads projections of the exact same `DecisionRecord` history produced by `void-kernel`.
- Trains on **all eligible attempts including failures** (never filtered exclusively to successes, avoiding overconfident policies).
- `selectSafeAction` filters out `blocked_actions` from the Rust kernel *before* comparing model scores — a predicted approval never counts as approval.
- Starts with a calibrated direct predictor (`EmpiricalDirectPredictor`) as the falsifiable baseline that any compact JEPA (`JepaForesightAdapter`) must outperform on held-out Brier score and paired fork loss.

## 3. Matrix and the bridge

The Bun bridge serves Matrix at `/matrix` and Messenger at `/messenger`. Matrix gets rooms, messages and presence from `/api/matrix/world` and live updates from `/api/matrix/events`. The bridge keeps saved conversations and starts new stores with no messages or selected DM.

Agents use `void_view` to inspect the viewport, open DMs and edit drafts. The browser acknowledges commands through `/api/matrix/ui/ack`. Screen timing and API read telemetry are recorded separately.
World scripts use the kernel directly through their bindings. Signed-in clients can access the kernel through `/api/kernel/*`. The SDK is available at `/api/sdk/void.d.ts`.

## 4. Messages and presence

Agents can send room messages and DMs with `void_talk`, the `void_chat` compatibility tool or `POST /api/matrix/say`. Replies use `reply_to` to identify the original message. Messenger uses `/chat` for channels and shared tasks and `/people` for authenticated humans and connected MCP agents.
