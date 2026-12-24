# The World: many Voids, one world

Design, 23 December 2026. Steps 1 to 4 are built, for spaces on one computer; try them with `scripts/two-spaces.mjs`. Where it differs from `P2P_ARCA.md`, this one holds.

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

- **In the space:** everything, with its shares and its own record of visitors. If the world is away, only visits stop. A line can be cut without a word, so the world says a byte every two seconds and a space that hears none for five knows it. Whoever presses a door meanwhile reads one sentence, and goes in by itself once the world is back.
- **In the world:** people, spaces with address and public key, a copy of every share, and visits: who, where, by which share, when, "edited" and the id of a thing. Never a title or a text. Visits are remembered as long as the history setting of the space they were in says, here and there, and the owner reads so where they share it. So each visit is a file of its own beside the world's key (`visits/`), and never in the world's log.
- **The world's keeper** invites people, removes them and ends single shares, in their own space, under "A person", or by command (`world/world.mjs`). They see who is there and who shares with whom, and nothing of what is in a space. The world's log says who was invited and removed, and which shares were made and ended, and by whom. No space can shorten it. It stays for ever, unless the keeper asks their copilot for less (the setting `world_history_days`) and then presses Yes to what goes (`bridge/agreed.mjs`); with several keepers the one who wants it longest counts.
- **The world is a `void-kernel`** whose things are people, spaces and shares, behind a small guard that alone has its token. The kernel already keeps an ordered log of who changed what, so there is no new database.

## A share: made, checked, taken back

1. **Made in the space** by its owner, signed by the space, copied to the world. The world cannot write one.
2. **Going in:** the world knows the person by their sign-in and gives a pass for this person, space and share, good once and for a minute. The space checks the signature and *its own* list, then opens a visitor's session.
3. **Checked where the thing lives**, at every request and every live update.
4. **Taken back** in the space: everything open under the share ends at once, without asking the world. The world can end one too, when somebody leaves. Visits also end a minute after a space loses the world: otherwise cutting that line would keep somebody in.
5. **Undone** by the owner alone: under a card a visitor changed last stand *Take back*, which ends the share, and *Undo*, which gives this card back what was there before them. If anybody wrote there since, nothing is undone. A card that was only moved has no such line.

*Not taken:* the world signs the shares. Whoever broke into it would own every space.

**A visitor's way in is a short list of what is open.** All else is refused. Closing the bridge's sixty-odd routes one by one would fail with the next new one.

**Nobody gets a terminal through the world.** Its most is *can edit*. An admin of a computer is invited by its owner, the way that exists.

## How a space is born

An admin signs in and presses **Make my space**. Arca makes its machine; the fingerprint that approves it is the pairing. The space makes its key, joins with a code that works once and only for that person, and opens blank, with their own Claude or another agent. From then on they may change all of it: look, kinds of things, rules, code.

Every space has **a machine and a host name of its own**. Browsers send cookies to every port of a name, and programs of one user read each other's files: two spaces on one computer are a rehearsal, not a fence.

**A space with a public address belongs to nobody who comes first.** `VOID_OWNER_LOGIN` names the Tailscale login that may claim it, and until that person has signed in it opens to nobody (`bridge/outside.mjs`). Only `tailscale serve` may stand in front of it: it takes that header away from whoever sends it and writes its own.

**A space on its owner's own computer** joins with its private address (`bridge/away.mjs`), and the world knows no other. Its owner goes out from both: the private address, and the page on the computer itself. That one is no address anybody else could use, so it is in no list: the owner's space names it for each visit, the world signs it into the pass, and only that page may show the visit. The door of such a space stays as it is. A visitor passes it with the Tailscale login the owner invited them with, and only then does their share count; a visit goes on only with the login it began with, and ends with the invitation. Whoever comes in so is a visitor, also when they are an admin there. A share alone lets nobody in.

**Invited only to visit.** The owner of such a space need not make somebody an admin to be visited. Under "A person" stand two ways: *Invite somebody only to visit* and *Invite an admin*. The first is the share itself, with the visitor's login written on it. There is no link, no code and no sign-in, so nothing that could become more, and the door hears such a person for a visit and for nothing else. It ends with the share, and with this space's place in the world.

**A pass is of one person.** It names the address its person signs in with, as the keeper of the world wrote it down with the invitation; nothing a visitor says changes that. At a private door it must be the Tailscale login they come with, so the keeper invites people with that login. Else another guest could come in as them, and the record would be untrue. A pass that turns up in other hands is over for everybody, and one from before an invitation was made counts for nothing. A space with a public address has no such login to compare yet: there a pass counts for whoever brings it, once and within its minute.

Later people sign in at the world, and the world tells the space who they are. Then nobody has to register each space's address with Automagik ID by hand.

## A visit

- **The guest** finds a door on their canvas: *"Ada's space. You can edit."* A press, and the view fills with her space in her look. A thin edge of their own Void stays around it: whose space it is, what they may do, **Home**, and their own Claude.
- **The host** sees the guest's ship arrive. On what they change stands: *"Ben edited this at 14:20, by your invitation of Tuesday. Take back."*
- **One shared card** is the same door, as small as the card. It stays in the host's space; nothing is copied.
- **Without a space of your own** the same link opens the other space in the whole window.

The other space is a frame from its own address, and your own Void draws the edge, so the visited page cannot fake it. Tried in Chrome: such a page cannot read yours, lead your window away, open another or use the microphone, and a visit's cookie is apart from the owner's. *Not taken:* drawing their things on your canvas. Strangers' faces would run in your page, in one look for all.

**Spaces and their world become new at different hours.** That is no harm: they compare one small number, `CONTRACT` in `world/signed.mjs`, and not their versions. It is raised by hand, only when something one of them says would be misunderstood by the other as it was. While it differs nobody visits, and whoever stands at the door or looks under "A person" reads which side has to become new. Then it goes on by itself.

**What crosses a fence:** a person, a door, a share, a pass, an event. All else is the other space's own page, so every space may differ.

## What an attacker would try

| Try | Answer |
|---|---|
| Reach the kernel past the bridge, also from a visited page | It always asks for a token and answers no web page |
| Bring a face or a script | Refused: visitors change data only. A face would run on the owner's press |
| Use a pass again, elsewhere, or somebody else's | One space, one use, one minute. At a private door also only with its person's own Tailscale login |
| Break into the world | Come in as somebody already invited, within that share. No new share, no terminal, never as the owner |
| Stay after the end | Live lines are cut with the share |
| Claim a new space before its owner, or call the agents' ways in from outside | Only the named login claims it. Whatever a proxy passed on is not this computer, and no header opens anything |
| Use the owner's sign-in from a neighbour's page in the same Tailscale network | A browser takes both for one site, so the space looks at which page asks |
| Write a card that talks the owner's Claude into something | The first point below |

## What is hard

- **Words that persuade.** The owner's Claude reads the canvas and can do anything on that computer. Visitors' words reach it marked as theirs, never as a message to it. That lowers the risk and does not end it: share spaces without work in them first.
- An agent that runs as you can visit as you. The record cannot tell your hand from its hand.
- What somebody saw is seen, and a space's record is as honest as that space.
- Two canvases are heavy for a phone, so home rests during a visit. Safari is not tested.

## The code

- **Used:** the kernel's log and token, `people.mjs` and `away.mjs` (links that work once, sessions that end at once), `guest-view.mjs`, people's ships, private kinds, the frame for faces.
- **New:** `world/` (the world, what a space signs and the pass), `bridge/doors.mjs` (this space in the world, the edge around a visit, the door others come in by), `bridge/visits.mjs` (visitors and the short list of what is open to them), `bridge/record.mjs` (who was here, what they changed, and undoing it), `bridge/outside.mjs` (what comes from this computer and what does not, and who may claim the space), `bridge/notes.mjs` (notes by hand), the kinds `door` and `void-note`.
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
