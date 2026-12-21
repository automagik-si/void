#!/usr/bin/env bash
# Boot a live 2-node Void World Mesh (Origin :7788 + Frontier :7789) with bilateral peering
# and composable governance, streaming both Rust MMO World Servers into one colorized console.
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
  --node-id node-origin \
  --name "Origin Node" \
  --origin-x 0 --origin-y 0 --radius 560 \
  --steward "$STEWARD" \
  --governance solo \
  --entry-policy open &
PID_A=$!

"$BIN" serve \
  --port 7789 \
  --node-id node-frontier \
  --name "Frontier Node" \
  --origin-x 1180 --origin-y 0 --radius 560 \
  --steward "$STEWARD" \
  --governance council \
  --quorum 1 \
  --entry-policy trusted_peers_only &
PID_B=$!

# Wait for both Rust World Nodes, then establish bilateral adjacent border link + seed Frontier steward
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:7788/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:7789/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

curl -fsS -X POST http://127.0.0.1:7788/peers/link \
  -H 'Content-Type: application/json' \
  -d "{\"actor_id\":\"$STEWARD\",\"peer_id\":\"node-frontier\",\"name\":\"Frontier Node\",\"endpoint\":\"http://127.0.0.1:7789\",\"link_kind\":\"adjacent\",\"direction\":\"east\",\"portal_x\":580,\"portal_y\":0,\"remote_x\":1180,\"remote_y\":0,\"treaty\":\"collaborator\"}" >/dev/null

curl -fsS -X POST http://127.0.0.1:7789/peers/link \
  -H 'Content-Type: application/json' \
  -d "{\"actor_id\":\"$STEWARD\",\"peer_id\":\"node-origin\",\"name\":\"Origin Node\",\"endpoint\":\"http://127.0.0.1:7788\",\"link_kind\":\"adjacent\",\"direction\":\"west\",\"portal_x\":580,\"portal_y\":0,\"remote_x\":0,\"remote_y\":0,\"treaty\":\"collaborator\"}" >/dev/null

# Also register a sample Council steward (antigravity) on Frontier so multi-steward voting is ready immediately
curl -fsS -X POST http://127.0.0.1:7789/governance/propose \
  -H 'Content-Type: application/json' \
  -d "{\"proposer\":\"$STEWARD\",\"title\":\"Add antigravity to Frontier Council\",\"kind\":\"add_steward\",\"payload\":{\"actor_id\":\"antigravity\"}}" >/dev/null

wait "$PID_A" "$PID_B"
