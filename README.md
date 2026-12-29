# Void

**Rewriting traditional desktop applications into an AI-native 2.5D spatial OS & living metaverse.**

*Part of the [Automagik](https://github.com/automagik-si) ecosystem · "More Green, Less Screen"*

---

Void replaces scattered chat tabs, hidden terminals, and static windows with one calm, live spatial world where humans and AI agents share real presence, inspectable hardware telemetry, interactive terminals, and deterministic counterfactual simulations — from a desktop browser or an `arca-os` kiosk.

## Three-Layer Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│  3. PROJECTION · web/                                                   │
│     Matrix workspace in the browser                                     │
│     Rooms · direct messages · live PTY terminals · canvas               │
├─────────────────────────────────────────────────────────────────────────┤
│  2. FORESIGHT · world-model/                                            │
│     Compact World Model (JEPA / calibrated direct baseline)             │
│     Forecasts blockers, wait-vs-interrupt & attention cost              │
│     Never overrides Rust kernel rules or approvals                      │
├─────────────────────────────────────────────────────────────────────────┤
│  1. TRUTH & LAW · kernel/ (Rust `void-kernel`) + bridge/ (Bun MCP)      │
│     Versioned event log · expiring capability gates · optimistic locks  │
│     Zero-side-effect counterfactual forks (named SplitMix64 streams)    │
│     Streamable HTTP MCP (`void_view`, `void_talk`, `void_admin`)        │
└─────────────────────────────────────────────────────────────────────────┘
```

## What's Inside

| Path | Role |
|---|---|
| [`kernel/`](./kernel) | Standalone Rust World Kernel (`void-kernel`): versioned objects, capability enforcement, actor-scoped projections, and order-invariant counterfactual branch forks (`[A,B,C] ≡ [C,B,A]`). |
| [`world-model/`](./world-model) | Pluggable JEPA / Foresight interface + calibrated failure-inclusive baseline + strict rule-supremacy gate. |
| [`bridge/`](./bridge) | Bun HTTP/HTTPS + Streamable HTTP MCP gateway (`void_view` screen-action bus with split `screen:*` vs `api_read:*` telemetry, reliable DM delivery, Automagik ID OIDC PKCE/EdDSA, native PTY WebSocket bridge). |
| [`web/matrix/`](./web/matrix) | Spatial 2.5D desktop workspace (Unfold design system, `◇ 2.5D` depth-plane mode, Ctrl+K Workbench search, live terminals, `<50ms` HMR). |
| [`web/app/`](./web/app) | The copilot chat and canvas: Streamdown for markdown, json-render for UI a copilot draws from its reply. `npm run web:build` writes it to `web/matrix/dist`. |
| [`beings/`](./beings) | Portable Being card schema (`card.json` + ephemeral `runtime.json`) so agent identities outlive individual terminal sessions. |

## Quickstart

```bash
# 1. Build & test the standalone Rust World Kernel
npm run kernel:build
npm run kernel:test

# 2. Install the bridge and web app dependencies, then run every test
(cd bridge && bun install) && (cd web/app && bun install)
npm test

# 3. Start Void locally (Matrix at /matrix, MCP at /mcp)
npm run dev
```

Open:
- **Spatial Desktop (2D / 2.5D):** `http://127.0.0.1:7777/matrix`
- **Streamable HTTP MCP:** `http://127.0.0.1:7777/mcp`
- **Split Latency Telemetry:** `http://127.0.0.1:7777/telemetry`

### Your copilot is a program you own

Every copilot (Claude, Codex, Antigravity, Alex) runs as a normal interactive session in its own `hc` (herdr-core) terminal, not inside the bridge. The chat and the terminal are the same conversation, and restarting the bridge does not stop it.

```bash
hc attach void-copilot-claude   # or -codex, -antigravity, -alex: take it over; ctrl+\ detaches
```

Its session is renewed every day, and then the name ends in a `2` every other time: the clock of the ship says which one it is.

Open the details line under the last message and press `Terminal` to put that terminal in the chat's place; a click outside it brings the chat back. A slash command typed in the chat (`/context`, `/model`) runs in the terminal and shows it.

**Files and pictures** go along with what you write, to your copilot and to every agent: press the paperclip, drop them on the page, or paste a picture. `hc put` places each one beside the terminal it is for, also on another computer, and it stays there as long as that terminal. One file can have 8 MB, which is the limit of `hc`; a larger photo is made smaller first.

### Mission control: your machines, live

Ask your copilot for mission control. Every machine of your Arca stands on the canvas as a planet: as big as its memory, with rings for processor and memory, its virtual machines inside, and what needs attention under its name. Pick one to see its last half hour, its busiest virtual machines and its storage; for the computer Void runs on, also its programs.

The numbers come from each machine's own Arca, read with its viewer token: `GET /api/fleet` (`bridge/fleet-watch.mjs`). Programs come from `GET /api/server` (`bridge/server-watch.mjs`). Both are kept in memory only.

### Approvals: Arca asks, you answer here

When something in your [Arca](https://github.com/automagik-si/arca) waits for your yes, its card appears above the line you type in: what it does, what it uses, how to undo it. Approve with your fingerprint or decline, without leaving Void. Your copilot is told, and goes on.

```bash
scripts/arca-approvals.sh      # once, on the computer Arca and Void run on; read its first lines for what it changes
```

Void's window then lives at `https://void.localhost:7743`, an address that exists only on your computer. The fingerprint button uses the passkey you already have with Arca, right there on the card. Arca checks every answer, so no agent in Void can approve for you.

### Crew: your copilot's agents

Ask for a crew card. It shows your copilot's own subagents, read from what Claude Code already writes, and your purposes: one small ship each, with what it is at. A press opens a large panel with the page it builds, live, and its report. An agent shows a page by serving it on this computer and writing a line `Preview: http://127.0.0.1:<port>/`. **Open preview** on its card opens that page in a browser tab, at an address such as `http://calm-river-4821.localhost:7777/` that stays the same for the whole job and ends with your "Yes". It works only on this computer, and Void's sign-in never goes there (`bridge/previews.mjs`).

### Web pages on the canvas

Ask your copilot to put a page on the canvas, also one that refuses to be framed. It is a tab of a headless Chrome on the computer Void runs on, drawn in the window as pictures: click into it to type, Escape gives the keys back. Only the owner can see or use it, and Void's own ports are never opened (`bridge/tabs.mjs`).

Known limits: no sound and no protected video; no downloads or file uploads; the profile is empty at every start of that Chrome, so sign-ins do not stay; a phone width is a narrow window, not a touch device. Without Chrome or Chromium on the computer (or `VOID_CHROME`), the card says so.

### Purposes: agents on the canvas

To start an agent, ask your copilot: it sends one with its `void_purpose` tool. Each agent gets one goal and a time limit, and is Claude (the default) or Codex. None of these can change after the start. The agent gets a card on an endless canvas, an arrow, its own terminal and its own copy of the code. It ends when it is done or its time is up, and its result stays on the card, where you can also stop it.

**On the card**, the ship follows the agent's work. Void reads the agent's log from Claude Code's hooks or Codex's session records.

- **Steps** come from a list the agent keeps in `/tmp/void-steps.md` on its own machine, Claude and Codex alike: `- [x]` done, `- [>]` doing, `- [ ]` to do. You see what it finished, what it is doing and what comes next.
- **Files** come from Claude's `Edit` and `Write` calls or Codex's `apply_patch` calls. You see the latest files with lines added and removed. Changes made through the shell do not show.
- **When it may be done** depends on the agent's pace. Once Void has seen two steps finish, it uses the time they took to estimate the rest. The card shows the time left and warns you if it looks too short.
- **The preview** is a picture of what the agent is making. The agent draws it piece by piece with canvas patches in `/tmp/void-preview.jsonl` on its own machine. Nothing there runs, takes clicks or loads from outside.

A purpose moves through four stages:

| Stage | What it means | Who moves it there |
|---|---|---|
| `idea` | Planned. Nothing runs and no time passes. | your copilot (`plan`), when you ask |
| `crafting` | An agent has it. The time limit counts from here. | your copilot (`launch`, or `start` without a plan), when you ask |
| `checking` | The agent ended and the copilot tests its work: `checks` is `{ done, total, failed }`. | only your copilot (`stage`) |
| `live` | It is in Void: `landed` is `{ version, at }`. Its copy is removed and its card stays until you dismiss it. | only your copilot (`stage`) |

How the agent itself is doing (working, waiting, done, failed…) is its `status`. `POST /api/purposes/plan` takes `goal`, `title`, `agent` and `ttl_min`; `POST /api/purposes/launch` takes `id`. `GET /api/purposes` lists every purpose with its `title`, `stage`, `checks`, `landed` and `pulse`: its tool calls per 10 seconds, the last 30 counts, oldest first.

- Each agent runs in its own Firecracker microVM, with its own disk, 4 GB of memory and no network card. It sees nothing of this computer or of other agents, and reaches only its own model's hosts (Anthropic's for Claude, `chatgpt.com` for Codex). It cannot browse the web or download anything.
- `scripts/vm-setup.sh` makes the files the microVMs start from, without root. Until you run it, or without `/dev/kvm`, an agent runs in a bubblewrap jail instead: it writes only in its copy and does not see your home folder, but it can read this computer's system files.
- It signs in with a copy of your Claude Code or Codex sign-in that cannot be renewed: it never gets the refresh token. A long purpose needs another session of the same program on the computer, such as your copilot, to keep that fresh.
- An agent that is not installed or not signed in is refused at the start, with the reason. Codex must be signed in with ChatGPT (`codex login`) and keep that in `auth.json`: an API key never expires, so Void does not give one to an agent. Codex's own web search and connected apps are off.
- Every change to Void goes through your copilot: when an agent ends with commits, Void tells the copilot, which reads them, tests them and lands them. An agent the copilot started also sends it its questions and results.
- Its commits stay with it until then. The card says so, and asks before it throws them away. From a microVM they come out as `<copy>/work.bundle`: `git fetch <copy>/work.bundle HEAD`.
- `VOID_PURPOSE_MAX` is how many may run at once (default 4 in microVMs, 1 in the jail). `VOID_PURPOSE_DIR` is where the copies go, and `VOID_VM_DIR` where the microVM files are.

It needs `hc`, `bwrap` and Claude Code or Codex on Linux, and `mksquashfs` and `mkfs.ext4` for microVMs.

## Two Spaces and a World

```bash
bun scripts/two-spaces.mjs --dir /tmp/two-spaces    # needs the kernel built, and the page: npm run web:build
```

Two blank spaces with a look of their own, and the small [world](./docs/WORLD.md) between them. It prints a link for each person; open either one and press the door on the canvas to visit the other. Ben may edit in Ada's space: **New note**, then **Write**. Ada may look in his. Under it Ada reads who wrote, takes back what she shared, or undoes it. The owner shares, takes back and sees who was here in the profile; Ada keeps this world and has its people there, too. Stop it with SIGTERM or Ctrl+C.

## Start at Boot

```bash
npm run kernel:build              # the units run the release build
scripts/install-services.sh       # without a settings file it prints an example
```

Put that example in `~/.config/void/services.env`, `chmod 600` it, make it say what you want and run the script again. It writes two systemd user units, `arca-void-kernel` and `arca-void-mcp` (the bridge), then enables them and starts what is not running. They start at boot and come back after a crash, at most five times in five minutes.

- `--dry-run` prints the units and does nothing else.
- The bridge listens to this computer only, unless the file sets `VOID_HOST`.
- After a change, run it again. It never restarts a running service: it prints the command.
- Only the bridge can ask the kernel: they share a secret that the kernel makes in `KERNEL_STATE_DIR` at its first start. After an update that changes `kernel/`, build it and restart both, the kernel first.
- While either one runs as a unit made with `systemd-run`, it changes nothing and prints the steps to change over.
- For a start at boot, not at your login, lingering must be on: `loginctl enable-linger`. The script tells you when it is off.
- For `scripts/land.sh` to restart the bridge: `git config void.service arca-void-mcp`.

## On Your Phone

Void can be opened from the owner's phone and other computers, over [Tailscale](https://tailscale.com), at one private https address. It is off until the settings file has both lines and `tailscale serve` runs:

```bash
# in ~/.config/void/services.env; VOID_HOST must stay 127.0.0.1
VOID_AWAY_ORIGIN=https://<this computer's name in your network>:7777
VOID_AWAY_LOGIN=<your Tailscale login>
# only for your devices that carry a tag, which Tailscale names no person for: their Tailscale addresses, IPv4 and IPv6
# VOID_AWAY_DEVICES=<address>,<address>

scripts/install-services.sh && systemctl --user restart arca-void-mcp
tailscale serve --bg --https=7777 http://127.0.0.1:7777     # never `tailscale funnel`
```

On the computer, or on a device of yours that is in already, press your picture, then **Add a device or a person** and **My phone or computer**, and scan the code, or open the address and type the short one. Or ask your copilot: "Add my phone." It works once, for two minutes, five tries, and only on a device Tailscale knows under that login or that you listed. Each device needs a code of its own and stays signed in for 30 days, or until it signs out. The same place lists each device that is in, with **Take out**: what is open on it closes at once, and a code it made opens nothing any more. A listed device stands for whoever uses it.

Being in the network is not enough: every other login, every tagged device that is not listed and the open internet get one short refusal for everything. The Automagik ID sign-in and the agents' ways in stay on the computer, but for one (below), and so do Arca's approvals and the addresses of previews. If you lose a device while you are away, take it out on any other device that is in, look whether the list has one you do not know, and remove the lost one in Tailscale's admin page: until then it still carries your login.

**As an app on a phone.** Open the address in Chrome, sign in, press your picture, then **Install Void on this phone** (it appears after half a minute of use), or in Chrome's menu **Add to Home screen**, then **Install**. In Samsung Internet use Chrome instead: Android refuses many apps it makes as unsafe. Void then opens without the browser's bars, where you left it, and the phone's way back closes what is open first. Nothing of Void is stored for use without a line; only your unsent words and open tabs stay on the phone, until you sign out there. A device that may come in, but has not signed in, gets Void's icon and nothing else: a phone asks for that without its cookies.

**An agent on another computer of yours.** One that leads a project there reaches Void at the same address when that computer is one of yours in Void (below) and carries your Tailscale login or is a listed device. Ask your copilot to invite it. Its code and its pass count only from that computer, open only its two tools, and stop at once when you remove the computer in `hc`. No other program gets in, and no web page gets in this way.

**Your computers.** Ask your copilot: "Add my laptop to my computers." The question stands above the line you type in, and your press adds it. Or press your picture, **Add a device or a person**, **A computer for agents**, and pick it. Void uses the pairing of `hc`: ssh from this computer has to get in there without a password, and `hc` has to be there. When something is missing, it says what. Your profile lists your computers, how many agents work or wait on each, and takes one away. All of this is the plugin `computers`; turned off, the pairing in `hc` stays.

**Inviting somebody.** Press your picture, **Add a device or a person**, then **A person**, on the computer or on any device of yours that is signed in, or ask your copilot: "Invite Bob for a week." Pick them, choose what they may do, and send the link, or let them scan it or type the short code. The link works once, for a day, and the short code for 15 minutes, both only with their Tailscale login; who comes in is a person of their own until the date you chose. Void picks from the people and computers of your Tailscale network: only your page gets the names, and nothing keeps them. That is the plugin `add`. They add their other devices themselves, where they are in, with **Add a device**: each as the same person, until the same date. The list in the same place says who is in, and **End** closes everything they have open at once. What you and your copilot say to each other stays between you: in Void nobody else reads it. An admin has a talk of their own, where they can ask your copilot something. An admin can also open terminals, though, and a terminal reads any file of your account, that conversation, too.

An **admin** manages this Void with you: canvas, cards, work, the copilot, its agents and the terminals of this computer. What they write and press carries their name, also for the copilot, and `people-log.jsonl` in the state folder says what they did. Yours alone stay Arca's approvals, your devices, what you say to one other person, live voice and inviting people. Somebody with a terminal can do what you can do on this computer: ending them does not undo what they did there.

To turn it off: `tailscale serve --https=7777 off`, take the lines out, run the script again and restart the bridge.

## A Space With an Address of Its Own

A Void on a machine of its own can have a public https address, set as `VOID_PUBLIC_ORIGIN`. Whoever signs in first owns it and its computer, so it opens to nobody until the person of `VOID_OWNER_LOGIN`, a Tailscale login, has signed in from a device of theirs. Only `tailscale serve` may stand in front of it, and `VOID_HOST` must stay 127.0.0.1. The agents' ways in stay on the computer.

[`deploy/machine`](./deploy/machine/void-machine) makes such a machine: one image for a space or a world, with the kernel, the bridge, the page, `hc`, Claude Code (not signed in) and Chromium. Whoever signs the machine in to Tailscale is its owner. It makes its own secrets at the first start, opens at its Tailscale name, makes an encrypted copy of itself every night and brings new versions by itself; `void-machine` says the rest. `deploy/machine/make-block.sh` puts the checked-out commit into the image builder.

## Visits

Spaces of different people can visit each other through a world (`docs/WORLD.md`, `world/world.mjs`). Whoever keeps the world sends an invitation; you press your picture, **Add a device or a person**, **A person** and **Join a world**, and paste it there. In the same place you then share your space with others of that world. With the private address of *On Your Phone* alone you can visit others, but into your own space comes only who you invite there, with their own Tailscale login: under **A person**, *Invite somebody only to visit* lets them see your canvas and do there what you choose, and nothing else. An admin is another invitation, beside it. Visits are written down, here and in the world, for as long as your space remembers its history.

## Configuration (Environment Variables)

| Variable | Default | Purpose |
|---|---|---|
| `VOID_PORT` | `7777` | HTTP server port |
| `VOID_HTTPS_PORT` | `7743` | Optional HTTPS port (when TLS certs exist) |
| `VOID_STATE_DIR` | `~/.local/state/void` | Local threads, telemetry, invites, and OIDC owner state |
| `VOID_CHROME` | `google-chrome` or `chromium` found on `PATH` | The browser that shows web pages on the canvas |
| `VOID_BEINGS_DIR` | `~/.agents/beings` | Directory of portable Being folders (`<id>/card.json`) |
| `VOID_OWNER_ID` / `VOID_OWNER_NAME` | `owner` / `Owner` | Local host human identity when running unauthenticated |
| `AUTOMAGIK_ID_ISSUER` | `https://id.automagik.si/api/auth` | OIDC issuer for Automagik ID human login & RFC 8628 agent pairing |

## Practice spaces

A practice space is a private world where nothing reaches the real one. The kernel checks every object against the world's ontology and records every change with its actor.

```bash
bun scripts/practice-space.mjs --dir /path/to/space --actor ada
```

It prints one JSON line when ready. `mcp-ada.json` in that folder is an MCP client config holding Ada's login. Stop it with SIGTERM; start it again with the same folder to continue the same world, or delete the folder. Add `--kernel-url` and `--kernel-token-file` to use a kernel that runs inside an Arca microVM ([`deploy/arca/void-node.json`](./deploy/arca/void-node.json)).

## Landing a Change

`dev` moves on your own machine, not on a hosting site. [`scripts/land.sh`](./scripts/land.sh) sends the commits of `HEAD` to
your Lander (`arca-git`, part of [Arca](https://github.com/automagik-si/arca)). The Lander merges them with `dev`, runs every
check in [`.arca/land.json`](./.arca/land.json) on the merged result in a sealed box, and only then moves `dev`, with a signed
receipt. A change to `.arca/`, `package.json` or `scripts/pii-check.sh` waits until a person approves it, because those files
decide what is checked. The script's first lines list its settings.

After each landing the Lander sends `dev` and the receipts to the copies you named, for example on another machine of yours. A
hosting site is only one more copy. `arca-git verify void` checks every receipt and says when a copy is behind.

The version beside the name counts landings: `0.1.46` is the 46th change on `dev`. It goes up by itself. The first two numbers
come from `package.json`; change them when you want to mark something bigger.

## Make It Yours

Void is a base to copy. Your copy is your own: change anything. When the original improves, your Lander merges the update with
your version, runs your tests on it, and waits. You take it or leave it.

```bash
# You need arca-git and alex-serve: see docs/GIT.md in the Arca repository
arca-git init void --from https://github.com/automagik-si/void.git --follow
arca-git token void --out ~/.local/state/arca-git/void.token
arca-git serve                                     # keep it running, for example as a user service
git clone -o arca ~/.local/state/arca-git/repos/void.git void
cd void && git config arca.token ~/.local/state/arca-git/void.token
```

The Lander looks for updates once a day. Ask sooner with `arca-git update void`. `arca-git waiting void` lists what waits for you.
After `arca-git approve void <id>`, run `scripts/land.sh` to update your live copy.

## Verification & Hygiene

```bash
npm test            # Kernel, every bridge suite, the web app and page, the world model
npm run pii:check   # Verify zero personal identifiers, private IPs, or secrets in tracked files
```

## License

MIT © 2026 Automagik (`automagik-si`)
