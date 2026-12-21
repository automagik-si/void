#!/usr/bin/env bash
# Boot a live 2-Space Void World Mesh:
#   1. node-ship   (:7788) — Pure empty stem-cell Ship Root (clean default look, 0 objects)
#   2. node-office (:7789) — Dogfood Dev Office dynamically themed as Midnight Gospel via Rust kernel API
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STEWARD="${VOID_OWNER_ID:-owner}"
BIN="${VOID_KERNEL_BIN:-}"

if [ -z "$BIN" ]; then
  for cand in \
    "$ROOT_DIR/kernel/target/release/void-kernel" \
    "/var/lib/lemonade/arca-build/wt/53/65be2d41401ee6/release/void-kernel"; do
    if [ -x "$cand" ]; then
      BIN="$cand"
      break
    fi
  done
fi

if [ -z "$BIN" ]; then
  cargo build --release --manifest-path "$ROOT_DIR/kernel/Cargo.toml"
  BIN="$ROOT_DIR/kernel/target/release/void-kernel"
fi

cleanup() {
  kill "${PID_A:-}" "${PID_B:-}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

"$BIN" serve \
  --port 7788 \
  --node-id node-ship \
  --name "Your Ship · Alex" \
  --origin-x 0 --origin-y 0 --radius 560 \
  --steward "$STEWARD" \
  --governance solo \
  --entry-policy open &
PID_A=$!

"$BIN" serve \
  --port 7789 \
  --node-id node-office \
  --name "Dev Office" \
  --origin-x 1180 --origin-y 0 --radius 560 \
  --steward "$STEWARD" \
  --governance council \
  --quorum 1 \
  --entry-policy trusted_peers_only &
PID_B=$!

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:7788/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:7789/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

# 1. Bilateral spatial link: Your Ship (empty stem-cell) <-> Dev Office (east neighbor)
curl -fsS -X POST http://127.0.0.1:7788/peers/link \
  -H 'Content-Type: application/json' \
  -d "{\"actor_id\":\"$STEWARD\",\"peer_id\":\"node-office\",\"name\":\"Dev Office\",\"endpoint\":\"http://127.0.0.1:7789\",\"link_kind\":\"adjacent\",\"direction\":\"east\",\"portal_x\":580,\"portal_y\":0,\"remote_x\":1180,\"remote_y\":0,\"treaty\":\"collaborator\"}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/peers/link \
  -H 'Content-Type: application/json' \
  -d "{\"actor_id\":\"$STEWARD\",\"peer_id\":\"node-ship\",\"name\":\"Your Ship · Alex\",\"endpoint\":\"http://127.0.0.1:7788\",\"link_kind\":\"adjacent\",\"direction\":\"west\",\"portal_x\":580,\"portal_y\":0,\"remote_x\":0,\"remote_y\":0,\"treaty\":\"collaborator\"}" >/dev/null

# 2. Dynamically theme ONLY the Dev Office node as Midnight Gospel (zero hardcoding in Void core!)
curl -fsS -X POST http://127.0.0.1:7789/node/appearance \
  -H 'Content-Type: application/json' \
  -d "{\"actor_id\":\"$STEWARD\",\"lens\":\"sky\",\"theme_name\":\"midnight-gospel\",\"tagline\":\"Universe Simulator · Dogfood Dev Office\",\"tokens\":{\"--space-mode\":\"dark\",\"--ground\":\"#120726\",\"--surface\":\"rgba(28, 12, 54, 0.92)\",\"--surface-raised\":\"rgba(52, 22, 92, 0.80)\",\"--space-ink\":\"#ffeaf8\",\"--space-muted\":\"#caa0eb\",\"--space-accent\":\"#ff4fd8\",\"--sky-glow-a\":\"rgba(255, 79, 216, 0.28)\",\"--sky-glow-b\":\"rgba(46, 242, 224, 0.22)\",\"--hair\":\"rgba(255, 79, 216, 0.28)\"}}" >/dev/null

# 3. Seed Council steward + dynamic Ontology & War Room objects ONLY inside the Dev Office space
curl -fsS -X POST http://127.0.0.1:7789/governance/propose \
  -H 'Content-Type: application/json' \
  -d "{\"proposer\":\"$STEWARD\",\"title\":\"Add antigravity to Dev Office Council\",\"kind\":\"add_steward\",\"payload\":{\"actor_id\":\"antigravity\"}}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/ontology/define \
  -H 'Content-Type: application/json' \
  -d "{\"kind\":\"war_room\",\"label\":\"War Room\",\"actions\":[\"launch\",\"report\",\"close\"],\"registered_by\":\"$STEWARD\"}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/ontology/define \
  -H 'Content-Type: application/json' \
  -d "{\"kind\":\"simulator_dial\",\"label\":\"Universe Simulator Dial\",\"actions\":[\"dial_world\",\"fork_reality\"],\"registered_by\":\"$STEWARD\"}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/objects \
  -H 'Content-Type: application/json' \
  -d "{\"id\":\"universe-dial\",\"kind\":\"simulator_dial\",\"owner\":\"$STEWARD\",\"status\":\"online\",\"data\":{\"title\":\"Universe Simulator Dial\",\"summary\":\"Dial any peer World Node or fork reality\",\"x\":-120,\"y\":-140}}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/objects \
  -H 'Content-Type: application/json' \
  -d "{\"id\":\"void-war-room\",\"kind\":\"war_room\",\"owner\":\"$STEWARD\",\"status\":\"active\",\"data\":{\"title\":\"Void Dogfood War Room\",\"goal\":\"Build Void inside Void · Live Mission Control\",\"x\":150,\"y\":110}}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/messages \
  -H 'Content-Type: application/json' \
  -d "{\"channel\":\"war-room\",\"author_id\":\"$STEWARD\",\"author_name\":\"Captain\",\"text\":\"Dev Office online — switch between Sky, Workspace (Slack), and Mission Control over the exact same Rust node.\"}" >/dev/null

wait "$PID_A" "$PID_B"
