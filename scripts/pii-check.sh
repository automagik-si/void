#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PATTERN='100\.66\.|hx470|macbook-pro|felipe|Felipe|t9sm|t9r9|t9sp|t9sq|t11m0|namastex|sofia|Sofia|vegapunk|Vegapunk|PRIVATE KEY|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}'

HITS=$(grep -rniE "$PATTERN" \
  README.md package.json docs/ kernel/src/ world-model/ bridge/ web/ beings/ scripts/matrix-office.mjs \
  --exclude-dir=node_modules --exclude-dir=target --exclude-dir=dist --exclude='*.woff2' --exclude='*.png' --exclude='*.svg' || true)

if [[ -n "$HITS" ]]; then
  echo "PII / PRIVATE REFERENCE CHECK FAILED:"
  echo "$HITS"
  exit 1
fi

echo "PII & SECRET HYGIENE CHECK PASSED (0 hits)"
