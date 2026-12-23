#!/usr/bin/env bash
# Makes Void start by itself after a reboot: two systemd user units, written from one settings file.
#
#   scripts/install-services.sh [--dry-run] [--settings FILE]     default: ~/.config/void/services.env, mode 600
#
# Run it without that file to see an example. Run it again after a change. It starts what is not running and never
# stops or restarts anything. --dry-run prints the units and does nothing else.
#
#   arca-void-kernel.service   the release build of the kernel
#   arca-void-mcp.service      the bridge; it starts after the kernel and runs without it
set -euo pipefail

die() { echo "$*" >&2; exit 1; }

dry=0 settings=$HOME/.config/void/services.env custom=
while [ $# -gt 0 ]; do
  case $1 in
    --dry-run) dry=1 ;;
    --settings) [ $# -gt 1 ] || die "--settings needs a file"; settings=$(realpath -m "$2"); custom=" --settings $(printf %q "$settings")"; shift ;;
    *) die "usage: scripts/install-services.sh [--dry-run] [--settings FILE]" ;;
  esac
  shift
done

here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# The units run the live checkout, the one scripts/land.sh updates, also when this is run from another worktree.
live=$(git -C "$here" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p') || live=
live=${live:-$here}

if [ ! -f "$settings" ]; then
  echo "$settings is missing. Write it from this example, then: chmod 600 $(printf %q "$settings")" >&2
  cat <<EOF
# Void's services. One KEY=value per line, taken as written: no shell, no \$VARIABLES. Spaces are fine.
KERNEL_STATE_DIR=$HOME/.local/state/void/kernel
KERNEL_PORT=7788
KERNEL_NODE_ID=home
KERNEL_NAME=My Void
KERNEL_STEWARD=owner
# Every other line is the bridge's environment.
VOID_STATE_DIR=$HOME/.local/state/void
VOID_PORT=7777
VOID_HTTPS_PORT=7743
VOID_OWNER_ID=owner
VOID_OWNER_NAME=Owner
# Set these only to change the default.
# VOID_HOST=127.0.0.1
# PATH=$HOME/.local/bin:/usr/local/bin:/usr/sbin:/usr/bin:/bin
# BUN=$HOME/.bun/bin/bun
# REPO=$live
EOF
  exit 1
fi
[ $((8#$(stat -Lc %a "$settings") & 077)) = 0 ] || die "others can read $settings. Close it: chmod 600 $(printf %q "$settings")"

declare -A val=()
names=()
n=0
while IFS= read -r line || [ -n "$line" ]; do
  n=$((n + 1))
  line=${line#"${line%%[![:space:]]*}"}
  line=${line%"${line##*[![:space:]]}"}
  case $line in '' | '#'*) continue ;; esac
  line=${line#export }
  [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || die "$settings line $n is not KEY=value"
  key=${BASH_REMATCH[1]} value=${BASH_REMATCH[2]}
  if [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]]; then value=${BASH_REMATCH[1]}; fi
  case $key in
    KERNEL_PORT | KERNEL_STATE_DIR | KERNEL_NODE_ID | KERNEL_NAME | KERNEL_STEWARD | REPO | BUN) ;;
    KERNEL_*) die "$settings line $n: there is no setting $key" ;;
    *) [ -n "${val[$key]+x}" ] || names+=("$key") ;;
  esac
  val[$key]=$value
done <"$settings"

# Without these a unit would quietly start an empty or unsaved world.
for key in KERNEL_STATE_DIR KERNEL_NODE_ID KERNEL_NAME KERNEL_STEWARD VOID_STATE_DIR; do
  [ -n "${val[$key]:-}" ] || die "$settings needs $key"
done
repo=${val[REPO]:-$live}
bun=${val[BUN]:-$(command -v bun || true)}
port=${val[KERNEL_PORT]:-7788}
[[ $port =~ ^[0-9]+$ ]] || die "KERNEL_PORT must be a number"
[ -n "$bun" ] || die "bun is not on PATH: set BUN=/path/to/bun in $settings"
for path in "$repo" "$bun" "${val[KERNEL_STATE_DIR]}" "${val[VOID_STATE_DIR]}"; do
  [[ $path == /* ]] || die "$path must be a full path, starting with /"
done

default() { [ -n "${val[$1]+x}" ] || { names+=("$1"); val[$1]=$2; }; }
# Some of the bridge's pages ask for no login, so it listens to this computer only unless you say otherwise.
default VOID_HOST 127.0.0.1
default VOID_KERNEL_URL "http://127.0.0.1:$port"
default VOID_KERNEL_TOKEN_FILE "${val[KERNEL_STATE_DIR]}/void-kernel.token" # the kernel makes it there
default PATH "$(dirname "$bun"):$HOME/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

# In a unit file % starts a specifier, and inside quotes \ and " must be escaped. The ":" before a command keeps $ as it is.
plain() { printf '%s' "${1//\%/%%}"; }
quote() { local s=${1//\\/\\\\}; s=${s//\"/\\\"}; printf '"%s"' "$(plain "$s")"; }

marker="# Written by scripts/install-services.sh"

unit() { # name
  echo "$marker. Change the settings file and run it again."
  echo "[Unit]"
  if [ "$1" = arca-void-kernel ]; then
    echo "Description=Void kernel"
  else
    echo "Description=Void bridge"
    # Wants, not Requires: the bridge stays up when the kernel is down.
    echo "Wants=arca-void-kernel.service"
    echo "After=arca-void-kernel.service"
  fi
  # Five crashes in five minutes and it stays down, so the fault is seen.
  printf '%s\n' "StartLimitIntervalSec=5min" "StartLimitBurst=5" "" "[Service]" "WorkingDirectory=$(plain "$repo")"
  if [ "$1" = arca-void-kernel ]; then
    echo "ExecStart=:$(quote "$repo/kernel/target/release/void-kernel") serve --state-dir $(quote "${val[KERNEL_STATE_DIR]}")" \
      "--port $port --node-id $(quote "${val[KERNEL_NODE_ID]}") --name $(quote "${val[KERNEL_NAME]}") --steward $(quote "${val[KERNEL_STEWARD]}")"
  else
    for key in "${names[@]}"; do echo "Environment=$(quote "$key=${val[$key]}")"; done
    echo "ExecStart=:$(quote "$bun") $(quote "$repo/bridge/void-bridge.mjs")"
  fi
  printf '%s\n' "Restart=on-failure" "RestartSec=2s" "" "[Install]" "WantedBy=default.target"
}

units=(arca-void-kernel arca-void-mcp)
dir=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user

if [ $dry = 1 ]; then
  for u in "${units[@]}"; do printf '# ==> %s\n' "$dir/$u.service"; unit "$u"; echo; done
  exit 0
fi

# A unit made with systemd-run lives in /run and hides a file of the same name, and stopping it is your decision.
transient=()
for u in "${units[@]}"; do
  state=$(systemctl --user show "$u.service" -p Transient) || die "cannot reach your systemd user manager; nothing was changed"
  [ "$state" != Transient=yes ] || transient+=("$u.service")
done
if [ ${#transient[@]} -gt 0 ]; then
  script=$(printf %q "$here/scripts/install-services.sh")$custom
  cat >&2 <<EOF
Nothing was changed. Made by hand with systemd-run and still loaded: ${transient[*]}
To change over:

  1. Keep a copy of how Void runs now:
       (umask 077; systemctl --user cat arca-void-kernel arca-void-mcp > ~/void-units-before.txt)
  2. Make $settings say the same. The kernel's options are in that copy. This shows what the running
     bridge really has, also what a launch script added; put each line you need in the file:
       tr '\\0' '\\n' < /proc/\$(systemctl --user show -p MainPID --value arca-void-mcp)/environ | grep -E '^(VOID_|ARCA_|AUTOMAGIK_|ALEX_|HC_TERMINAL_SOCKET=|DISPLAY=|PATH=)'
  3. Read what will be written:
       $script --dry-run
  4. Stop the old ones. Void is down until step 5 ends:
       systemctl --user stop ${transient[*]}
       systemctl --user reset-failed ${transient[*]}     # "not loaded" is fine
  5. Install and start:
       $script
EOF
  exit 1
fi

[ -x "$repo/kernel/target/release/void-kernel" ] || die "the kernel is not built. Build it: cargo build --release --manifest-path $(printf %q "$repo/kernel/Cargo.toml")"
[ -f "$repo/bridge/void-bridge.mjs" ] || die "there is no bridge/void-bridge.mjs in $repo"
[ -x "$bun" ] || die "$bun cannot be run"
for u in "${units[@]}"; do
  file=$dir/$u.service
  if [ -e "$file" ] || [ -L "$file" ]; then
    grep -qsF "$marker" "$file" || die "$file was not written by this script. Move it away first; nothing was changed."
  fi
done

umask 077 # the units hold the settings
mkdir -p "$dir"
changed=()
for u in "${units[@]}"; do
  new=$(mktemp "$dir/.void.XXXXXX")
  unit "$u" >"$new"
  if cmp -s "$new" "$dir/$u.service"; then
    rm "$new"
    echo "unchanged: $dir/$u.service"
  else
    ! systemctl --user is-active --quiet "$u.service" || changed+=("$u.service")
    mv "$new" "$dir/$u.service"
    echo "written:   $dir/$u.service"
  fi
done
systemctl --user daemon-reload
# A unit that reached its crash limit would refuse to start again.
systemctl --user reset-failed "${units[@]/%/.service}" 2>/dev/null || true
systemctl --user enable --now "${units[@]/%/.service}"

[ ${#changed[@]} = 0 ] || echo "These were running and still use the old settings: systemctl --user restart ${changed[*]}"
echo "Check them: systemctl --user status ${units[*]}"
user=$(id -un 2>/dev/null || id -u)
if [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null)" != yes ]; then
  echo "Lingering is off: Void starts when you log in, not at boot. To start it at boot: loginctl enable-linger $user"
fi
