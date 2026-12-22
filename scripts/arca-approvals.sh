#!/usr/bin/env bash
# Lets you answer your Arca's approval cards inside Void. Run it once, on the computer Arca and Void run on.
#
#   scripts/arca-approvals.sh [ARCA_CONFIG]      default: ~/.config/arca/node.json
#
# Then restart Arca and Void, and open Void at https://void.localhost:7743. The first card asks you to add a passkey.
#
#   - A passkey needs an https address, so Void's window gets one that exists only on this computer. Its certificate is for
#     that one name, cannot sign others, and is trusted for your own user only.
#   - Void gets a token that can list cards, carry an answer and decline. It cannot approve: that takes your passkey.
#     To take it back: arca token revoke void-approvals.
#   - Arca is told to trust the passkey of that address, for approvals only.
set -euo pipefail
config=$(realpath "${1:-$HOME/.config/arca/node.json}")
state=${VOID_STATE_DIR:-$HOME/.local/state/arca-void}
port=${VOID_HTTPS_PORT:-7743} name=${VOID_APPROVALS_NODE:-local}
arca=${ARCA_BIN:-arca} certutil=${CERTUTIL:-certutil}
origin=https://void.localhost:$port dir=$(dirname "$config")
command -v "$arca" >/dev/null || { echo "arca is not installed" >&2; exit 1; }
command -v "$certutil" >/dev/null || { echo "certutil is not installed (Debian and Ubuntu: libnss3-tools)" >&2; exit 1; }

umask 077
mkdir -p "$state/tls"
cert=$state/tls/window-cert.pem
if ! openssl x509 -in "$cert" -noout -checkend 2592000 >/dev/null 2>&1; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 390 -subj /CN=void.localhost \
    -addext subjectAltName=DNS:void.localhost -addext basicConstraints=critical,CA:FALSE \
    -addext keyUsage=critical,digitalSignature -addext extendedKeyUsage=serverAuth \
    -keyout "$state/tls/window-key.pem" -out "$cert" 2>/dev/null
fi
dbs=("$HOME/.pki/nssdb" "$HOME/.local/share/pki/nssdb")
[ -d "${dbs[0]}" ] || [ -d "${dbs[1]}" ] || { mkdir -p "${dbs[0]}"; "$certutil" -d "sql:${dbs[0]}" -N --empty-password; }
for db in "${dbs[@]}"; do
  [ -d "$db" ] || continue
  "$certutil" -d "sql:$db" -D -n void.localhost 2>/dev/null || true
  "$certutil" -d "sql:$db" -A -t P,, -n void.localhost -i "$cert"
done

token=$dir/void-approvals.secret keys=$dir/void-owner-passkeys
if [ ! -f "$token" ]; then
  # Arca's token folder is kept closed (0500). Its documented way to add a token: open it, mint, close it again.
  hashes=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["tokens"]["hashDir"])' "$config")
  mode=$(stat -c %a "$hashes")
  trap 'chmod "$mode" "$hashes"' EXIT
  chmod 700 "$hashes"
  "$arca" token mint --scope doctor --id void-approvals \
    --tools plan_list,action_approve,plan_decline,approval_submit --out "$token" --config "$config" >/dev/null
  chmod "$mode" "$hashes"
  trap - EXIT
fi
touch "$keys" && chmod 600 "$keys"

python3 - "$config" "$state/approvals.json" "$origin" "$keys" "$token" "$name" <<'P'
import json, os, shutil, sys
config, ours, origin, keys, token, name = sys.argv[1:]
def write(path, value, mode):
    fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w") as f: f.write(json.dumps(value, indent=2) + "\n")
    os.replace(path + ".new", path)
node = json.load(open(config))
before = json.dumps(node)
trust = node.setdefault("approval", {})
for key, value in (("trustOwnerKeysFrom", keys), ("origins", origin)):
    if value not in trust.setdefault(key, []): trust[key].append(value)
if json.dumps(node) != before:
    shutil.copy2(config, config + ".before-void")
    write(config, node, os.stat(config).st_mode & 0o777)
write(ours, {"origin": origin, "passkeys": keys, "nodes": [{"name": name, "socket": node["listen"]["unix"], "tokenFile": token}]}, 0o600)
P
echo "Ready. Restart Arca and Void, then open $origin/matrix"
