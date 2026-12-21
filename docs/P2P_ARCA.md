# Void World-Node Federation, Governance & Arca MicroVM Architecture

Void is built around a single axiom:

> **One `void-kernel` process = One sovereign World Node.**  
> **Connect any number of World Nodes to grow an unbounded world — with local sovereignty and composable governance indefinitely.**

Every installation starts as a **célula-mãe (stem-cell) empty World Node** with a dynamic runtime ontology, sandboxed scripting (`void_script`), portable Being cards, and a live `GovernanceConstitution` — zero hardcoding, zero central master server.

---

## 1. Sovereign World Node (Local First)

Every person, team, or community runs their own World Node (`void-kernel serve`):

| Layer | Responsibility | Owner |
|---|---|---|
| Sovereign World Log & Dynamic Ontology | `void-kernel` (`kernel/`) append-only event log + runtime types | Node owner / Arca volume |
| Composable Governance Constitution | `kernel/src/federation.rs` (`Solo`, `Council`, `Quorum`, proposals, votes) | Node stewards / members |
| Portable Being Identities | `~/.agents/beings/<id>/card.json` | Actor's own host |
| Spatial Artifacts & Script Traces | `~/.local/state/void/{world_artifacts.json,script_traces.jsonl}` | Local host |
| Human & Agent Auth | Automagik ID OIDC (EdDSA JWKS) + signed capability invites | Verifiable without a central DB |

---

## 2. Unbounded Spatial Mesh (Stitched Sky + Jump Portals)

Nodes link peer-to-peer without any global coordinator:

```
┌───────────────────────────┐   Border / Treaty   ┌───────────────────────────┐
│  World Node A (Origin)    │◄───────────────────►│  World Node B (Frontier)  │
│  origin: (0, 0), r=540    │  Adjacent Sky Ring  │  origin: (1180, 0), r=540 │
│  Gov: Solo · Open         │  or Jump Portal ◎   │  Gov: Council · 2/2 Vote  │
└─────────────┬─────────────┘                     └─────────────┬─────────────┘
              │ Jump Portal (Iroh QUIC / Tailscale)             │ Adjacent Border
              ▼                                                 ▼
┌───────────────────────────┐                     ┌───────────────────────────┐
│  World Node C (Arca VM)   │                     │  World Node D ... ∞       │
└───────────────────────────┘                     └───────────────────────────┘
```

1. **Seamless Stitched Sky (`link_kind: "adjacent"`):** Neighboring World Nodes sit side-by-side with dashed territory rings and a clickable/fly-through border gate. Flying your ship past the border automatically runs `/border/cross` on the destination node.
2. **Jump Portals (`link_kind: "portal"`):** Distant nodes across the internet or separate Arca clusters connect via direct jump gates without forcing global coordinate allocation.
3. **Bilateral Treaties (`observer` | `collaborator` | `federated`):** Every link declares what crossing visitors may do inside the host node — observe only, build objects, or co-define dynamic ontology types.

---

## 3. Composable Governance Indefinitely

Every World Node enforces its own live Rust `GovernanceConstitution` — a model score or untrusted client can **never** bypass it:

- **Solo (`quorum=1`):** One sovereign owner manages their personal Void instantly.
- **Council (`quorum=N`):** Multiple stewards vote on proposals (`add_steward`, `remove_steward`, `update_policy`, `link_peer`) via `POST /governance/propose` and `POST /governance/vote`; enactment is atomic once quorum is reached.
- **Quorum / Community:** Entry (`open`, `invited`, `trusted_peers_only`) and build permissions (`stewards_only`, `members`, `open`) evolve over time without restarting the world.
- **Zero-Leak Projections:** `void-kernel` applies `project_for_actor(peer_id)` *before* replicating any delta over P2P (Iroh QUIC / Tailscale). `Privileged` and `ActorOnly` state never leaves its host node.

---

## 4. Infinite Scaling via Arca Firecracker MicroVMs

When a World Node grows or hosts untrusted collaborators:

- **One Person / One World Node = One Arca Firecracker MicroVM:** Millisecond boot, isolated Linux kernel, isolated network namespace, and encrypted block volume.
- **Zero-Trust Guest Collaboration:** Inviting another human or agent federates their isolated microVM World Node into your sky — they can fly across the border, chat, vote in council proposals, and run scripts under your treaty without ever gaining shell access to your host machine.
- **Bare-Metal `arca-os` Kiosk Parity:** The same single WebGPU/Three.js + WebXR Void client boots full-screen via `cage` with native `Super+Space` command palette, connecting seamlessly to local and remote World Nodes.
