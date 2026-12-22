#!/usr/bin/env bash
# Makes the files a purpose's microVM starts from, without root: Firecracker, a guest kernel and a small read-only Ubuntu.
#
#   scripts/vm-setup.sh KERNEL [DIR]
#
# KERNEL is an uncompressed x86-64 guest kernel with vsock, virtio-blk, ext4 and squashfs built in. Arca's
# images/firecracker/kernel.sh builds one. DIR is where Void looks: VOID_VM_DIR, or ~/.local/share/void/vm.
# Purposes started after this run in microVMs. Without these files, or without /dev/kvm, they run in a bubblewrap jail.
set -euo pipefail

FC=v1.18.0
FC_SHA256=1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd
UBUNTU=26.04.1
UBUNTU_SHA256=a496a960472ce474a59590b8987d3a1135d3cbef1991f3b1abe8cacfea8bf85a
PACKAGES="git socat ripgrep python3 curl jq less procps iproute2 file patch diffutils unzip xz-utils ca-certificates"

[ $# -ge 1 ] && [ -f "$1" ] || { sed -n '2,9s/^# \{0,1\}//p' "$0" >&2; exit 2; }
[ "$(uname -m)" = x86_64 ] || { echo "vm-setup: only x86-64 for now" >&2; exit 1; }
[ -r /dev/kvm ] && [ -w /dev/kvm ] || { echo "vm-setup: this user cannot use /dev/kvm" >&2; exit 1; }
for tool in bwrap mksquashfs mkfs.ext4 curl; do command -v $tool >/dev/null || { echo "vm-setup: $tool is not installed" >&2; exit 1; }; done

kernel=$(realpath "$1")
dir=${2:-${VOID_VM_DIR:-$HOME/.local/share/void/vm}}
mkdir -p "$dir"
work=$(mktemp -d "$dir/setup.XXXXXX")
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT

fetch() { # url file sha256
  curl -fsSL --proto '=https' --retry 3 -o "$work/$2" "$1"
  echo "$3  $work/$2" | sha256sum -c --quiet -
}
fetch "https://github.com/firecracker-microvm/firecracker/releases/download/$FC/firecracker-$FC-x86_64.tgz" fc.tgz $FC_SHA256 &
fc=$!
fetch "https://cdimage.ubuntu.com/ubuntu-base/releases/26.04/release/ubuntu-base-$UBUNTU-base-amd64.tar.gz" base.tgz $UBUNTU_SHA256
wait $fc

mkdir "$work/fc" "$work/root"
tar -xzf "$work/fc.tgz" -C "$work/fc" --strip-components 1
tar -xzf "$work/base.tgz" -C "$work/root" --no-same-owner
root=$work/root
cp /etc/resolv.conf "$root/etc/resolv.conf"
# Root only inside its own user namespace. apt says it cannot give files to other users; nothing here needs that.
bwrap --unshare-user --uid 0 --gid 0 --unshare-pid --die-with-parent --bind "$root" / --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run \
  --clearenv --setenv PATH /usr/sbin:/usr/bin --setenv HOME /root --setenv DEBIAN_FRONTEND noninteractive \
  sh -ec "apt='apt-get -q -o APT::Sandbox::User=root -o Dpkg::Use-Pty=0'; \$apt update; \$apt install -y --no-install-recommends $PACKAGES; apt-get clean; rm -rf /var/lib/apt/lists/*" \
  >"$work/apt.log" 2>&1 || { tail -20 "$work/apt.log" >&2; exit 1; }

: >"$root/etc/resolv.conf"
echo 'agent:x:1000:1000::/data/home:/bin/bash' >>"$root/etc/passwd"
echo 'agent:x:1000:' >>"$root/etc/group"
mkdir -p "$root/opt/void" "$root/opt/modules" "$root/data"
cat >"$root/init" <<'INIT'
#!/bin/sh
# The rest comes with Void's own version, on the second disk.
export PATH=/usr/sbin:/usr/bin
mount -t squashfs -o ro /dev/vdb /opt/void
exec /bin/sh /opt/void/init
INIT
chmod 755 "$root" "$root"/{init,data,opt,opt/void,opt/modules}
mksquashfs "$root" "$work/base.sqfs" -all-root -comp zstd -noappend -quiet -no-progress

install -m 755 "$work/fc/firecracker-$FC-x86_64" "$work/firecracker"
install -m 644 "$kernel" "$work/vmlinux"
for f in firecracker vmlinux base.sqfs; do mv -f "$work/$f" "$dir/$f"; done
echo "ready: $dir"
