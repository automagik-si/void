#!/bin/sh
# Claude Code status line: keeps the numbers Void shows around the ship (quota, context, cost), then prints the
# person's own status line, if they have one.
# usage: copilot-status.sh <file> [<the person's status line command>]
umask 077
status=$(cat)
printf '%s' "$status" >"$1.$$" && mv "$1.$$" "$1"
[ -n "$2" ] && printf '%s' "$status" | sh -c "$2"
exit 0
