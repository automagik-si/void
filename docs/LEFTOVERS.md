# Leftovers to remove

This is the work list for taking retired ideas out of Void. Strike a row by deleting it in the commit that removes the code. The last commit deletes this file.

## Decided on 22 December 2026

These rules win over the verdict in a row.

**Stays**

- Rooms and messages: server, page, tools (`void_talk`, `void_chat`), `/messenger`, `/chat`, people, DM links and everything stored. They will be built anew later.
- Invites, guests, agent pairing and claims, `scripts/void-join.mjs`.
- Scripts in the world: `void_script`, `bridge/world-script.mjs`, the sandbox, the SDK and its routes.
- Live voice and the voice plugin. The `arca-fleet` plugin.
- `void_pilot` and `void_view` as they are, except for operations whose target is gone.
- All of `kernel/`: borders, visitors, peers, treaties, governance and forks. Void becomes a world of many spaces, and that is where sharing starts.

**Goes**

- Every row marked **remove**.
- `web/xr/` and its routes, whatever the row says.
- Stations, offices, world artifacts and world forks in the bridge and the page, whatever the row says.
- The federation routes of the bridge and `web/matrix/federation-layer.*`.
- On the page: flying ships, WASD, offices, the metal, fork and squad panels, and the `VoidPetStudio` hooks.
- Last, once every copilot has its own pet: `clay.js`, the old hulls in `ships.js`, `fleet.js` and `ships/*.png`.

## The audit

**Start with the retired native host.** All 15 calls to `rpcVoid` are in `bridge/void-bridge.mjs`. Remove its four HTTP handlers and the side effects on Messenger, login, logout and MCP sessions together. Keep the purpose guest’s `/run/void.sock`, Arca approval calls and kernel HTTP.

| Verdict | Findings | Lines reviewed | Meaning |
| --- | ---: | ---: | --- |
| **remove** | 46 | 833 | Retired dependency, obsolete claim or redundant path. Preserve any shared behavior named in the row. |
| **ask** | 59 | 3824 | Confirm a product choice, stored data or external usage before changing it. |
| **keep** | 60 | 4633 | Living dependency or coverage that still protects one. |
| **total** | 165 | 9290 | Distinct source lines in the rows below. |

**Decisions that affect several rows**

- **DM support.** The bridge still writes Matrix messages after recording copilot replies. Two generated prompts name the hidden `void_chat` alias. Keep reply capture, identity checks and events if rooms go.
- **Stations and forks.** The loaded command palette shares a file with Workbench shortcuts. It loads artifacts, polls stations and can request a kernel fork. Decide on these controls separately from Rust simulation.
- **XR and federation.** The Quest page imports three missing office assets. Decide whether to restore the page. The federation browser script exists but is absent from the current entry page. The kernel integration tests call the kernel directly.
- **MCP compatibility.** Normal discovery lists seven tools. Dispatch also recognizes five compatibility aliases and five retired names that return an error. Practice exposes three tools separately. Check external clients before retiring public names or routes.

### Scope and method

Static audit of 81 tracked files under `bridge/`, `scripts/`, `plugins/`, `beings/`, `docs/` and `web/xr/` at `0fcc76c`. Each row counts inclusive physical lines, including comments and blanks inside the cited ranges. Rows group related definitions, routes or actions with a common verdict. Sizes measure the code and prose reviewed. Some recommendations affect only part of a line. Caller citations add no lines. No runtime traffic or external installations were checked.

1. Enumerate with `git ls-files bridge scripts plugins beings docs web/xr`. Search tracked files at that revision with `git grep -nE 'rpcVoid|void[.]sock|pet|squad|office|station|dm:|fork|metal|federation'`.
2. Enumerate handlers with `rg -n 'url[.]pathname|handleHttp|case "void_|name: "void_' bridge plugins`. Trace literal routes, symbols and file names across the repository, for example `git grep -nF '/api/metal'`. Inspect dynamic loading, generated prompts and tests separately.
3. Check browser reachability against `web/matrix/index.html:161-176`, its DOM, dynamic imports and `web/app/src/`. “No caller” means no matching in-tree consumer found beyond the definition, registration or documentation. Test calls and manual examples are identified explicitly.

**Caller key** — B = `bridge/void-bridge.mjs`, M = `bridge/matrix-backend.mjs`, A = `bridge/auth.mjs`, X = `web/xr/index.html`. Under `web/matrix/`, Matrix = `matrix.js`, World = `world-layer.js`, Federation = `federation-layer.js`, Copilot = `copilot.js`, Workbench = `workbench.js`. Bare bridge module and test names are relative to `bridge/`.

### Native host and socket side effects

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:22,100,376-422` | Node net client, VOID_SOCK or ARCA_VOID_SOCK override, default /tmp/void.sock | All 15 rpcVoid calls below. B:889 declares the native app retired. No tracked listener. | 49 | **remove** |
| `bridge/void-bridge.mjs:373,2573` | SOCK_PATH fields socket in telemetry and sock in health | B:1425,1581,2630 consume the summary. deploy/arca/void-node.json:30 probes health. Drop just the obsolete fields so both responses still work. | 2 | **remove** |
| `bridge/telemetry.test.mjs:26` | VOID_SOCK absent-host override | Test setup at 23. Remove only the override once rpcVoid goes. Retain host and port. | 1 | **remove** |
| `bridge/void-bridge.mjs:479-485` | chat_sync at 483 mirrors messages, tasks and people | syncMessengerToVoid from B:544,1663,1892,2733. Errors ignored. | 7 | **remove** |
| `bridge/void-bridge.mjs:531-544` | Sender bubble agent_upsert at 532 and chat sync | postChatMessage B:487 via POST /chat at 2641. Leave message storage alone. | 14 | **remove** |
| `bridge/void-bridge.mjs:576-585` | Doctor thinking avatar agent_upsert | B:556 when the Doctor target is set. Separate from hc send at 559. | 10 | **remove** |
| `bridge/void-bridge.mjs:858-874` | touchSessionPresence calls agent_upsert at 861 | Definition only. No caller. | 17 | **remove** |
| `bridge/void-bridge.mjs:1662-1663` | MCP join agent_upsert and sync | initialize B:1596. Matrix already upserts the actor above it. | 2 | **remove** |
| `bridge/void-bridge.mjs:1890-1893` | Last session agent_leave at 1891 and sync | POST /auth/logout B:1887. Preserve session cleanup and presence refresh. | 4 | **remove** |
| `bridge/void-bridge.mjs:2720-2733` | Human agent_upsert at 2721 and awaited sync | OIDC callback B:2710 after authentication. Preserve redirect and cookie. | 14 | **remove** |
| `bridge/void-bridge.mjs:2782-2784` | MCP departure agent_leave at 2783 | DELETE /mcp B:2779. Preserve disconnectActorMcp and practice.leave. | 3 | **remove** |
| `bridge/void-bridge.mjs:2510-2530` | /world aggregates state, metal and term_read at 2513–15. Missing host gives 503. | No bridge client. X:358 uses /api/matrix/world. Kernel has its own /world at kernel/src/server.rs:958. | 21 | **remove** |
| `bridge/void-bridge.mjs:2533-2550` | POST /xr/pose sends agent_upsert at 2536 and reports success even on failure | No caller in XR or elsewhere. | 18 | **remove** |
| `bridge/void-bridge.mjs:2552-2567` | POST /squad/spawn summons a native terminal at 2562 and optionally upserts a pet at 2564 | No caller. Matrix:1652 targets a different handler. | 16 | **remove** |
| `bridge/void-bridge.mjs:2627-2629` | /state forwards state at 2628 and returns 503 without the host | No caller. MCP void://state uses Matrix at B:1572. | 3 | **remove** |
| `bridge/vm/init:19` | Guest vsock relay to /run/void.sock | Purpose VM boot. Guest listener in bridge/vm/guest.mjs:72 uses a separate path and protocol. | 1 | **keep** |

## Actors, offices, squads and direct messages

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:288` | PETS_DIR asset path | Definition only. No tracked assets/pets tree. | 1 | **remove** |
| `bridge/void-bridge.mjs:767-774,808-856,1596-1661` | Being lookup, client pet guesses, session identity and Matrix presence | B:1061 tool dispatch, 1610 initialize, 2844 kernel join. Copilot eject still matches actor.pet at 1155. | 123 | **keep** |
| `bridge/auth.mjs:388,465,496,563,602,616,633,684,714,734` | Pet metadata in login, pairing and agent records | B:838,1614,1943 and M:138,162 read it. Migrate identity fallbacks first. | 10 | **keep** |
| `bridge/auth.mjs:783-789` | Invite page avatar picker | Join form A:781 via B:2662. B:2699 already defaults to human. Retain the sign-in form. | 7 | **remove** |
| `bridge/matrix-backend.mjs:28,58-77,123-182,231-317` | Disk reader, paired identities, human presence and actor registry | B:169,770,1610,2027. Reads ~/.agents/beings or override, never automatically loads the repo examples. | 168 | **keep** |
| `bridge/matrix-backend.mjs:78-82,85-122,318-324` | Seed and reload cards with pet, office_zone, runtime and home | M:121 startup and M:319 reload, B:2095, station-context.mjs:84. Check installed cards before changing fields. | 50 | **ask** |
| `bridge/void-bridge.mjs:2092-2097` | /api/beings and POST /api/beings/reload | No repo client. Confirm external card management. | 6 | **ask** |
| `bridge/matrix-backend.mjs:183-230,327-332` | Office anchors, movement and default rooms including metal-river | B:263,1103,1218 and bridge/void-mcp-v2.test.mjs:62. Distinguish room IDs from metal sampling. | 54 | **ask** |
| `bridge/matrix-backend.mjs:1300-1357` | spawnHcSquadMember launches an ephemeral worker and assigns a pet | Only B:2079. Keep the shared MCP launch builder and PTY handlers on either side. | 58 | **remove** |
| `bridge/void-bridge.mjs:71,2077-2080` | POST /api/matrix/squad for hc workers | Matrix:1652 behind the missing squad-menu and btn-squad at 1603. bridge/practice.test.mjs:107 checks denial. Workbench:15 uses copilot and purposes. | 5 | **remove** |
| `bridge/matrix-backend.mjs:1267-1299` | Scoped harness MCP launch options | scripts/void-join.mjs:40, M:1308,1319, B:2090 and matrix-backend.test.mjs:318. Check CLI users. | 33 | **ask** |
| `bridge/void-bridge.mjs:2081-2091` | POST /api/matrix/leave and /api/mcp/join-config | scripts/void-join.mjs:48 calls leave but builds config locally. No join-config client found. | 11 | **ask** |
| `bridge/matrix-backend.mjs:31,334-357,373-377,379-546,572-715,717-769,860-920` | Room and DM persistence, pair IDs, reply timers, hc prompts and unfocus | B:279,1330,1342,1505,2029,2037,2059. M:494,805 instruct agents to reply via void_chat. Decouple from copilot delivery first. | 456 | **ask** |
| `bridge/matrix-backend.mjs:358-372` | Fabricated Antigravity welcome DM and selected conversation | M:377 loads these defaults if reading the store fails outside empty mode. Initialize with no messages or conversation, preserving existing histories. | 15 | **remove** |
| `bridge/matrix-backend.mjs:770-859` | Special Alex CLI delivery path and automatic reply from stdout | M:769 iterates DM targets. Requires a matching harness, no hc_id and an installed binary at 771–776. Verify installed cards independently of the Alex copilot. | 90 | **ask** |
| `bridge/matrix-backend.mjs:547-571` | Viewer identity and browser attribution | B:2037–58 handles browser messages. Preserve identity checks while any writer exists. | 25 | **keep** |
| `bridge/matrix-backend.mjs:378,716,922-925` | Unused manual-send timestamp and shouldMirrorTranscriptReply | B:68 imports it without calling. Copilot has separate stream logic in bridge/copilot-stream.mjs:395. | 6 | **remove** |
| `bridge/void-bridge.mjs:48,68,76` | Unused imports listAgentTokens, shouldMirrorTranscriptReply and UI_OPS | No references after import. Keep UI_OPS in M:1027 where dispatch checks it. | 3 | **remove** |
| `bridge/auth.mjs:277-280,294,396` | DM address filter and return link through OIDC | B:1878,2701, Matrix:236,255 and bridge/identity.test.mjs:88. Decide on saved links before dropping the query. | 6 | **ask** |
| `bridge/void-bridge.mjs:1055-1060,1282-1300,1329-1343` | DM resolution, rooms, draft, Matrix delivery and reads inside void_talk | B:278 and skills/void/SKILL.md:17. Preserve copilot record and voice before separating the message path. | 40 | **ask** |
| `bridge/void-bridge.mjs:2037-2076` | POST /api/matrix/say, /api/matrix/unfocus and /api/matrix/walk | Matrix:1010,418,1863, X:453, scripts/matrix-office.mjs:52 and M:494. Still referenced by browser and agent replies. | 40 | **ask** |
| `bridge/void-bridge.mjs:1991,2019-2036` | /api/matrix/events and /api/matrix/world feed | Matrix:1406,718 and X:390,358. Retain SSE for living features even if thread fields go. | 19 | **keep** |
| `bridge/matrix-backend.mjs:1103-1236` | Event broadcast, activity and SSE connections | B:124,135,142,156,164,1991 distribute copilot, approvals, canvas, purpose and plugin updates. | 134 | **keep** |
| `bridge/matrix-backend.mjs:1239-1248` | All hc terminals in world snapshot | B:2030 and scripts/matrix-office.mjs:13. Workbench:86 builds its own list. | 10 | **ask** |
| `bridge/matrix-backend.mjs:1249-1266,1358-1421` | Actor disconnect and PTY WebSocket transport | B:2780,2914 and Workbench:227. Independent of squad creation. | 82 | **keep** |
| `bridge/matrix-backend.mjs:83-84` | Reads tasks.json into an unused local | seedDefaultActors M:121,319. No subsequent read of tasks. | 2 | **remove** |

## MCP tools and UI commands

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:785-806,891,1045,1061-1066,1676-1683,2752-2781,2785-2885` | GET, POST and DELETE /mcp, auth, SSE, dispatch and kernel registration | bridge/copilot.mjs:549 supplies the URL. B:1681 dispatches by name even for unlisted cases. | 169 | **keep** |
| `bridge/void-bridge.mjs:1788-1805` | --stdio transport to the same dispatcher | No tracked launch found. Confirm locally configured clients. | 18 | **ask** |
| `bridge/void-bridge.mjs:1672` | Initialization instructions lead with pilot movement and panels | B:1596 sends to normal MCP clients. Align with final tool list. | 1 | **ask** |
| `bridge/void-bridge.mjs:892-918,1070-1095,1105-1136` | void_sense world, actors, viewport, screenshot and clients | bridge/copilot.mjs:515 and skills/void/SKILL.md:18–19. World embeds stations and artifacts at 1129–30. | 85 | **keep** |
| `bridge/void-bridge.mjs:1096-1104` | void_sense stations, artifacts and rooms | B:901 advertises scopes. No explicit client for these scopes found. Coordinate default world output. | 9 | **ask** |
| `bridge/void-bridge.mjs:596-764` | X11 screenshot and window lookup | B:1076,1542. Separate capture path with no rpcVoid dependency. | 169 | **ask** |
| `bridge/void-bridge.mjs:919-944,1137-1163` | void_pilot schema, inference and eject with handoff | bridge/copilot.mjs:518,567 and copilot.test.mjs:80. Retain eject when narrowing schema. | 53 | **keep** |
| `bridge/void-bridge.mjs:1165-1278` | void_pilot where, follow, dock, fly_to and emote | skills/void/SKILL.md:20–21, B:1672. Confirm whether agent motion remains supported. | 114 | **ask** |
| `bridge/void-bridge.mjs:945-969,1279-1281,1301-1328` | void_talk say and speak, copilot reply capture and voice | bridge/copilot.mjs:515, copilot-stream.mjs:395 and B:125. Matrix thread work split above. | 56 | **keep** |
| `bridge/void-bridge.mjs:970-991,1345-1347` | void_view canvas, canvas_draw, canvas_show, canvas_move and canvas_remove | web/app/src/catalog.ts:60,67 and skills/void/SKILL.md:27–29. Canvas handles these before UI dispatch. | 25 | **keep** |
| `bridge/void-bridge.mjs:1348-1366` | void_view read_state, frame_office, open_dm, close_dm, toggle_25d and drafts | B:979 schema and Matrix:1279–1320. World:292 still frames stations. Decide which operations to expose. | 19 | **ask** |
| `bridge/matrix-backend.mjs:936-937` | toggle_metal and toggle_fork allowed commands | B:979 also lists both. Matrix:1281–90 targets absent cards. Drop corresponding enum entries and fake fixtures together. | 2 | **remove** |
| `bridge/matrix-backend.mjs:927-935,938-1102` | UI clients, command dispatch and acknowledgment timers | B:1079,1289,1350,1547,2002. Preserve for viewport reads and drafts while those remain. | 174 | **keep** |
| `bridge/void-bridge.mjs:1995-1999` | POST /api/matrix/ui/ack | Matrix:1351 responds to commands. | 5 | **keep** |
| `bridge/void-bridge.mjs:1992-1994,2000-2018` | GET /api/matrix/ui/clients and POST /api/matrix/ui | docs/ARCHITECTURE.md:52 documents POST. No direct app caller for either. MCP uses dispatchUiCommand directly. | 22 | **ask** |
| `bridge/void-bridge.mjs:992-1023,1368-1410,1424-1426` | void_admin invites, people, pairing, spaces and telemetry | skills/void/SKILL.md:25 and bridge/copilot-stream.mjs:39. Separate task and simulator actions below. | 78 | **keep** |
| `bridge/void-bridge.mjs:1411-1423,1519-1531` | task_add and task_done in void_admin and void_chat | B:1001 exposes tasks. No explicit tool consumer found. Same store as /chat, separate from purposes. | 26 | **ask** |
| `bridge/void-bridge.mjs:1427-1440` | void_admin artifact_drop, artifact_list, artifact_resolve and fork | B:1001 advertises them. World:128,193 uses HTTP instead. Check MCP clients. | 14 | **ask** |
| `bridge/void-bridge.mjs:1024-1043,1442-1455` | void_script run, list, stop and traces | bridge/copilot.mjs:515, skills/void/SKILL.md:23, bridge/access.test.mjs:83 and copilot-stream.mjs:38 label. Public SDK exists. | 34 | **ask** |
| `bridge/void-bridge.mjs:1044,1067-1068` | void_purpose schema registration and call | bridge/purposes.mjs:38,307,666 and README.md:92. Used for purpose control and answers. | 3 | **keep** |
| `bridge/void-bridge.mjs:888-889,1456-1469` | Unlisted void_state, void_scene, void_term, void_run and void_decide return retired_native_socket | No active caller found. B:1681 accepts old names. Cheap migration hint with zero socket I/O. | 16 | **keep** |
| `bridge/void-bridge.mjs:1471-1518,1532-1533` | Unlisted void_chat send, read, rooms, pair and walk | M:494,805 actively generate reply instructions. Change prompts before retiring this alias. | 50 | **ask** |
| `bridge/void-bridge.mjs:1534-1540` | Unlisted void_invite | README.md:27 advertises it. No code caller found. Migrate external clients to void_admin. | 7 | **ask** |
| `bridge/void-bridge.mjs:1541-1542` | Unlisted void_screenshot alias | No caller. B:1076 already offers screenshot via void_sense. | 2 | **remove** |
| `bridge/void-bridge.mjs:1543-1563` | Unlisted void_ui, including list_clients | docs/ARCHITECTURE.md:52 and README.md:37. M:802 names a separate desktop tool. Check older clients. | 21 | **ask** |
| `bridge/void-bridge.mjs:1564-1565` | Unlisted void_telemetry alias | No caller. B:1424 implements void_admin telemetry. | 2 | **remove** |
| `bridge/void-bridge.mjs:1047-1053,1571-1584,1684-1694` | void://state, messenger, people, telemetry and ontology resources plus subscription | B:547 sends messenger updates. No tracked resource reader found. Confirm subscribers before removing. | 32 | **ask** |
| `bridge/practice.mjs:1-172` | Isolated practice void_sense, void_object and void_talk with its own DM channels | B:112,1677,1680 and bridge/practice.test.mjs:72. Kernel practice mode has a separate allowlist. | 172 | **keep** |

## Messenger and legacy metadata

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:8,10-11,15-16` | Header advertises avatar pets, #metal, #squad, void_ui and GET and POST /tasks | No /tasks handler or client. Correct the stale descriptions while keeping the login and MCP routes. | 5 | **remove** |
| `bridge/void-bridge.mjs:291-292,424-454,487-530,546-552,586-590` | Messenger JSONL, shared tasks, mention parser and /task handling | B:2641,1414,1522,1579,2668. Join page reads recent messages. Check stored data and guest use. | 89 | **ask** |
| `bridge/void-bridge.mjs:289,553-575` | Optional Doctor hc forwarding | Human /chat posts via B:556 when VOID_DOCTOR_HC or ARCA_VOID_DOCTOR_HC is configured. Confirm deployment. | 24 | **ask** |
| `bridge/void-bridge.mjs:458-471,476-478,2632` | /people and buildPeopleList combining sessions with older identities | B:1398,1538,1579,2637,2668. bridge/access.test.mjs:97 checks HTTP headers. | 18 | **ask** |
| `bridge/void-bridge.mjs:472-475` | Hard-coded Doctor and Alex in people list | buildPeopleList B:458. Remove synthetic entries only, preserve real identities. | 4 | **remove** |
| `bridge/void-bridge.mjs:1712-1722,1723-1785,2635-2652,2747-2751` | /messenger page, GET and POST /chat, MCP notifications | Inline fetch B:1758,1778 and OIDC A:291. bridge/access.test.mjs:62 covers sign-in. No copilot dependency found. | 97 | **ask** |
| `bridge/void-bridge.mjs:878-884,2631` | /ontology serves static pet and MMO claims | B:1582 also returns it. World:385 uses /api/kernel/ontology. Remove corresponding resource entry with this copy. | 8 | **remove** |
| `bridge/void-bridge.mjs:290,297-372,374-375,2630` | /telemetry latency recording and summaries | B:1356,2034,1425 and bridge/telemetry.test.mjs:56–62. Socket samples can disappear independently. | 80 | **keep** |

## Stations, artifacts, forks and metal

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/station-context.mjs:1-148` | Group cards by room and office, sample Git status and compute collision radar | B:169 and bridge/world-sim-v2.test.mjs:36. Line 91 requires office data and home coordinates. | 148 | **ask** |
| `bridge/void-bridge.mjs:167-170,2437-2439` | GET /api/world/stations and getLiveStations | World:365,417,420 refresh on mount and timer. B:226,1097,1129,1220,1428 use snapshots even without UI. | 7 | **ask** |
| `bridge/world-artifacts.mjs:1-122` | Persist station beacons including fork summaries | B:183,281,1100,1428 and bridge/world-sim-v2.test.mjs:14. Separate from canvas cards. | 122 | **ask** |
| `bridge/void-bridge.mjs:183-186,2440-2463` | GET and POST /api/world/artifacts and POST /api/world/artifacts/resolve | World:375 reads and :193 resolves. No direct POST creator found. B:1428 uses the store directly. | 28 | **ask** |
| `bridge/void-bridge.mjs:172-181,2485-2496` | Contextual /api/sim/fork with station Git data | World:128 sends POST, X:380 references it, Matrix:1189 guards a missing panel. B:282,1437 also call the wrapper. | 22 | **ask** |
| `bridge/matrix-backend.mjs:33-37,1558-1757` | runThreeFutureFork calls kernel HTTP then CLI, with a local JS simulation fallback | B:175 and bridge/matrix-backend.test.mjs:311. Confirm bridge simulation support independently of kernel forks. | 205 | **ask** |
| `bridge/matrix-backend.mjs:1422-1557,1759-1760` | Metal River /proc and GPU sampler, including unconditional warmup | B:2499 and module import M:1760. Living machine cards use fleet-watch and server-watch. | 138 | **remove** |
| `bridge/void-bridge.mjs:73,2497-2502` | /api/metal | Matrix:1152 returns without m-cpu. X:373 is behind broken imports and reads flat fields at 231–34 instead of nested metrics. Retire with that panel. | 7 | **remove** |

## Federation and world scripts

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:208-217,2098-2110` | Shared fetchJsonSafe and /api/kernel/* proxy | B:2853 registers beings with the kernel. World:385 fetches ontology. bridge/access.test.mjs:105–110 checks forwarding. | 23 | **keep** |
| `bridge/void-bridge.mjs:218-220,2111-2130` | Node endpoint validator and GET /api/federation/mesh | Federation:655 only. Validator also used by the other federation routes below. Remove as a group. | 23 | **remove** |
| `bridge/void-bridge.mjs:2131-2169` | POST /api/federation/link, optional reverse link | Federation:612 only. scripts/world-mesh-dev.sh:61 goes straight to kernel peers. | 39 | **remove** |
| `bridge/void-bridge.mjs:2170-2220` | POST /api/federation/cross, border crossing and departure | Federation:194 only. Preserve kernel border behavior. | 51 | **remove** |
| `bridge/void-bridge.mjs:2230-2247` | POST /api/federation/appearance | No client. B:238 calls the kernel directly. | 18 | **remove** |
| `bridge/void-bridge.mjs:2248-2264` | POST /api/federation/messages | Federation:326 only. Separate from copilot messages. | 17 | **remove** |
| `bridge/void-bridge.mjs:2265-2282` | POST /api/federation/objects | No client. B:235 writes directly to kernel. | 18 | **remove** |
| `bridge/void-bridge.mjs:2283-2298` | POST /api/federation/governance | Federation:576,598 only. B:247–48 uses kernel directly. | 16 | **remove** |
| `bridge/void-bridge.mjs:188-206,222-283` | Script bindings for ontology, peer links, governance, flight, DMs, artifacts and forks | createScriptEngine B:222 used at 1445–48 and 2465–83. Removing HTTP federation wrappers leaves these bindings. | 81 | **ask** |
| `bridge/void-bridge.mjs:2221-2229,2464-2484` | /api/sdk/void.d.ts, GET and POST /api/world/scripts, /api/world/scripts/stop and /api/world/traces | Federation:370,387, sdk/void.d.ts:5 and bridge/access.test.mjs:74–77. No app client for stop or traces found. | 30 | **ask** |
| `bridge/world-script.mjs:1-352` | Script lifecycle, reactive ticks and trace log | B:222,1448,2469 and bridge/world-sim-v2.test.mjs:76. Confirm SDK and MCP support first. | 352 | **ask** |
| `bridge/script-sandbox.mjs:1-125` | Isolated QuickJS worker and allowed operations | bridge/world-script.mjs:29,277. Keep isolation as long as scripts run. | 125 | **keep** |
| `bridge/package.json:3,6` | QuickJS dependencies | bridge/script-sandbox.mjs imports them at 7,9. Only reconsider with the worker. Preserve xterm at 4–5. | 2 | **ask** |

## Living routes and adjacent interfaces

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/void-bridge.mjs:1828-1836,1851-1877,1880-1889,1894-1896` | Origin and session checks, /auth/session, /signin, page redirects and /auth/logout | Matrix:1413 and web/matrix/index.html:102. Revisit exceptions if endpoints retire. | 49 | **keep** |
| `bridge/void-bridge.mjs:1926-1954,2653-2671,2674-2719,2734-2745` | /.well-known/oauth-protected-resource (also /mcp suffix), /auth/agent/pair and /auth/agent/pair/poll, /invites, /join/*, /auth/window, /auth/oidc/start and /auth/oidc/callback | Matrix:1707,1722,1748, A:137,291 and web/matrix/signin.html:26. Keep sign-in through removal of avatar writes. | 106 | **keep** |
| `bridge/void-bridge.mjs:776-784,2575-2626` | One-time /api/agent/mint-claim and /api/agent/claim handoff | bridge/mcp-auth.test.mjs:185,194,204,237 only direct calls found. Confirm outside agent onboarding. | 61 | **ask** |
| `bridge/void-bridge.mjs:1955-1990` | /, /matrix, /matrix/*, /ds/*, /vendor/xterm/* and /voice-capture.js assets | web/matrix/index.html:7–17,161–176 and alex-live-voice.js:572. Serves the built chat and terminals. | 36 | **keep** |
| `bridge/void-bridge.mjs:1899-1907` | /ws/hc/* terminal upgrade | Workbench:227, Copilot:611 and Matrix:871. Essential even without squads. | 9 | **keep** |
| `bridge/void-bridge.mjs:1908-1924,2891-2934` | /v1/live voice WebSocket and upstream bridge | Copilot:279 loads web/matrix/alex-live-voice.js:490. Keep PTY fallback too. | 61 | **keep** |
| `bridge/void-bridge.mjs:2299-2329` | GET /api/plugins, POST /api/plugins/toggle and plugin, purpose, canvas, approval and monitor dispatch | Copilot:64,1041 and the handlers below. B:161 configures runtime discovery. | 31 | **keep** |
| `bridge/plugins.mjs:1-138` | Directory discovery, dynamic imports and capability switches | B:161,1311,2312. Lines 40–45 explain why named imports alone miss plugins. | 138 | **keep** |
| `bridge/void-bridge.mjs:147-151,2330-2337` | GET /api/spaces and active workspace | Copilot:1040 and B:1916,2409 use the active folder. | 13 | **keep** |
| `bridge/void-bridge.mjs:2338-2355` | POST /api/spaces and /api/spaces/select | No app writer found. B:1390 creates through the manager directly. Confirm external workflows. | 18 | **ask** |
| `bridge/spaces.mjs:1-189` | Space manager and storage | B:147,1387,1390,2409. Required for active copilot workspace. | 189 | **keep** |
| `bridge/void-bridge.mjs:2356-2364,2387-2427,2433-2436` | /api/copilot GET, POST, DELETE plus stats, cancel, status, preflight, login, launch and message | Copilot:693,735,751,769,893,1024,1039,1143 and web/matrix/dock.js:86. web/app/src/registry.tsx:9 sends messages too. | 54 | **keep** |
| `bridge/void-bridge.mjs:2365-2386,2428-2432` | /api/copilot/history, /api/copilot/eject, /api/copilot/activity and /api/copilot/say | No literal app caller found. B:1157 and 1307 use the manager directly. Check integrations before pruning HTTP aliases. | 27 | **ask** |
| `bridge/void-bridge.mjs:2569-2572,2574` | /api/version and /health | Matrix:1389 polls for updates. deploy/arca/void-node.json:30 probes health. | 5 | **keep** |
| `bridge/purposes.mjs:37-68,666-694` | void_purpose and /api/purposes including plan, launch, answer, stop, move, dismiss and preview | B:1068,2322, web/matrix/purposes.js:271,506,609 and Workbench:366. | 61 | **keep** |
| `bridge/canvas.mjs:217-236` | void_view and /api/canvas including move, measure, remove, view and place | B:1346,2324, web/app/src/main.tsx:45,56 and web/matrix/purposes.js:642. | 20 | **keep** |
| `bridge/approvals.mjs:145-158` | /api/approvals, approve and decline | B:2326 and web/app/src/approvals.tsx:23,37. | 14 | **keep** |
| `bridge/fleet-watch.mjs:98-103` | /api/fleet machine samples | B:2328 and web/app/src/fleet.tsx:45. | 6 | **keep** |
| `bridge/server-watch.mjs:251-256` | /api/server local program samples | B:2328 and web/app/src/fleet.tsx:52. | 6 | **keep** |

## Plugins and scripts

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `plugins/arca-fleet/plugin.mjs:1-138` | Arca node discovery and callArcaSocket MCP client | bridge/approvals.mjs:17,55 and bridge/fleet-watch.mjs:7,49 import directly. Arca sockets serve living features. | 138 | **keep** |
| `plugins/arca-fleet/plugin.mjs:139-295` | Inspection and proposals via /api/arca/nodes and /api/arca/propose at 270,279 | Plugin host loads by directory. bridge/arca-fleet.test.mjs:47,56 calls helpers. No app HTTP caller found. Confirm external proposal use. | 157 | **ask** |
| `plugins/alexandria-voice/plugin.mjs:1-321,369-402,412-423,508-519` | Voice runtime, /api/voice/config, /api/voice/transcribe and /api/voice/audio/* | Copilot:80,196,1042,1090, B:1315,1917. Audio URL built at 311. | 379 | **keep** |
| `plugins/alexandria-voice/plugin.mjs:322-368,403-411,424-507` | voiceChatTurn and /api/voice/status, /api/voice/speak, /api/voice/converse | bridge/plugins.test.mjs:31 exercises disabled speak. No direct client found for status or converse. B:1315 calls synthesis directly. | 140 | **ask** |
| `scripts/matrix-office.mjs:1-59` | Manual seating tool writes pet and office cards and teleports hc actors | Only self example and scripts/pii-check.sh:10 scan path. Uses B:2019,2062. Existing cards remain on disk. | 59 | **remove** |
| `scripts/pii-check.sh:1-19` | Repository scan explicitly lists matrix-office.mjs at 10 | package.json:21. Adjust the single path with office removal. | 19 | **keep** |
| `scripts/void-join.mjs:1-56` | Manual Claude or Codex MCP guest launcher, leave on exit | Only own usage examples at 10–11. Calls M:1267 and B:2081. Confirm guest use. | 56 | **ask** |
| `scripts/world-mesh-dev.sh:1-99` | Two kernel servers, office theme, links, governance and sample objects | Manual only. Lines 61–95 call kernel directly. Check need for a federation demo. | 99 | **ask** |
| `scripts/practice-space.mjs:1-125` | Practice kernel and isolated MCP bridge launcher | README.md:138 and bridge/practice.test.mjs:13. Writes per-actor client config at 51. | 125 | **keep** |
| `scripts/arca-approvals.sh:1-80` | Approval window and local TLS setup | README.md:85 and B:286. Manual setup for living approvals. | 80 | **keep** |
| `scripts/vm-setup.sh:1-65` | Build purpose VM assets | README.md:113 and bridge/purpose-vm.test.mjs:2. Independent of mesh demos. | 65 | **keep** |
| `scripts/land.sh:1-50` | Land commits through the local Lander | README.md:145,172. Operational script unrelated to retired UI. | 50 | **keep** |

## Being cards, documentation and XR

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `beings/README.md:1-7` | Manual card installation and persistence claims | README.md:41 links directory. M:28,58,87 reads external cards and skips human seeds. Correct the promise about any folder. | 7 | **ask** |
| `beings/schema.json:1-25` | Card schema requires pet at 5 and exposes office_zone at 16 | No validation import found. M:64 parses JSON directly. Check external producers before changing contract. | 25 | **ask** |
| `beings/examples/builder-agent/card.json:1-14` | Builder pet and lab office at 9,11 | Manual copy per beings/README.md:7. M:96,103 read copied fields. | 14 | **ask** |
| `beings/examples/mentor-owl/card.json:1-14` | Mentor owl and Garden office at 9,11 | Same manual path at beings/README.md:7. No tracked launch. | 14 | **ask** |
| `beings/examples/owner-human/card.json:1-14` | Human avatar sample advertised as spawnable | beings/README.md:7 only. M:87 explicitly skips humans. Sign-in provides them. | 14 | **remove** |
| `docs/ARCHITECTURE.md:5-44` | Kernel state and isolated fork guarantees, storage and predictor | Reference only. M:1595–1643 bridges to Rust and kernel/src/server.rs handles kernel requests. | 40 | **keep** |
| `docs/ARCHITECTURE.md:46-56` | Claims about XR, Metal River, office controls and legacy MCP names | No inbound link found. Replace stale claims using B:891–1045 and web/matrix/index.html:161–176. | 11 | **remove** |
| `docs/DESIGN_STUDIO_CHARACTERS.md:1-74` | Pet cast and office character art direction | No inbound reference found. Lines 46,67 point at missing office or pet-studio assets. | 74 | **remove** |
| `docs/DESIGN_SYSTEM.md:11` | Room pills and office framing as design requirements | No inbound reference found. Preserve typography and brand guidance including the pet logo restriction at 12. | 1 | **remove** |
| `docs/P2P_ARCA.md:1-25` | Kernel node and governance reference | No inbound link found. bridge/federation.test.mjs:32 exercises real kernel nodes. | 25 | **keep** |
| `docs/P2P_ARCA.md:26-66` | Mesh portals, treaties, governance and per-user VM vision | Reference only. Federation:194 is outside the loaded page and scripts/world-mesh-dev.sh:61 demonstrates direct links. Confirm roadmap. | 41 | **ask** |
| `bridge/void-bridge.mjs:287,2505-2507,2955,2962` | /xr, /xr/ and /void serve the Quest page | README.md:40,60, web/matrix/signin.html:30 and bridge/identity.test.mjs:79. Decide whether to restore or retire XR. | 6 | **ask** |
| `web/xr/index.html:114,117-118,143-147,273,283` | Missing /matrix/offices/places.js, signals.js and architecture.js plus scene wiring | B:1968 serves web/matrix, which has no offices directory. Static imports block module startup. Replace ship signal binding too if XR stays. | 10 | **remove** |
| `web/xr/index.html:175,227-248,371-377,472,474` | Metal panel, mismatched flat fields and three-second polling | X:472,474 call refreshMetal, targeting B:2497. No other consumer of this panel. | 32 | **remove** |
| `web/xr/index.html:93,176,249-266,378-387,440-443,473` | Fork panel and World Fork button | X:442,473 call refreshFork against B:2485. Resolve with XR support. | 35 | **ask** |
| `web/xr/index.html:356-370,389-417,448-471` | Matrix world snapshot, event stream and composer | Page boot, SSE and form call B:2019,1991,2037 after imports resolve. None needs native /world or /xr/pose. | 68 | **ask** |

## Test coverage to carry through cleanup

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/federation.test.mjs:1-149` | Rust peer border and quorum integration | package.json:17 runs it. Lines 42,46 launch kernels, bypassing bridge federation HTTP. | 149 | **keep** |
| `bridge/access.test.mjs:1-118` | Route enumeration, sign-in and kernel forwarding checks | package.json:17. Adjust exception list at 47–50 with any retired paths. | 118 | **keep** |
| `bridge/identity.test.mjs:1-109` | OIDC and redirect coverage including XR, messenger and DM links | package.json:17. Adjust destinations at 87–98 only if those links retire. | 109 | **keep** |
| `bridge/mcp-auth.test.mjs:1-249` | MCP identity and claim tests | package.json:17. Claims at 185–204 depend on onboarding decision. | 249 | **keep** |
| `bridge/telemetry.test.mjs:1-25,27-67` | MCP stream and Matrix read accounting | package.json:17. Lines 40,56 exercise live endpoints. | 66 | **keep** |
| `bridge/practice.test.mjs:1-156` | Kernel-backed tools, DM isolation and rejection of other routes | package.json:17. Negative checks at 70–75,106–110 are not evidence of product traffic. | 156 | **keep** |
| `bridge/matrix-backend.test.mjs:1-345` | Mixed actor, DM, fork and harness tests | package.json:17. Split DM cases around 141–280 and fork/launch at 311–322 if features retire. | 345 | **ask** |
| `bridge/avs-01-ui.test.mjs:1-111` | Command timeout, ack and draft tests using fake metal and office controls | package.json:17. Replace fake panel operations at 78–93 with supported actions. | 111 | **keep** |
| `bridge/void-mcp-v2.test.mjs:6-9` | Stale five-tool header claims tests of listing, socket rejection and DMs | package.json:17 runs the file. Assertions at 27–63 only exercise movement and anchors. | 4 | **remove** |
| `bridge/void-mcp-v2.test.mjs:11-69` | Pose integration and anchor tests | package.json:17. Retain if pilot motion stays. | 59 | **ask** |
| `bridge/world-sim-v2.test.mjs:1-75,141-156` | Stations, artifacts and simulated actions | package.json:17. Match fixtures to final station and artifact decision. | 91 | **ask** |
| `bridge/world-sim-v2.test.mjs:76-140,157-206` | Script isolation, limits, lifecycle and traces | package.json:17. Retain for any remaining script entry point. | 115 | **keep** |
| `bridge/arca-fleet.test.mjs:1-69` | Arca socket, inspection and proposal helpers | package.json:17. Keep socket coverage at 43 even if proposal UI goes. | 69 | **keep** |
| `bridge/plugins.test.mjs:1-59` | Plugin discovery and voice capability tests | package.json:17. Update disabled-route test at 31 if speak retires. | 59 | **keep** |

## Dependencies inside living features

| File and lines | What it does | Caller evidence and decision | Lines | Verdict |
| --- | --- | --- | ---: | --- |
| `bridge/copilot.mjs:490-519,548-550,566-567,603-620,671-694` | Copilot brief, MCP URL, kernel join and reply recording | B:120,1307,2406–19,2428–31. Line 515 names six tools including void_script. Update the prompt with any tool change. | 77 | **keep** |
| `bridge/copilot-stream.mjs:32-39,395` | Tool labels and void_talk detection | bridge/copilot-stream.test.mjs:6 and bridge/copilot.test.mjs:158. Labels alone do not invoke tools. | 9 | **keep** |
| `bridge/vm/guest.mjs:72` | Purpose guest socket listener | bridge/vm/init:19 connects to this guest path. Do not remove with host RPC. | 1 | **keep** |
| `bridge/auth.mjs:291,295` | OIDC destination selection for XR and Messenger plus stored pet and DM state | B:2701, web/matrix/signin.html:31 and bridge/identity.test.mjs:93–94. Preserve /matrix and /window. | 2 | **ask** |
| `bridge/void-bridge.mjs:1878-1879` | DM forwarding in sign-in | B:2701 passes the DM and pet to A:281. Check saved links before retiring this query. | 2 | **ask** |
