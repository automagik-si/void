#!/usr/bin/env bash
# Lets you answer your Arca's approval cards inside Void. Run it once, on the computer Arca and Void run on.
#
#   scripts/arca-approvals.sh [ARCA_CONFIG]      default: ~/.config/arca/node.json
#
# Then restart Arca and Void, and open Void at https://void.localhost:7743.
#
#   - A passkey needs an https address, so Void's window gets one that exists only on this computer. Its certificate is for
#     that one name, cannot sign others, and is trusted for your own user only.
#   - Void gets a token that can list cards, carry an answer and decline. It cannot approve: that takes your passkey.
#     To take it back: arca token revoke void-approvals.
#   - Arca is told that this window is one of your pages (`approval.pages`), so the passkey you already have with Arca works
#     here too, for approvals only. Signing in to Arca and changing its passkeys stay on Arca's own page.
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

token=$dir/void-approvals.secret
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

python3 - "$config" "$state/approvals.json" "$origin" "$token" "$name" "$arca" <<'P'
import json, os, shutil, subprocess, sys
config, ours, origin, token, name, arca = sys.argv[1:]
def write(path, value, mode):
    fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w") as f: f.write(json.dumps(value, indent=2) + "\n")
    os.replace(path + ".new", path)
node = json.load(open(config))
before = json.dumps(node)
if not str(node.get("approvalOrigin", "")).startswith("https://"): sys.exit("This Arca has no approval page (approvalOrigin). Set that up first.")
trust = node.setdefault("approval", {})
if origin not in trust.setdefault("pages", []): trust["pages"].append(origin)
# An earlier version of this script gave the window its own list of passkeys.
old = os.path.join(os.path.dirname(config), "void-owner-passkeys")
if old in trust.get("trustOwnerKeysFrom", []):
    trust["trustOwnerKeysFrom"].remove(old)
    if origin in trust.get("origins", []): trust["origins"].remove(origin)
if json.dumps(node) != before:
    # An Arca that does not know `pages` would not start with it, so the installed one reads the new settings first.
    write(config + ".try", node, 0o600)
    read = subprocess.run([arca, "watch", "--once", "--json", "--config", config + ".try"], capture_output=True, text=True)
    os.unlink(config + ".try")
    if "in the config file" in read.stderr: sys.exit("Your Arca does not take these settings. Update it, then run this again.\n" + read.stderr.strip())
    shutil.copy2(config, config + ".before-void")
    write(config, node, os.stat(config).st_mode & 0o777)
write(ours, {"origin": origin, "page": node["approvalOrigin"], "passkeys": os.path.join(node["stateDir"], "owner-passkeys"), "nodes": [{"name": name, "socket": node["listen"]["unix"], "tokenFile": token}]}, 0o600)
P
echo "Ready. Restart Arca and Void, then open $origin/matrix"
