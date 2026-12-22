#!/bin/sh
# Claude Code hook: appends each event to the log Void follows, one JSON record per line.
# usage: copilot-hook.sh <log> <bun>
umask 077
event=$(cat)
{ flock 9; printf '%s\n' "$event" >&9; } 9>>"$1"
# Canvas patches are for Void, so the terminal leaves them out.
case "$event" in
  *'"hook_event_name":"MessageDisplay"'*)
    case "$event" in *'{\"op\":'*) printf '%s' "$event" | "$2" "$(dirname "$0")/copilot-hide-patches.mjs" ;; esac ;;
esac
# Always 0: exit code 2 would block the tool call this event is about.
exit 0
