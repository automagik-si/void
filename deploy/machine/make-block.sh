#!/bin/bash
# make-block.sh BUILDER [--bundle]: puts the block `void`, for the commit that is checked out here, into the folder of the
# image builder (the one with build-image.sh). Build the kernel first. --bundle takes along the code itself, for a commit
# that the public repository does not have yet.
set -euo pipefail
builder=${1:?the folder with build-image.sh}
cd "$(dirname "$0")/../.."
[ -z "$(git status --porcelain)" ] || { echo "Commit first: the image takes a commit." >&2; exit 1; }
kernel=kernel/target/release/void-kernel block=$builder/blocks/void
[ kernel/target/release/void-kernel -nt "$(git ls-files kernel | xargs ls -t | head -n 1)" ] || { echo "Build the kernel of this commit first: npm run kernel:build" >&2; exit 1; }
mkdir -p "$block"
cp deploy/machine/block/* "$kernel" "$block/"
cp deploy/machine/void-40g.conf "$builder/images/"
printf 'void_commit=%s\nvoid_kernel_sha256=%s\n' "$(git rev-parse HEAD)" "$(sha256sum <"$kernel" | cut -d' ' -f1)" >"$block/version"
rm -f "$block/void.bundle"
[ "${2:-}" != --bundle ] || git bundle create -q "$block/void.bundle" HEAD
cat "$block/version"
