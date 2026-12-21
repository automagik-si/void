# Void P2P + Arca MicroVM Federation Architecture

Void is designed as a **célula-mãe (stem-cell) open-world engine**: every installation starts empty with a dynamic runtime ontology (`void-kernel`), sandboxed scripting (`void_script`), and portable Being cards — never hardcoded to one company, workflow, or centralized SaaS.

## 1. Local Sovereignty (Own Your Data)

Every person's world state lives on hardware or an Arca volume they control:

| Artifact | Storage | Owner |
|---|---|---|
| Committed world log & dynamic ontology | `void-kernel` (`kernel/`) append-only event log | Local host / user's Arca volume |
| Portable Being identities | `~/.agents/beings/<id>/card.json` | Local host (survives harness & session restarts) |
| Spatial artifacts & script traces | `~/.local/state/void/{world_artifacts.json,script_traces.jsonl}` | Local host (never leaked to uninvited peers) |
| Human & Agent Auth | Automagik ID OIDC (EdDSA JWKS) + signed capability invites | Verifiable without central world database |

## 2. P2P Shared Worlds (Causal Event Sync over Iroh QUIC)

When Alice invites Bob into a shared Void space:

1. **Capability-Scoped Invitation:** Alice mints a signed, expiring, role-scoped Automagik ID invitation (`observer`, `collaborator`, or `operator`) bound to specific rooms/object scopes.
2. **Direct P2P Transport (`arca link` / Iroh QUIC):** Peers exchange signed `WorldEvent` deltas directly over encrypted QUIC streams — zero central server storing world transcripts, terminals, or private files.
3. **Authorized Projections Only:** `void-kernel` runs `project_for_actor(peer_id)` *before* replicating any event over P2P. `Privileged` and `ActorOnly` state never crosses the wire.
4. **Optimistic Concurrency & Conflict Resolution:** Concurrent mutations carry `(object_id, expected_version, idempotency_key)`. The host world's `void-kernel` commits `v -> v+1` atomically and returns `StaleVersion` plus a fresh observation to the losing peer — deterministic across all clients.

## 3. Infinite Scaling via Arca Firecracker MicroVMs

When a Void world grows from a personal laptop to dozens of invited humans and autonomous agents:

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Shared 2.5D / WebXR Void Sky (Single WebGPU/Three.js Client)           │
└──────────────┬──────────────────────────────────┬───────────────────────┘
               │ P2P QUIC / Streamable HTTP MCP   │
┌──────────────▼──────────────┐    ┌──────────────▼──────────────────────┐
│  Person A · Arca MicroVM    │    │  Person B · Arca MicroVM            │
│  ├─ void-kernel (Rust)      │    │  ├─ void-kernel (Rust)              │
│  ├─ void-bridge (MCP + PTY) │    │  ├─ void-bridge (MCP + PTY)         │
│  ├─ Sandboxed void_script   │    │  ├─ Sandboxed void_script           │
│  └─ Private Beings & Volume │    │  └─ Private Beings & Volume         │
└─────────────────────────────┘    └─────────────────────────────────────┘
```

- **Hard Hardware Isolation Per Person:** Each participant's `void-kernel`, coding agents, terminals, and untrusted `void_script` executions run inside their own **Arca Firecracker microVM** (millisecond boot, isolated kernel + network namespace + encrypted block volume).
- **Zero-Trust Guest Collaboration:** Inviting a collaborator spawns or federates their isolated microVM into your world's P2P mesh — they can fly, chat, co-edit shared objects, and run scripts in the same sky without ever getting shell access to your host machine or private secrets.
- **Bare-Metal `arca-os` Kiosk Parity:** On local hardware with a GPU, the exact same Void client boots full-screen via `cage` with native `Super+Space` command palette, connecting to the local `void-kernel` and peer Arca microVMs over Tailscale/Iroh.
