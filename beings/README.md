# Portable Being Cards (`beings/`)

In **Void**, every human and AI agent is a portable **Being** — a plain folder containing a `card.json` (persistent identity, role, visual pet, office zone) and an ephemeral `runtime.json` (current terminal session, host, status, TTL).

Closing or replacing an agent session retires **only** `runtime.json` — the Being's identity, home position, and history persist cleanly across restarts and harnesses.

Copy any folder from `beings/examples/` into `~/.agents/beings/` (or set `VOID_BEINGS_DIR`) to spawn it into your local Void world.
