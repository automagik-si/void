# The river: live data in Void

Design and first slice, 29 December 2026.

**The promise: what a card shows is true as of the time beside it, or it says since when it is not known. Nothing stays on the screen only because nobody took it away.**

## The ideas, all four

1. **A name.** Any value stands under a name: `github/ada/harbour/pull/12`, `terminal/attic/t7`, `temperature`. The part before the first `/` says who reads it, the rest is what it is asked for. So nobody registers a name: whoever writes one has asked for it.
2. **A lease.** Whoever tells a value says for how long it may count as true. When that time is over and nobody told it again, it is *not known*. Every place that shows a value checks the lease itself, with its own two clocks (one of the day, one that only runs forward). When the two disagree, the computer slept or its clock was moved, and then nothing counts until it was read again. The code that decides is one function, `web/app/src/lease.ts`, for the page and the bridge alike.
3. **A spring.** A small program that an agent writes and hands in while Void runs: `thing_put({ id: "temperature", kind: "spring", data: { code } })`. It is a thing like any other, so it is private, has a past and can be undone, and there is no second list of it. Void calls it once for each name that somebody looks at, and ends that when nobody does.
4. **A look.** The page says which names are on its screen. The bridge asks each spring once for all who look, and sends each page only its own names, over the line the page already has. Something that waits (`waits_for`) looks, too. When nobody looks, the spring rests, and a minute later its process ends.

```js
export default function ({ ask, tell, lost, every, live, secrets }) {
  return every(5000, () => tell(Number(fs.readFileSync(SENSOR)) / 1000));   // or: a stream, fs.watch, a socket
}
```

`tell(value, { for: ms })`, and `Infinity` for good: anything else that is no time above 0 makes it not known, and says so · `lost("why, in plain words")` · `every(ms, read)` for what nobody tells · `live(name, hear)` reads another name, so a spring can compute from several; its value never outlives what it was made of.

**Reading.** In any words an agent wrote on a card or in a question: `The page is {page/https://harbour.example | state}`. A message that leaves Void by WhatsApp takes the values of that moment. On a task: `facts: [{ name, label }]`, `waits_for: { name, is }`. In a face: `useLive(name)`, and any computing you like. An agent: `void_view({ op: "river" })` says what there is, with examples and the values of now; with `{ names }` it reads them.

## Typed words that grow old

Most stale text came from here, so typing gives way to reading:

- `state` never wins over what was read (since 01b60be).
- Void remembers how the `facts` of a card stood when a `note` was first there. When one of them changes, the card says when the note was written and that this changed since.
- A `title`, `problem` or question that repeats a value which is no longer so ("checks running", "1.4.0") gets a line that says so.
- After a minute the copilot hears it once, and is asked to write the name into the words instead. Void never rewrites anybody's words.

## NATS

NATS carries what crosses the edge of one Void: what other programs and computers put into the river, and what this Void lets out. It is **not** between a spring and the page of the same Void. That was the first plan, and it is worse: each value would take a detour over another program only to come back, a restart there would blank every card, and private values would lie in a server that asks nobody who they are.

- With `VOID_NATS_URL` set, anything put into the bucket `void-river` can be used under its name at once, with no change to Void. NATS keeps the newest of each name. No server is taken without being named there.
- **The key** is the name with "." for each "/": `akasha/people/online` is `akasha.people.online`. Letters, digits, `-` and `_` stay, every other byte is `=` and two small hex digits (a "." in a name is `=2e`), and an empty piece is a single `=`. A key written in another way is no name.
- **Who may write what** NATS decides, by the first part: a program that may publish only to `$KV.void-river.akasha.>` cannot speak for any other name. (The name `akasha` alone is `$KV.void-river.akasha`, and is allowed by itself.) For that each program needs a sign-in of its own; with one token for all, each can write everything.
- **A value** is `{ "value": …, "for": ms }`. `for` has to be there and counts up to **one hour** (3,600,000 ms); a longer one is cut to that. So what a program told is not known any more an hour after it died, at the latest, and what is true for longer it tells again. Without `for`, or with `null`, the value is not known, and says that its writer did not say for how long it counts.
- **Not known** is `{ "lost": "why, in plain words" }`. That is what it says here, until the next value.
- A name whose first part is a spring here, also one that is off, is never taken from NATS: nobody there can fake it.
- Only what is for everybody goes out, without sums of money. When it is lost here, or private from now on, `{ "lost": … }` goes out at once. Every message says `by` which Void it is (a word without meaning, kept in its state folder), so also after a new start it knows what it sent, and takes back what is private since. When two Voids tell one name the last one counts, and what the other loses or makes private takes nothing of it away. What is private does not leave this Void, with or without a sign-in: a sign-in does not say who may read, and whoever reads the bucket reads all of it. What counts for good here goes out for an hour, and is told again for as long as this Void runs.
- When the line to NATS is cut, all that came by it is not known at that moment.

Without `VOID_NATS_URL` nothing of this runs, and the river works the same for all that is read here.

## Safe

- Only the owner or their own copilot can write a spring: the kind is private, and the rules of private kinds hold.
- Each runs in its own process, in `bwrap` and in a `systemd` scope with limits (256 MB, one processor, 128 processes and threads). It sees no home folder and none of the other programs, may write only to an own folder that is gone afterwards, and gets the programs in `uses`, the paths in `sees` and the keys in `secrets`, by name. What everybody on this computer may read of `/usr`, `/etc` and `/sys` it can read, too. Without `bwrap` or `systemd` no spring runs, and its names say so.
- **Its network is its own, and empty.** No port of this computer is there, Void's neither, and no socket without a file, such as the one of the desktop. `net: true` gives it the open internet, and `op river` shows that: outside the box stands a small program (`bridge/spring-door.mjs`) that speaks as a proxy, looks up each name itself, and connects only where every address of it is a public one and none is in a network of this computer: with IPv6 a neighbour at home has a public address, too. A network that a VPN calls wider than /8 (IPv4) or /32 (IPv6) is nobody's neighbourhood and closes nothing but the address itself. So with `net: true` it does not reach this computer, its networks or its tailnet either, by whatever name, number or redirect. `net: ["attic:8080"]` gives it only what stands there, which may be on this computer; the ports of Void and this computer's own addresses in the tailnet stay closed also then. Of the springs that come with Void `github` and `page` have `net: true`. This needs no root. The usual ways do not hold here: a user's `systemd` takes `IPAddressDeny` and `PrivateNetwork` and does nothing with them.
- **`sees` is looked at as it really lies**, whatever links lead there, and what holds a closed place is closed, too. Closed for every spring: the home folder as a whole, Void's own state. Closed for each that does not come with Void: `/run` and `$RUN` (the bus, `systemd`, docker, podman, incus, terminals), `/proc`, `/sys`, `/dev`, the desktop's sockets, the folders of docker, incus and the like, everything hidden in the home folder (keys, sign-ins, settings), and a folder with a socket in it or with more than 20,000 entries. `github` sees the two files of `gh`, `terminal` and `computer` the socket of `hc`. One of your own that needs a sign-in gets a key through `secrets`. What was looked at is held open and is the very one the spring gets, whatever takes its place meanwhile.
- One that does not answer for 10 seconds is ended, and one that says more than 8 MB in 10 seconds (each line counts as 200 bytes more) or 1 MB in one line: its names say why. To read what is just below that costs Void at most 1.5% of a processor. One that falls, or cannot be loaded, starts again after 1, 2, 4 … 300 seconds.
- No spring outlives its Void, however that one ended: the door looks each second whether it is still there, and what has no door ends with it. What is left all the same goes when the same Void begins again: the names of the scopes and doors hold a mark of its state folder.
- Keys stand in `spring-secrets.env` in Void's state folder. A value or an error that contains one is thrown away.
- A name is for who manages this Void, unless the spring says `for: "everybody"`; a value made of others is for the smallest circle of them, and that includes everything its spring read since its process began, under whichever of its names: one process serves them all, and nobody sees what it keeps. So a spring for everybody that reads one private name is private in all its names until it begins anew, and what it told until then stays so. A WhatsApp message to anybody but the owner takes only what is for everybody, without sums of money: "(private)" stands in place of the rest, and the agent that sends it hears which names were left out.
- **What a spring for everybody may hold.** Void follows names, and not files, keys or pages: whatever stands in `sees`, what a key in `secrets` opens and what it gets by `net` may be told to everybody by it, and only a value with the key itself in it is thrown away. So give a spring for everybody only what everybody may know, and let another one, that is not for everybody, read the rest.
- **Sums of money are the owner's alone**, and Void finds them in two ways only: a key that ends in `_usd` (`{ words: "3 sold", cost_usd: 12 }`), and `unit: "money"` (`{ price: { unit: "money", value: 12 } }`). For anybody else the first goes, and of the second everything beside the unit. A sum in `words`, in a title or under any other key is a text like all others, and whoever may read the value reads it.
- **One place decides who gets what**: `seenBy` of `bridge/river.mjs` for a value, before words are made of it, and `liveFor` of `bridge/guest-view.mjs` for what is live on a card. Through them go the line to a page and all that is drawn there (cards, sentences, faces, the queue, the board), `GET /api/things` and its events, what an agent reads with `river` and `thing_get`, a WhatsApp message, and NATS. In a world of many Voids each keeps its own river; a visitor's page gets only what is for everybody.

## Not taken

- *A list of kinds of facts* (what was there): each new source changed Void.
- *Formulas inside sentences.* That is a second language. Code computes, in a spring or a face.
- *Values as things in the kernel.* Its log keeps every version for ever; a temperature would fill it.
- *A webhook door for GitHub.* It needs a public address, or a hook that somebody adds to each project. Instead one reader asks for all changes at once in one question. `gh webhook forward` needs no door, but writes a hook into the project and serves one person at a time.

## What it cannot promise

- What is asked and not told is as old as the time beside it: a change on GitHub up to 30 seconds, and longer when more than 200 are looked at. Anything under `github/api/` is a question each: two at a time, each one every minute, and with more than 25 of them more seldom, so that they stay at 1,500 an hour; at most 200. When only a fifth of what GitHub answers in an hour is left, Void stops, and the names say until when.
- A text has at most 20 live names, further ones stay the words they are, and a card at most 20 `facts`.
- A spring that tells something false tells it here, too. A lease that its author made too long is too long.
- A cut line is noticed by the page after about 6 seconds when the browser knows, and after at most 41 when nobody does.
- What an agent types without a live name, about something the card does not name, nobody can check.
- A computer that sleeps for less than 5 seconds is not noticed; then only the lease counts.
- A spring with `net` can send away what it sees: a key it names, a file, and any name of the river that it reads with `live`. What it must not tell, do not give to one with `net`.
- A network that this computer is not in itself, such as a second one of the same home with public IPv6 addresses, counts as the open internet.
- A spring for everybody with `net` could put what it read somewhere outside, and read it from there after a new start: then Void does not know where it is from.
- What `sees` gives is looked at when the spring begins. A socket that another program puts into that folder afterwards is within its reach until it begins anew.
- `net` with an address on this computer reaches whatever program listens there, with all that this program does for anybody. What the router of this network sends back to it from its public address counts as the open internet.
- `terminal` and `computer` hold the socket of `hc`, which can do more than read. They are part of Void, like the bridge that starts them; a spring of your own that takes their place does not get it.
- A program that may write only its own names in NATS cannot fake another's, but it can wipe them (NATS lets it replace the whole bucket with one message). Then they are not known until they are told again.
- Words outside Void (a WhatsApp message) are of the moment they were sent.

## The way back

To `683fe13` (0.1.152), and no further: it keeps a card that names live values and lets it be written, and says of them that it does not know them. An older one refuses such a card.
