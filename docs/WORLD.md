# The World: many Voids, one world

Design, 23 December 2026. Steps 1 to 3 are built, for spaces on one computer; try them with `scripts/two-spaces.mjs`. Where it differs from `P2P_ARCA.md`, this one holds.

**The space says *what* you may do. The world says *who* you are and *that it still holds*. Both must say yes, so the world can close a door and never open one.**

## Names

| Word | What it is | Why this word |
|---|---|---|
| **Space** | One person's own Void: things, log, talks, look, rules | People say it already. The project folders that the code calls spaces become *projects* |
| **World** | The small server between spaces | It holds no contents, so it is no master |
| **Share** | A person, what (a space, a fence, one card), and *can see*, *can comment* or *can edit* | The button everybody knows. "Treaty" goes |
| **Door** | Another space as it stands on your canvas | You press it and are there |
| **Fence** | An area of a canvas, shared as one | You draw it around things |

The screen says only *Share*, *Visit*, *Home*, *Take back* and people's names.

## What lives where

- **In the space:** everything, with its shares and its own record of visitors. If the world is away, only visits stop.
- **In the world:** people, spaces with address and public key, a copy of every share, and visits: who, where, by which share, when, "edited" and the id of a thing. Never a title or a text.
- **The world is a `void-kernel`** whose things are people, spaces, shares and visits, behind a small guard that alone has its token. The kernel already keeps an ordered log of who changed what, so there is no new database.

## A share: made, checked, taken back

1. **Made in the space** by its owner, signed by the space, copied to the world. The world cannot write one.
2. **Going in:** the world knows the person by their sign-in and gives a pass for this person, space and share, good once and for a minute. The space checks the signature and *its own* list, then opens a visitor's session.
3. **Checked where the thing lives**, at every request and every live update.
4. **Taken back** in the space: everything open under the share ends at once, without asking the world. The world can end one too, when somebody leaves. Visits also end a minute after a space loses the world: otherwise cutting that line would keep somebody in.

*Not taken:* the world signs the shares. Whoever broke into it would own every space.

**A visitor's way in is a short list of what is open.** All else is refused. Closing the bridge's sixty-odd routes one by one would fail with the next new one.

**Nobody gets a terminal through the world.** Its most is *can edit*. An admin of a computer is invited by its owner, the way that exists.

## How a space is born

An admin signs in and presses **Make my space**. Arca makes its machine; the fingerprint that approves it is the pairing. The space makes its key, joins with a code that works once and only for that person, and opens blank, with their own Claude or another agent. From then on they may change all of it: look, kinds of things, rules, code.

Every space has **a machine and a host name of its own**. Browsers send cookies to every port of a name, and programs of one user read each other's files: two spaces on one computer are a rehearsal, not a fence.

## A visit

- **The guest** finds a door on their canvas: *"Ada's space. You can edit."* A press, and the view fills with her space in her look. A thin edge of their own Void stays around it: whose space it is, what they may do, **Home**, and their own Claude.
- **The host** sees the guest's ship arrive. On what they change stands: *"Ben edited this at 14:20, by your invitation of Tuesday. Take back."*
- **One shared card** is the same door, as small as the card. It stays in the host's space; nothing is copied.
- **Without a space of your own** the same link opens the other space in the whole window.

The other space is a frame from its own address, and your own Void draws the edge, so the visited page cannot fake it. Tried in Chrome: such a page cannot read yours, lead your window away, open another or use the microphone, and a visit's cookie is apart from the owner's. *Not taken:* drawing their things on your canvas. Strangers' faces would run in your page, in one look for all.

**What crosses a fence:** a person, a door, a share, a pass, an event. All else is the other space's own page, so every space may differ.

## What an attacker would try

| Try | Answer |
|---|---|
| Reach the kernel past the bridge, also from a visited page | It always asks for a token and answers no web page |
| Bring a face or a script | Refused: visitors change data only. A face would run on the owner's press |
| Use a pass again, or elsewhere | One space, one use, one minute |
| Break into the world | Come in as somebody already invited, within that share. No new share, no terminal, never as the owner |
| Stay after the end | Live lines are cut with the share |
| Write a card that talks the owner's Claude into something | The first point below |

## What is hard

- **Words that persuade.** The owner's Claude reads the canvas and can do anything on that computer. Visitors' words reach it marked as theirs, never as a message to it. That lowers the risk and does not end it: share spaces without work in them first.
- An agent that runs as you can visit as you. The record cannot tell your hand from its hand.
- What somebody saw is seen, and a space's record is as honest as that space.
- Two canvases are heavy for a phone, so home rests during a visit. Safari is not tested.

## The code

- **Used:** the kernel's log and token, `people.mjs` and `away.mjs` (links that work once, sessions that end at once), `guest-view.mjs`, people's ships, private kinds, the frame for faces.
- **New:** `world/` (the world, what a space signs and the pass), `bridge/doors.mjs` (this space in the world, the edge around a visit, the door others come in by), `bridge/visits.mjs` (visitors and the short list of what is open to them), `bridge/notes.mjs` (notes by hand), the kinds `door` and `void-note`.
- **Changed:** the kernel always has a token; the bridge gets the visitors' list and tells the owner's Claude who wrote what.
- **Removed** once visits work: the kernel's peers, borders, treaties and votes, made for worlds that trust each other; the roles observer, collaborator and operator; `P2P_ARCA.md`.
- **Dropped:** treaties between spaces (people are invited, not machines), neighbours in the sky, councils, a mesh without a server.
- **Later, and it fits:** a share for a group, a space owned by a company.

## The first version, in steps that can be seen

1. **Closed doors:** the lowest role gets only its list, and the kernel refuses strangers.
2. **Two blank spaces, one world:** different looks, each with a door to the other.
3. **Share and visit**, a whole space: one goes in, sees and edits; the other watches.
4. **Record and Take back:** the line on the card, and the guest is out on the press.
5. **One card, then a fence.**
6. **For real:** an image with the whole Void, a place for it, and the world's address registered with Automagik ID.
