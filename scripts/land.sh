#!/usr/bin/env bash
# Lands the commits of HEAD through this machine's Lander (arca-git), then brings the live checkout to
# what landed. The gate is .arca/land.json. Nobody pushes to `dev`: the Lander moves it.
#
# With nothing to land it only updates the live checkout: run it after you took an update from the base.
#
# Settings, once per clone:
#   git remote add arca <the Lander's repository>
#   git config arca.token <token file>       the token that `arca-git token` wrote
#   git config arca.repo <name>              the repository's name there; default: void
#   git config arca.client <alex-serve>      default: alex-serve from PATH
#   git config void.service <user service>   restarted when bridge/ changed; default: none
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

client=$(git config arca.client || echo alex-serve)
token=$(git config arca.token) || { echo "set git config arca.token first"; exit 2; }
endpoint=$(git config arca.endpoint || echo http://127.0.0.1:7790)
service=$(git config void.service || true)

git fetch -q arca
head=$(git rev-parse HEAD)
before=$(git rev-parse arca/dev)
if git merge-base --is-ancestor HEAD arca/dev; then
  echo "nothing to land"
  before=$head
elif git diff --quiet arca/dev HEAD; then
  echo "dev already has this"
else
  # The same commit on the same dev is the same request, so a retry gets the first answer.
  "$client" land --repo "$(git config arca.repo || echo void)" --base arca/dev --endpoint "$endpoint" --token-file "$token" \
    --change-id "${LAND_ID:-${head:0:20}-${before:0:20}}" "$@" "$head"
  git fetch -q arca
fi

# A landing is a new commit, so the one it was made from is replaced. --keep refuses to touch unsaved work.
if [ "$(git rev-parse HEAD)" = "$head" ]; then git reset -q --keep arca/dev; fi

live=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
if [ "$(git -C "$live" symbolic-ref -q --short HEAD)" != dev ] || ! git -C "$live" merge -q --ff-only arca/dev 2>/dev/null; then
  echo "landed, but the live checkout $live was not updated: it is not on a clean dev"
  exit 1
fi

changed() { ! git diff --quiet "$before" arca/dev -- "$@"; }
if changed web/app; then (cd "$live/web/app" && bun install --frozen-lockfile && bun run build); fi
if changed bridge/package.json bridge/bun.lock; then (cd "$live/bridge" && bun install --frozen-lockfile); fi
if changed kernel; then echo "kernel/ changed: build it and restart the kernel service yourself"; fi
if changed bridge && [ -n "$service" ]; then systemctl --user restart "$service"; fi
echo "live: $(git -C "$live" log -1 --format='%h %s')"
