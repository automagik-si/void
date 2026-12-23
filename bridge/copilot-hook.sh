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
  # A subagent may not tick a result. If the check cannot run, such a call is refused, and nothing else is.
  *'"hook_event_name":"PreToolUse"'*)
    case "$event" in *'"agent_id":'*) case "$event" in *'__void_view"'*) case "$event" in *result*)
      printf '%s' "$event" | "$2" "$(dirname "$0")/copilot-no-tick.mjs" ||
        echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Void could not check this call, so it is refused. Only the copilot ticks a result."}}'
    ;; esac ;; esac ;; esac ;;
  # Every subagent learns from its first second how to speak on its own card (crew.mjs reads the lines).
  *'"hook_event_name":"SubagentStart"'*)
    echo '{"hookSpecificOutput":{"hookEventName":"SubagentStart","additionalContext":"A person who does not code reads your card. Before each larger step, write in your reply a line `Now: …`: one short sentence on what you are doing and why it matters, in the language of your brief, with no file names, commands or technical words. When there is something real to count, never a guess, write `Number: 12 of 40 | pages read` (`-` as the number removes it). When a page can be watched, write `Preview: http://127.0.0.1:<port>/`, and leave its server running after you end (`setsid`)."}}' ;;
esac
# Always 0: exit code 2 would block the tool call this event is about.
exit 0
