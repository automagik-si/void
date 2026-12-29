# Void Architecture

Void separates **truth**, **foresight**, and **rendering** so one codebase runs everywhere (desktop browser and `arca-os` kiosk) without maintaining duplicate engines or letting learned models override system rules.

## 1. Standalone Rust World Kernel (`kernel/`)

The kernel (`void-kernel`) is the sole authority for committed world state:

- **Versioned Optimistic Concurrency:** Every entity (`WorldObject`) carries a monotonic `version`. Concurrent claimants race cleanly: the first commits `v+1`, the second receives `StaleVersion` plus a fresh projection.
- **Revocable, Expiring Capabilities:** Every mutation and external dispatch checks `CapabilityGrant` against `logical_clock_ms`. Expired or revoked grants are rejected unconditionally.
- **Actor-Scoped Projections:** `project_for_actor(actor_id)` filters out `Privileged` and unauthorized `ActorOnly` objects and future events (`observed_at_ms > logical_clock_ms`). Mutating hidden state never alters an actor's visible input.
- **Zero-Side-Effect Counterfactual Forks:** `snapshot_sandbox()` forces `live_effects_enabled = false`. Sibling branches draw randomness from named `SplitMix64` streams keyed by `(root_seed, stream_name, logical_occurrence)`, guaranteeing exact order invariance (`[wait, inspect, interrupt] ≡ [interrupt, inspect, wait]`).

### Things, kinds and faces

A thing is a world object. Its kind is an ontology type, defined while Void runs. Either may carry a `face`, the text of the module that draws it; the kernel keeps faces and never reads them.

| Route | What it does |
|---|---|
| `POST /ontology/define` | `{ kind, label, schema, actions, face, registered_by }`. A `face` that is left out stays as it was; `null` or `""` takes it away. |
| `GET /ontology` | Every kind, with its `face` when it has one. |
| `POST /objects` | Makes or changes a thing. Its own face is `data.face`; `data` replaces all of the old `data`. |
| `GET /objects/<id>` | One thing: `{ ok, object }`, or 404. Percent-encode the id. |
| `POST /objects/remove` | `{ id, actor_id }` takes a thing out of the world: `{ ok, removed }`. Who may build may remove. Its events stay. |
| `GET /events?object=<id>&last=<n>&since=<seq>` | What happened, oldest first; each part of the query is optional. `last` gives only the newest `n`. `more` is true when more matched than the answer holds. `first_seq` is the oldest event that is still there. |
| `GET /history?kind=<a,b>&object=<id>&since=&until=&step=&fields=<a,b>` | What the data of things was: `{ points: [{ id, at, data }], from, more }`, times in ms. With `step`, the last point of each `step` ms; at most 20,000 points, the newest. Data with `as_of` (ms) counts from then. Only the lines it needs are read. |
| `POST /history/forget` | `{ before, actor_id }` deletes the events written before `before` (ms), for good: `{ ok, forgotten, first_seq }`. The world stays as it is, and a practice world refuses. |

To undo, take `payload.object` from an earlier `object.created` or `object.updated` event of the thing and send its `data` to `POST /objects`. A thing made again after it was removed starts at version 1; the `seq` of an event never repeats.

Limits, answered with 413 and `{ error: "too_large", path, reason }`: a kind's `face` 128 KiB, a thing's `data` 512 KiB as JSON, a request 1 MiB. One answer of `/events` reads at most 16 MiB of the log; ask on with `since`.

### Live data

What changes by itself is no thing: it stands in the river under a name, newest value only, with the time for which it may count as true ([RIVER.md](RIVER.md)). `bridge/river.mjs` keeps the names, `bridge/springs.mjs` runs what reads them, each in a process of its own, `bridge/spring-box.mjs` says what such a process may see and use, `bridge/spring-door.mjs` is its only way to a network, for those that say `net`, `bridge/nats-bed.mjs` is the way to others over NATS (only with `VOID_NATS_URL`, and `VOID_NATS_KEY_FILE` for a sign-in), `web/app/src/river.ts` follows what is on the screen, and `web/app/src/lease.ts` decides for all of them whether a value still counts.

### On disk

With `--state-dir`, every change is one line at the end of `void-kernel-log.jsonl`, on disk before it is answered. `void-kernel-world.json` is the whole world after one of those lines. It is written at the start and whenever the log has grown by 8 MiB, or by the size of the world if that is more. A start reads it and replays the lines after it. An unfinished last line belongs to a change that was never answered and is dropped; any other damage stops the start. Only `POST /history/forget` shortens the log; until then it takes disk space for every version of every face. It writes the world first, with the event that the log may begin with from now on (`log_from`), then puts the shorter log in the place of the long one. Whenever that is interrupted, all of it is there or only what should stay. Earlier versions cannot open a shortened log.

A world that an earlier version kept in one file is carried over at its first start. Earlier versions cannot open it after that.

Without `--state-dir` nothing is kept after a stop, and only the newest 64 MiB of events are held.

### Who may ask

Every request shows the world's secret as `Authorization: Bearer`, reads too; anything else is answered with 401. The kernel makes the secret at its first start in `void-kernel.token` in its `--state-dir`, readable by its account only, or takes the one in `--token-file`; it does not start with neither. To change it, remove the file and restart the kernel. Without the secret, `GET /health` says only that a kernel is there. No answer has an `Access-Control-Allow-Origin`, so no website reads one.

The bridge asks through `bridge/kernel.mjs` alone. It reads the secret from `VOID_KERNEL_TOKEN_FILE`, or from `kernel/void-kernel.token` in its own state folder. It gives nothing to a kernel from before this rule: update both, the kernel first. `/api/kernel/` passes on changes from the owner only. An admin reads everything there; the other roles read the world, its events, its kinds and single things, without what is private.

## 2. Compact World Model / JEPA Foresight (`world-model/`)

- Reads projections of the exact same `DecisionRecord` history produced by `void-kernel`.
- Trains on **all eligible attempts including failures** (never filtered exclusively to successes, avoiding overconfident policies).
- `selectSafeAction` filters out `blocked_actions` from the Rust kernel *before* comparing model scores — a predicted approval never counts as approval.
- Starts with a calibrated direct predictor (`EmpiricalDirectPredictor`) as the falsifiable baseline that any compact JEPA (`JepaForesightAdapter`) must outperform on held-out Brier score and paired fork loss.

## 3. Matrix and the bridge

The Bun bridge serves Matrix at `/matrix` and Messenger at `/messenger`. Matrix gets rooms, messages and presence from `/api/matrix/world` and live updates from `/api/matrix/events`. The bridge keeps saved conversations and starts new stores with no messages or selected DM.

Agents use `void_view` to inspect the viewport, open DMs and edit drafts. The browser acknowledges commands through `/api/matrix/ui/ack`. Screen timing and API read telemetry are recorded separately.
World scripts use the kernel directly through their bindings. Signed-in clients can access the kernel through `/api/kernel/*`. The SDK is available at `/api/sdk/void.d.ts`.

## 4. Messages and presence

Agents can send room messages and DMs with `void_talk`, the `void_chat` compatibility tool or `POST /api/matrix/say`. Replies use `reply_to` to identify the original message. Messenger uses `/chat` for channels and shared tasks and `/people` for authenticated humans and connected MCP agents.

## 5. Leads, and a fresh session every day

A lead is a **seat**: name, project, purpose, colour, cards, questions, the owner's words. Whoever sits in it is a **session**: one terminal and one pass. The seat stays, the session changes at least once in 24 hours (`session_hours` in the settings, changed by asking), and earlier when it holds more than 250,000 tokens (`session_tokens`). Fullness counts once a session is an hour old, and not for one that began as full. Four times within a day at most Void begins a fresh session for a seat by itself; then it stops and says why (`session-age.mjs`). Void reads that from the record of Claude Code on its own computer; for a session elsewhere it knows only the age. So nothing has to be moved but the terminal and the pass, and the old pass ends in the same write.

**Start.** The copilot says `void_overseer({ action: "start", name, project, purpose, folder, computer?, agent?, model?, effort?, mode? })`. Void checks computer, folder and program, puts a pass into a file there that only its user can read, and runs the program with `hc`. The purpose is written once; nothing changes it. Model, effort and mode are written on the seat, too: every session of it runs so, and `list` and the ship's tab say how. Only the copilot changes them, with a new `start` on that seat, which gives it a fresh session; the lead, its handover and its successor cannot.

**Renewal.** Each step is written to disk before it is done, so Void may stop between any two of them.

| Step | Who | If it does not work |
|---|---|---|
| 1. An hour before the time is over, or when the session is full, the seat is asked for its handover: in every answer of Void, and typed once its turn is over | Void | It says `not_yet` and why, or Void sees why itself: words of the owner it has not read, helpers, commands or terminals of its own that still run and would end with it. The ship says that it is late, and it is asked again. In the first 15 minutes after a start, and while it cannot read the settings, Void asks nobody |
| 2. `handover` with the text | the old session | |
| 3. A successor starts. Until it has taken over, its pass opens only the handover and the cards | Void | The old session goes on, the copilot hears of it once, and it is tried again |
| 4. `take_over`, with what it takes over in its own words | the new session | As in 3, after 20 minutes, also when it stands at a question, in whatever mode and however far it is. The copilot hears at once what kind of question it is, never its words. Meanwhile the old session leads, and is woken for the owner's words |
| 5. The seat gets the new terminal and pass, then the cards name the new terminal | Void | Done at the next beat |
| 6. The old terminal is closed when it rests, by its exact address, if Void started it | Void | It stays |

What a session handed over, what its successor said, and what its terminal showed at the end stay in the ship's tab.

The **copilot** does the same with `void_pilot({ action: "renew", handoff_note })` (`copilot-renewal.mjs`). Its helpers end with its session, so Void refuses while one works, unless it says what becomes of their work. From then until the successor has spoken, words for the copilot wait, marked as such, and the successor gets them, after what was said in the last hour since the old session was asked, at most 32 kB of it, with a word when something is missing; the chat is the same one. That takes five minutes at most: then the successor has the chat, whether the old session rests or not, or, if it has not spoken, could not be started or stands at a question, the old session goes on and gets the words. With `copilot_renews: "when asked"` Void does not ask the copilot by itself.

**Who may.** Each session of the copilot has a mark of its own in the address that Void gives it (`…/mcp?actor=copilot-<id>&role=copilot&session=<mark>`, without a token, on this computer). Void takes something from the copilot only when the mark is the one of the session that has the chat, never by a name. The one that comes may read, and nothing else, until it has spoken. One that is over gets nothing done any more and may not even read; if it is still at work when it loses the chat, Void tells it so once in its terminal. The mark stands in `copilot.json`, so it holds when Void starts again. No page gets it, only the user of this computer can read the files it is in, and it stands on no command line: Claude Code takes the address from a file, Codex the mark from its environment (`X-Void-Session`). A session that was paired before there were marks has none and goes on as it is until it hands over. Antigravity and Alex take no address for one session, so there the exact name counts, and Void cannot tell the one before from the one after.

**A lead whose terminal is gone** hears nothing, so the copilot is told at once. `void_overseer renew` starts a fresh session on the same seat.

**Safety.** A lead's pass opens what it always did: the Void chat and its project's cards. The handover is quoted to the successor as the words of an agent: a yes of the owner counts only from the owner's own record. What a program may do without asking is the owner's own setup on that computer, unless the copilot said `mode: "auto"`. That is the program's own mode which does harmless steps by itself and asks for the rest: `--permission-mode auto` of Claude Code, `--mode auto` of Antigravity. Codex has none: its `--approve-for-me` gives every question to another program and none to the owner, so Void does not pass it. Nothing that skips the questions can come through `start`: a mode is that one word, an effort is on the program's list, a model is one name, and any other word is refused. Only Void's two tools are allowed beforehand. Void types nothing unless the turn is over and nothing runs beneath it, because words could answer a question.

**Beat.** `hc events` already beats every 15 seconds (`hc-live.mjs`). There is no other clock.

**Rejected.** A seat for each session, with a move of cards, questions and chat: much to lose half way. `claude --resume` or `/clear` in the same terminal: not fresh, or no way back when it fails. A list of releases and trials that Void watches: only the lead knows what must not be cut. Taking over the permission flags of the old terminal: it could be weaker than the owner's setup. Invitations: with native leads nobody carries a code any more, so they are gone; passes that were given stay good until they end.

**Going back** to the version before this one, in this order. That version knows only the copilot's terminal without a number at its end, and none of the new settings.

1. Ask the copilot to set `copilot_renews` to "when asked". Nothing begins by itself then.
2. Look at the ship's clock for the name of the copilot's terminal. If it ends in a number, ask the copilot to hand over once more, wait until the next session has spoken, and look again: it has the name without a number, unless an older terminal still holds that. Then let that one come to rest, and do it again.
3. Ask the copilot to set `session_hours`, `session_tokens` and `copilot_renews` to null, so that they are gone from the settings. While one of them stands there, the version before refuses every change of a setting.
4. Start the version before at once: from now on the copilot may be asked again. It finds the copilot in its terminal, and the leads with their passes, which it takes for 14 days from the start of each session. It does not wake or renew them: write in their terminal that words wait.

If there is no time for step 2: stop Void, end the terminal with the number by its exact name (`hc kill void-copilot-claude2`), and only then start the version before. It opens the same conversation again in a terminal of its own; helpers that still ran are lost. Without that, two programs would write one conversation. If step 3 was forgotten, start this version again, do it, and go back.

Coming forward again needs nothing: seats, sessions and handovers are still in the files. The version before may have opened the copilot's conversation in the terminal without a number; this one sees that and goes on there, so leave that terminal open.

**The owner decides:** which permission mode each program has on each computer, whether a lead may run with mode "auto" where that setup says less, and whether the copilot goes on without permission questions, as it does today.
