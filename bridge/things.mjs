/**
 * Things: objects of the world (kernel/) that are drawn on the canvas, each by its own face. This keeps what the page
 * needs of them, tells it when one changes, makes them for a copilot, and decides what a face may do. It knows no kind:
 * a kind says itself which actions it has, and whoever registers for one (`onAct`) carries them out. A kind may also say
 * that it is private: then only the owner and their copilot get anything of its things, by any way in.
 *
 *   face   thing.data.face, else its kind's, else none. The page gets its hash and fetches the compiled text once.
 *   live   what is happening now (`setLive`). It goes to the page and is never written to the world.
 *          `live.answer` is the owner's last answer on its card (card-answers.mjs), until the card is written again.
 *   world  what others write there is read from its record of changes, while a page is open.
 *   past   that record also says what things were (`history`): a face may ask it of what it sees now.
 */
import { liveFor, moneyless } from "./guest-view.mjs";
import { isOwner, isVisitor, manages } from "./roles.mjs";
import { isDeepStrictEqual } from "node:util";
import { compileFace, hashOf } from "./face-compile.mjs";
import { CHOICES, settingOf } from "./settings.mjs";
import { isDone, proofOf } from "../web/app/src/queue.ts";

const fail = (status, error, message) => ({ ok: false, status, error, message });
const MAX_KEPT = 300; // compiled faces
const MAX_TOLD = 300; // points of the past in one answer to a copilot
/** What a face made by an agent may do, whatever its kind declares: answer the question of its own thing. */
const AGENT_MAY = new Set(["answer"]);
/** A kind's face that somebody other than the owner gave counts as one an agent made. */
const byAgent = (kind) => Boolean(kind?.face && kind.registered_by && kind.registered_by !== "owner");
const named = (name) => typeof name === "string" && /^[\w.:-]{1,64}$/.test(name) && !/^(__proto__|constructor|prototype)$/.test(name);
const badName = (what) => fail(400, "bad_name", `${what} is 1 to 64 letters, digits or _ . : -`);
const TIMES = { shown: ["shown_at"], checked: ["shown_at", "checked_at"] };
/** A list of results with the times only the bridge writes: when each was first ready, and when it was ticked. */
export function timed(list, before, at) {
  return list.map((r) => {
    if (!r || typeof r !== "object") return r;
    const { shown_at, checked_at, ...own } = r, old = Array.isArray(before) ? before.find((o) => o.text === r.text) : null;
    for (const key of TIMES[r.state] ?? []) own[key] = old?.[key] ?? at;
    return own;
  });
}

export function createThings({ kernelUrl, onEvent = () => {}, compile = compileFace, fetch: ask = fetch, canvas = null, watched = () => false, drawn: draws = watched, pages = () => [], onAnswer = null, proofs = null, first = null, agreed = null, every = 2000, patience = 10_000, glance = 2000, settle = 400, now: clock = Date.now }) {
  const things = new Map(), kinds = new Map(), live = new Map();
  const sources = new Map(); // hash -> TSX
  const compiled = new Map(); // hash -> Promise<{ code } | { error }>
  const troubles = new Map(); // thing id -> { face, why }: what a page said of the face it drew
  const actors = new Map(); // kind, or "kind action" -> (name, args, thing, human) => answer; `answer` does it for the kinds that have none
  const forVisitors = new Set(); // the kinds visitors may act on too
  let wrote = () => {}; // (visitor, thing)
  const puts = new Map(); // kind -> (thing) => what its answer says besides, for kinds that are nothing to look at
  const answers = new Map(); // thing id -> what the owner answered on its card, for the owner's pages only
  const awaited = new Set(); // who waits to hear what a page made of a face
  const lastSaid = new Map(); // thing id -> what a page said of it last: it may have drawn before anybody waits
  const away = new Set(); // pages that said they are in the background
  const unseen = new Map(); // page -> thing id -> the version it has and shows no face of
  const declared = new Set(); // kinds said to be private here: they stay so whatever the world answers
  let changedThen = () => {}, readFirst = async () => {}; // for who keeps `live` up to date
  const isPrivate = (kind) => declared.has(kind) || kinds.get(kind)?.private === true;
  const goneOpen = new Set(); // ids of things anybody could see, now removed
  /** A thing only the owner may know of. One that was never known counts as such. */
  const hidden = (id) => { const t = things.get(id); return t ? isPrivate(t.kind) : !goneOpen.has(id); };
  /** `evt` for the owner's pages; the others get what is left of it. `gone`: ids they may have known that are no more. */
  function emit(evt, gone = []) {
    const open = {
      ...evt,
      changed: evt.changed.filter((t) => !isPrivate(t.kind)),
      removed: gone,
      ...(evt.kinds && { kinds: evt.kinds.filter((k) => !isPrivate(k.kind)) }),
      ...(evt.live && { live: Object.fromEntries(Object.keys(evt.live).filter((id) => !hidden(id)).map((id) => [id, live.get(id) ?? null])) }),
    };
    const nothing = !open.changed.length && !open.removed.length && !open.kinds?.length && !(open.live && Object.keys(open.live).length);
    onEvent(evt, nothing ? null : open);
  }
  /** The world's own answers, without what is private: for the kernel proxy and for scripts of others. */
  function redact(answer) {
    const marked = new Set(); // private kinds the answer itself names
    const secretKind = (kind) => isPrivate(kind) || marked.has(kind);
    const secret = (n) => Boolean(n && typeof n === "object" && (n.private === true || secretKind(n.kind) || secretKind(n.payload?.kind)
      || (things.has(n.object_id) && isPrivate(things.get(n.object_id).kind)) || secret(n.payload?.object) || secret(n.payload?.type)));
    const mark = (n) => {
      if (!n || typeof n !== "object") return;
      if (n.private === true && typeof n.kind === "string") marked.add(n.kind);
      Object.values(n).forEach(mark);
    };
    const clean = (v) => (Array.isArray(v) ? v.filter((x) => !secret(x)).map(clean)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => !secret(x)).map(([k, x]) => [k, clean(x)])) : v);
    mark(answer);
    return clean(answer);
  }
  let ready = false; // what stands here is all of the world
  let loaded = null, seq = 0; // seq: how far the world's record was read

  async function kernel(path, body) {
    try {
      const r = await ask(`${kernelUrl}${path}`, { signal: AbortSignal.timeout(5000), ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      const d = await r.json();
      return r.ok && d.ok ? d : fail(r.status, d.error || "refused", d.message ?? (d.reason ? `${d.path}: ${d.reason}` : d.error || "The world refused it."));
    } catch { return fail(503, "void_kernel_offline", "Void's world does not answer."); }
  }

  const keep = (text) => { const hash = hashOf(text); sources.set(hash, text); return hash; };
  const faceOf = (text, by) => (typeof text === "string" && text.trim() ? { hash: keep(text), ...(by && { by }) } : null);
  /** For the page: a face goes as its hash, because it is long and seldom changes. */
  const view = (t) => {
    const { face, face_by, ...data } = t.data ?? {};
    return { id: t.id, kind: t.kind, version: t.version, status: t.status, owner: t.owner ?? null, data, face: faceOf(face, face_by) };
  };
  const viewKind = (k) => ({ kind: k.kind, label: k.label, actions: k.actions ?? [], face: faceOf(k.face, byAgent(k) && "agent") });
  /** What is happening now with a thing, as the owner sees it. */
  const nowOf = (id) => (answers.has(id) ? { ...live.get(id), answer: answers.get(id) } : live.get(id) ?? null);
  const viewLive = (human) => Object.fromEntries((manages(human) ? [...new Set([...live.keys(), ...answers.keys()])].map((id) => [id, nowOf(id)]) : [...live].filter(([id]) => !hidden(id))).map(([id, now]) => [id, liveFor(human, now)]));

  function load() {
    return (loaded ??= (async () => {
      const w = await kernel("/world"), o = w.ok ? await kernel("/ontology") : w; // in this order: what changes in between is read again
      if (!o.ok) { loaded = null; return o; }
      seq = w.events_count ?? 0;
      for (const k of o.types) kinds.set(k.kind, k);
      for (const t of w.objects) things.set(t.id, t);
      ready = true;
      // A Void that was off, or came back from a copy, may hold what it promised to forget. That goes before anybody can read it.
      if (first) {
        const run = first;
        first = null;
        const remove = async (id) => { const d = await kernel("/objects/remove", { id, actor_id: "owner" }); if (d.ok) things.delete(id); return d; };
        await run({ things: { setting, forget, remove, list: (kind) => [...things.values()].filter((t) => t.kind === kind) } }).catch((err) => console.error(`[void-things] ${err.message}`)); // it is tried again with every beat
      }
      return { ok: true };
    })());
  }

  /** Keeps what is new and tells the page. An object that is null is gone. */
  function take(objects, types) {
    const changed = [], removed = [], defined = [], gone = [], met = [];
    for (const [name, k] of types) if (kinds.get(name)?.version !== k.version) {
      const was = isPrivate(name);
      kinds.set(name, k);
      defined.push(viewKind(k));
      if (!was && isPrivate(name)) gone.push(...[...things.values()].filter((t) => t.kind === name).map((t) => t.id));
    }
    for (const [id, o] of objects) {
      const old = things.get(id);
      if (!o) {
        if (old && isPrivate(old.kind)) removed.push(id); // the others never knew it: emit() drops it
        else if (old) { removed.push(id); gone.push(id); goneOpen.add(id); }
        if (things.delete(id)) { live.delete(id); troubles.delete(id); answers.delete(id); lastSaid.delete(id); }
      } else if (old?.version !== o.version || old.updated_at_ms !== o.updated_at_ms) { 
        goneOpen.delete(id);
        things.set(id, o);
        changed.push(view(o));
        if (answers.get(id)?.state === "delivered") { answers.delete(id); met.push(id); } // who got it wrote the card again
      }
    }
    if (changed.length || removed.length || defined.length) {
      emit({ type: "things", changed, removed, ...(defined.length && { kinds: defined }) }, gone);
      for (const id of met) tellAnswer(id);
      changedThen();
    }
  }

  async function read() {
    const there = await load();
    if (!there.ok) return there;
    const objects = new Map(), types = new Map();
    for (let more = true; more;) {
      const d = await kernel(`/events?since=${seq}`);
      if (!d.ok) return d;
      if (d.head_seq < seq || d.first_seq > seq + 1) { // a world that started again, or forgot what was not read yet: read all of it
        const had = [...things.keys()];
        loaded = null; ready = false; things.clear(); kinds.clear();
        const again = await load();
        if (again.ok) emit({ type: "things", changed: [...things.values()].map(view), removed: had.filter((id) => !things.has(id)), kinds: [...kinds.values()].map(viewKind) }, had.filter((id) => hidden(id)));
        return again;
      }
      for (const { seq: at, kind, object_id: id, payload } of d.events) {
        if (kind === "object.created" || kind === "object.updated") objects.set(id, payload.object);
        else if (kind === "object.removed") objects.set(id, null);
        else if (kind === "object.claimed") { const old = objects.get(id) ?? things.get(id); if (old) objects.set(id, { ...old, ...payload, status: "claimed" }); }
        else if (kind === "ontology.defined") types.set(payload.type.kind, payload.type);
        seq = at;
      }
      more = d.more && d.events.length > 0;
    }
    take(objects, types);
    return { ok: true };
  }
  let reading = Promise.resolve();
  /** One read at a time, so that an older one never comes after a newer one. */
  const sync = () => (reading = reading.then(read).catch(() => fail(500, "not_readable", "Void could not read the world's record.")));
  setInterval(() => { if (watched()) void sync(); }, every).unref?.();

  /** Creates a thing or changes it. `data` replaces all of it, as in the kernel. */
  async function put({ id, kind, data, status, owner }, actor = "owner") {
    const there = await load();
    if (!there.ok) return there;
    const d = await kernel("/objects", { id, kind, data, status, owner, actor_id: actor });
    if (!d.ok) return d;
    await sync();
    return { ok: true, thing: d.object };
  }
  /** Its card goes first, so that whoever hears that the thing is gone already knows who took the card. */
  async function drop(id, actor, why) {
    const d = await kernel("/objects/remove", { id, actor_id: actor });
    if (!d.ok) return d;
    canvas?.unstand(id, why);
    await sync();
    return { ok: true };
  }
  async function define({ kind, label, schema, actions, face, private: secret }, actor = "owner") {
    if (secret) declared.add(kind);
    const there = await load();
    if (!there.ok) return there;
    const bad = await unreadable(face);
    if (bad) return bad;
    const d = await kernel("/ontology/define", { kind, label, schema, actions, face, private: secret, registered_by: actor });
    if (!d.ok) return d;
    await sync();
    return { ok: true, kind: d.type };
  }

  function setLive(id, now) {
    if (JSON.stringify(live.get(id) ?? null) === JSON.stringify(now ?? null)) return;
    if (now) live.set(id, now); else live.delete(id);
    emit({ type: "things", changed: [], removed: [], live: { [id]: nowOf(id) } });
  }
  const tellAnswer = (id) => onEvent({ type: "things", changed: [], removed: [], live: { [id]: nowOf(id) } }, null);
  function setAnswer(id, now) {
    if (!things.has(id)) return;
    answers.set(id, now);
    tellAnswer(id);
  }

  function code(hash) {
    if (!sources.has(hash)) return null;
    let made = compiled.get(hash);
    if (!made) {
      made = compile(sources.get(hash));
      // A busy computer can be why it failed, so it is tried again next time.
      made.then((out) => { if (out.error && compiled.get(hash) === made) compiled.delete(hash); }, () => {});
    }
    compiled.delete(hash);
    compiled.set(hash, made); // the last one used is the last one thrown away
    if (compiled.size > MAX_KEPT) compiled.delete(compiled.keys().next().value);
    return made;
  }

  const agentMade = (t) => Boolean(t.data?.face && t.data.face_by === "agent") || byAgent(kinds.get(t.kind));
  /** What a container shows: only kinds its own data names. A face an agent made shows nothing but its own thing. */
  const showsOf = (t) => (!agentMade(t) && Array.isArray(t.data?.shows) ? t.data.shows : []);

  /** A face did something. `from` is the thing it draws, `id` the one it means. The page is asked, never believed.
   * Without `from` it was the page's own button: whatever a face says comes with the thing it draws (things.ts). */
  async function act({ from, id, name, args } = {}, human = null) {
    const there = await load();
    if (!there.ok) return there;
    const thing = things.get(id), maker = from === undefined ? null : things.get(from);
    if (!thing || maker === undefined) return fail(404, "not_found", "There is no such thing.");
    if (maker && thing !== maker && !showsOf(maker).includes(thing.kind)) return fail(403, "not_yours", "A face acts only on its own thing, or on what its thing shows.");
    if (isVisitor(human) && !forVisitors.has(thing.kind)) return fail(403, "not_for_visitors", "Only people of this space do that.");
    if (!kinds.get(thing.kind)?.actions?.includes(name)) return fail(403, "no_such_action", `A ${thing.kind} has no action "${String(name).slice(0, 40)}".`);
    if (maker && agentMade(maker) && !AGENT_MAY.has(name)) return fail(403, "not_for_this_face", "A face its agent made can only answer.");
    if (maker && actors.has(`${thing.kind} ${name}`)) return fail(403, "not_for_a_face", "Only a button of the page does that.");
    const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const run = actors.get(`${thing.kind} ${name}`) ?? actors.get(thing.kind) ?? (name === "answer" ? onAnswer : null);
    if (run && isVisitor(human)) {
      const done = await run(name, given, thing, human, maker === null);
      if (done?.ok && things.get(id)) await wrote(human, things.get(id));
      return done;
    }
    return run ? run(name, given, thing, human, maker === null) : fail(501, "nobody_does_it", `Nothing in Void carries out "${name}" for a ${thing.kind} yet.`);
  }

  /** What the person chose, or what holds when they said nothing (settings.mjs). One that deletes for good counts as far as the owner agreed to it (agreed.mjs), and without anybody to ask not at all. */
  function setting(name) {
    const { deletes, default: standard } = CHOICES[name];
    return !deletes ? settingOf(things.get("settings")?.data, name) : ready && agreed ? agreed.of(name, settingOf(things.get("settings")?.data, name)) : standard;
  }
  /** What the settings say that waits for the owner's press. */
  const waitsOf = (t) => { const waits = t.kind === "settings" ? agreed?.waiting() : null; return waits && { waits }; };
  /** For good: what happened before `before` (ms). Things stay as they are. */
  async function forget(before) {
    const out = await kernel("/history/forget", { before: Math.floor(before), actor_id: "owner" });
    if (out.ok) proofs?.forget(before, new Set([...things.values()].flatMap((t) => proofOf(t.data).map((p) => p.image ?? p.video))));
    return out;
  }

  /** Milliseconds or a date as text; less than zero is that long ago. */
  function moment(v) {
    const ms = typeof v === "string" && Number.isNaN(Number(v)) ? Date.parse(v) : Number(v);
    return ms < 0 ? Math.max(0, clock() + ms) : ms;
  }
  /** What things were: { points: [{ id, at, data }], from, more }, see kernel/src/history.rs. Only of the kinds in `among`, if given. */
  async function history({ kind, id, since, until, step, fields } = {}, among = null) {
    if ((kind == null) === (id == null) || ![kind ?? id].every(named)) return fail(400, "bad_question", "Ask for the history of one kind or of one id.");
    if (among && (kind != null ? !among.includes(kind) : !among.length)) return fail(403, "not_yours", "A face sees the history of its own thing, and of the kinds in its `shows`.");
    const q = new URLSearchParams(), kindsAsked = kind != null ? [kind] : among;
    if (kindsAsked) q.set("kind", kindsAsked.join());
    if (id != null) q.set("object", id);
    // What was written later about an older time is still in the world's record.
    const days = setting("history_days");
    if (days !== null) since = Math.max(since == null ? 0 : moment(since), clock() - days * 86_400_000);
    for (const [name, value] of [["since", since], ["until", until], ["step", step]]) if (value != null) {
      const ms = Math.round(name === "step" ? Number(value) : moment(value));
      if (!(ms >= 0)) return fail(400, "bad_question", `${name} is a time in milliseconds${name === "step" ? "" : ", or a date"}.`);
      q.set(name, ms);
    }
    if (fields != null) {
      if (!Array.isArray(fields) || !fields.length || fields.length > 40 || !fields.every(named)) return fail(400, "bad_question", "fields is a list of names in the data.");
      q.set("fields", fields.join());
    }
    const d = await kernel(`/history?${q}`);
    return d.ok ? { ok: true, points: d.points, from: d.from, more: d.more } : d;
  }
  /** The same for a face: `from` is the thing it draws, `sees` says which kinds whoever looks at it may see. */
  async function pastFor({ from, ...q }, sees) {
    const there = await load();
    if (!there.ok) return there;
    const maker = things.get(from);
    if (!maker) return fail(404, "not_found", "There is no such thing.");
    return history(q, (q.id === from ? [maker.kind] : showsOf(maker)).filter(sees));
  }

  // ---- For a copilot (void_view) ----

  /** What a page says of a face it drew, or could not draw. */
  function heard(said) {
    if (!things.has(said.id)) return;
    lastSaid.set(said.id, said);
    if (said.why) troubles.set(said.id, { face: said.face, why: said.why });
    else if (troubles.get(said.id)?.face === said.face) troubles.delete(said.id);
    awaited.forEach((f) => f(said));
  }

  /** What a page says of itself: whether it is in the background, or that it shows no face of a thing it has. */
  function heardOf({ page, away: gone, unseen: id, version }) {
    // Each load of a page has a name of its own: what the closed ones said goes now and then, or it would grow for as long as Void runs.
    if (away.size + unseen.size > 40) { const open = new Set([page, ...pages()]); for (const said of [away, unseen]) for (const p of said.keys()) if (!open.has(p)) said.delete(p); }
    if (id !== undefined) { if (!unseen.has(page)) unseen.set(page, new Map()); unseen.get(page).set(id, version); }
    else if (gone) away.add(page); else away.delete(page);
    awaited.forEach((f) => f(null));
  }

  /** Why no open page is going to draw this, as far as they said, and how long one is given to do it all the same. Null: one of them may. */
  function wontDraw(id, version) {
    const open = pages(), why = open.map((p) => (unseen.get(p)?.get(id) >= version ? "shows something else" : away.has(p) ? "is in the background" : null));
    if (!open.length || why.includes(null)) return null;
    // A tab behind another one still draws, so it has a moment to: what it finds wrong is still told.
    return { why: why.includes("shows something else") ? "shows something else" : "is in the background", wait: open.some((p) => away.has(p)) ? glance : settle };
  }

  /** Waits for a page to say that it drew this version of a thing with this face, or why it could not. */
  function drawing(id, face, version) {
    return new Promise((done) => {
      let short = 0, drew = false;
      const end = (out) => { clearTimeout(timer); clearTimeout(short); awaited.delete(hear); done(out); };
      let timer = setTimeout(() => end({ drawn: false, note: "A page is open but has not said that it drew it." }), patience);
      const look = () => {
        const not = !drew && wontDraw(id, version);
        clearTimeout(short);
        if (not) short = setTimeout(() => end({ drawn: false, note: `A page is open but ${not.why}, so nothing has drawn it yet.` }), not.wait);
      };
      const hear = (said) => {
        if (!said) return look();
        if (said.id !== id || said.face !== face) return;
        if (said.why) return end({ drawn: false, why: said.why });
        if (said.version >= version) { drew = true; clearTimeout(short); clearTimeout(timer); timer = setTimeout(() => end({ drawn: true }), settle); } // what runs after the drawing may still fail
      };
      awaited.add(hear);
      const early = lastSaid.get(id);
      if (early?.version >= version) hear(early);
      look();
    });
  }

  async function answer(t, out) {
    if (!draws()) return { ...out, drawn: false, note: "No page is open, so nothing has drawn it yet." };
    const face = t.data?.face || kinds.get(t.kind)?.face;
    const { why, ...drawn } = await drawing(t.id, face ? hashOf(face) : "", t.version);
    if (!why) return { ...out, ...drawn };
    return { ...out, ...drawn, ...fail(422, "face_does_not_work", `It is saved, but its face does not work: ${why}`) };
  }

  /** Compiled before anything is written, so that the world never gets a face that cannot be read. */
  async function unreadable(face) {
    if (face == null || face === "") return null;
    if (typeof face !== "string") return fail(400, "bad_face", "face is one text: a TSX module.");
    if (!face.trim()) return null;
    const hash = keep(face), { error } = await code(hash);
    if (!error) return null;
    return fail(422, "face_does_not_work", error);
  }

  /** `live` for a copilot's read: long words and long lists are cut, so that a whole kind stays short to read. */
  const brief = (v) => (typeof v === "string" ? (v.length > 160 ? `${v.slice(0, 159)}…` : v) : Array.isArray(v) ? v.slice(0, 12).map(brief)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, brief(x)])) : v);
  const liveOf = (id, by) => { const now = liveFor(by ? { role: "owner" } : null, nowOf(id)); return now ? { live: brief(now) } : {}; }; // `by`: the owner's own copilot
  const shownBy = (kind) => [...things.values()].filter((t) => showsOf(t).includes(kind) && canvas?.showing(t.id));

  let writing = Promise.resolve();
  /** One write at a time: the kernel replaces all of `data`, so two that read the same would lose one of them. */
  const inTurn = (run) => { const done = writing.then(run); writing = done.catch(() => {}); return done; };

  async function write({ id, kind, data, face, place }, by) {
    if (!named(id)) return badName("id");
    const old = things.get(id);
    if (!old && !named(kind)) return fail(400, "kind_needed", "A new thing needs a kind: a short name, such as note.");
    if (data !== undefined && (!data || typeof data !== "object" || Array.isArray(data) || "face" in data || "face_by" in data)) return fail(400, "bad_data", "data is an object, and a face is given as face, not inside it.");
    const bad = await unreadable(face);
    if (bad) return bad;
    const own = notToSay({ id, kind, data });
    if (own) return own;
    const next = { ...old?.data };
    for (const [key, value] of Object.entries(data ?? {})) if (value === null) delete next[key]; else next[key] = value;
    if (Array.isArray(data?.results) && keepsResults(kind ?? old.kind)) next.results = timed(data.results, old?.data.results, new Date().toISOString());
    if (face !== undefined) {
      delete next.face;
      delete next.face_by;
      if (face?.trim()) Object.assign(next, { face, face_by: "agent" });
    }
    const changes = !old || data !== undefined || face !== undefined || (kind !== undefined && kind !== old.kind);
    if (changes) {
      const d = await put({ id, kind, data: next }, by);
      if (!d.ok) return d;
      troubles.delete(id);
    }
    const t = things.get(id), shown = shownBy(t.kind);
    // What something on the canvas already shows needs no card of its own, unless each of its kind has one.
    const card = canvas?.stand(id, { title: typeof next.title === "string" ? next.title : undefined, place, project: typeof next.project === "string" ? next.project.trim() : undefined, make: place !== undefined || (!old && !puts.has(t.kind) && (!shown.length || carded.has(t.kind))) }) ?? null;
    return { ok: true, id, version: t.version, card, ...(!card && shown.length && { shown_by: shown.map((s) => s.id) }), changes, t };
  }

  const ownersWords = new Map(); // kind -> keys of its data
  /** A refusal when `data` changes what the owner said. `whole`: it takes the place of all that is there. */
  function notToSay({ id, kind, data }, { whole = false, old = things.get(id) } = {}) {
    const own = [kind, old?.kind].flatMap((k) => ownersWords.get(k) ?? []).find((key) => (whole || key in Object(data)) && !isDeepStrictEqual(data?.[key], old?.data?.[key]));
    return own ? fail(403, "not_yours_to_say", `"${own}" is what the person said. Nobody else writes it.`) : null;
  }
  const carded = new Set(); // kinds of which each new thing gets a card
  /** Lays `data` over version `from` of what is there; a key that is null goes away. In turn with every other write. */
  const patch = (id, kind, data, from, by) => inTurn(async () => {
    const old = things.get(id), next = { ...old?.data };
    if (old?.version !== from) return fail(409, "changed", "It changed a moment ago. Look again.");
    for (const [key, value] of Object.entries(data)) if (value === null) delete next[key]; else next[key] = value;
    return isDeepStrictEqual(next, old?.data) ? { ok: true } : put({ id, kind, data: next }, by);
  });
  const keepsResults = (kind) => Boolean(kinds.get(kind)?.schema?.properties?.results);

  const keepsProof = (kind) => Boolean(kinds.get(kind)?.schema?.properties?.proof);
  /** For who finished something: what is wrong with its proof, or nothing. */
  async function unproven({ kind, data }) {
    if (!keepsProof(kind) || data.auto || !isDone(data)) return {};
    const all = proofOf(data);
    if (!all.length) return { proof: "No proof yet, so it is not presented as finished. Hand one in with op proof." };
    for (const { label, url } of all) if (url && !(await proofs?.answers(url))) return { proof: `"${label}" does not answer: ${url}. Hand in another one.` };
    return {};
  }

  async function putOne(params, by) {
    if (params.data?.proof) return fail(400, "proof_by_op", "Hand in a proof with op proof: { id, label, file or url }.");
    const { changes, t, ...rest } = await inTurn(() => write(params, by));
    if (!rest.ok || !changes) return rest;
    const { waits } = waitsOf(t) ?? {};
    if (waits) return { ...rest, note: waits };
    if (puts.has(t.kind)) return { ...rest, ...(await puts.get(t.kind)(t)) };
    const out = { ...rest, ...(await unproven(t)) };
    // Inside another thing it is drawn by that one's face: only a face of its own is worth waiting for.
    if (out.card || (out.shown_by && params.face?.trim())) return answer(t, out);
    return out.shown_by ? out : { ...out, drawn: false, note: "It has no card of its own on the canvas. Give a place to make one." };
  }

  const OPS = {
    async thing_get({ id, kind }, by) {
      if (by) await readFirst();
      const sees = (name) => Boolean(by) || !isPrivate(name), lean = (data) => (by ? data : moneyless(data));
      if (id !== undefined) {
        const t = things.get(id);
        if (!t || !sees(t.kind)) return fail(404, "not_found", "There is no such thing.");
        const { face = null, face_by, ...data } = t.data ?? {};
        return { ok: true, id, kind: t.kind, version: t.version, data: lean(data), face, ...waitsOf(t), ...liveOf(id, by), ...(troubles.has(id) && { trouble: troubles.get(id).why }) };
      }
      if (kind !== undefined) {
        const k = kinds.get(kind);
        const known = [...things.values()].some((t) => t.kind === kind); // things may be of a kind nobody defined
        if ((!k && !known) || !sees(kind)) return fail(404, "not_found", "There is no such kind.");
        const its = [...things.values()].filter((t) => t.kind === kind).map((t) => {
          const { face, face_by, ...data } = t.data ?? {};
          return { id: t.id, data: lean(data), ...liveOf(t.id, by), ...(face && { face: true }), ...(troubles.has(t.id) && { trouble: troubles.get(t.id).why }) };
        });
        // What shows these may know of what none of them says, so what it has live comes too.
        const around = [...things.values()].filter((t) => live.has(t.id) && showsOf(t).includes(kind) && sees(t.kind)).map((t) => ({ id: t.id, ...liveOf(t.id, by) }));
        // A face from the owner's side is a file of theirs, and long: it is only said that there is one.
        const face = k?.face && !byAgent(k) ? true : k?.face ?? null;
        return { ok: true, kind, label: k?.label ?? kind, schema: k?.schema ?? {}, actions: k?.actions ?? [], face, things: its, ...(around.length && { shown_by: around }) };
      }
      return {
        ok: true,
        things: [...things.values()].filter((t) => sees(t.kind)).map((t) => ({ id: t.id, kind: t.kind, version: t.version, title: t.data?.title })),
        kinds: [...kinds.values()].filter((k) => sees(k.kind)).map((k) => ({ kind: k.kind, label: k.label, actions: k.actions ?? [], face: Boolean(k.face) })),
      };
    },

    /** Makes a thing or changes it. Only what is given changes; a key of `data` that is null goes away. `things` does several. */
    async thing_put({ things: several, ...one }, by) {
      if (several === undefined) return putOne(one, by);
      if (!Array.isArray(several) || !several.length || several.length > 100) return fail(400, "bad_things", "things is a list of 1 to 100 things, each as thing_put takes one.");
      const results = await Promise.all(several.map(async (p) => {
        const out = p && typeof p === "object" ? await putOne(p, by) : fail(400, "bad_things", "Each of things is an object.");
        return { id: p?.id, ...out };
      }));
      return { ok: results.every((r) => r.ok), things: results };
    },

    /** Changes one result of one thing, `n` from 1, without the list being sent again. */
    async result({ id, n, state, note }, by) {
      const out = await inTurn(() => {
        const t = things.get(id);
        if (!t) return fail(404, "not_found", "There is no such thing.");
        const list = t.data?.results;
        if (!keepsResults(t.kind) || !Array.isArray(list) || !list.length) return fail(400, "no_results", "It has no results. Write them with thing_put, as data.results.");
        if (!Number.isInteger(n) || n < 1 || n > list.length) return fail(400, "bad_n", `n is the number of a result, 1 to ${list.length}.`);
        const { note: _, ...kept } = list[n - 1];
        return write({ id, data: { results: list.with(n - 1, { ...kept, state, ...(note && { note }) }) } }, by);
      });
      return out.ok ? { ok: true, id, results: things.get(id).data.results, ...(await unproven(out.t)) } : out;
    },

    /** What shows a person that it is really there: a picture, a short video or a page. The same label again takes its place. */
    async proof({ id, label, file, url }, by) {
      const its = things.get(id);
      if (!its) return fail(404, "not_found", "There is no such thing.");
      if (!proofs || !keepsProof(its.kind)) return fail(400, "no_proof", `A ${its.kind} takes no proof.`);
      if (typeof label !== "string" || !label.trim() || label.length > 60) return fail(400, "bad_label", "label says what one sees, in 1 to 60 letters.");
      const { ok, ...made } = await proofs.take({ file, url });
      if (!ok) return { ok, ...made };
      const out = await inTurn(() => {
        const list = proofOf(things.get(id)?.data).filter((p) => p.label !== label.trim());
        return list.length < 3 ? write({ id, data: { proof: [...list, { label: label.trim(), ...made }] } }, by) : fail(400, "enough", "It has three proofs. Use one of their labels to replace it.");
      });
      return out.ok ? { ok: true, id, proof: things.get(id).data.proof } : out;
    },

    async thing_remove({ id }, by) {
      if (!things.has(id)) return fail(404, "not_found", "There is no such thing.");
      const d = await drop(id, by);
      if (!d.ok) return d;
      return { ok: true, removed: id };
    },

    /** The question a face asks with useHistory. Its answer keeps the newest points. */
    async history(q) {
      const d = await history(q);
      if (!d.ok) return d;
      const points = d.points.slice(-MAX_TOLD);
      return { ...d, points, more: d.more || points.length < d.points.length };
    },

    async kind_define({ kind, label, schema, actions, face }, by) {
      if (!named(kind)) return badName("kind");
      const bad = await unreadable(face);
      if (bad) return bad;
      const old = kinds.get(kind);
      const d = await define({ kind, label: label ?? old?.label, schema: schema ?? old?.schema, actions: actions ?? old?.actions, face }, by);
      if (!d.ok) return d;
      const out = { ok: true, kind, version: d.kind.version };
      const shown = face && [...things.values()].find((t) => t.kind === kind && !t.data?.face && canvas?.showing(t.id));
      return shown ? answer(shown, out) : out;
    },
  };

  /** The cards of things, for Void itself: what it takes away by itself may come back, what anybody else did may not. */
  const cards = canvas && {
    of: (id) => { const at = canvas.showing(id); return at && { ...at, since: canvas.since(id) }; },
    removedBy: (id) => canvas.removedBy(id),
    shown: (kind) => shownBy(kind).length > 0,
    /** Gives it a card at the end of the queue, or at `at`. One that has a card is moved to `at`. */
    stand(id, { title, project, at, w, by } = {}) {
      if (!canvas.showing(id)) canvas.stand(id, { title, make: true, queue: at ? undefined : project, by, ...(w && { place: { ...at, w } }) });
      if (at) canvas.move(canvas.showing(id).id, at);
    },
    /** The queues: the cards of these things, front first, and which project each is of. */
    line: (want) => canvas.line(want),
    take: (id) => canvas.unstand(id, "self"),
    remove: (id) => drop(id, "owner", "self"),
  };

  /** Its data as the world last had it, also when it is gone from there. Undefined when nothing is known of it. */
  async function last(id) {
    const d = await kernel(`/events?object=${encodeURIComponent(id)}&last=2`);
    if (!d.ok) throw new Error(d.message);
    return d.events.findLast((e) => e.payload?.object)?.payload.object.data;
  }

  /** The newest events of one thing, the oldest first. */
  async function past(id, last) {
    const d = await kernel(`/events?object=${encodeURIComponent(id)}&last=${last}`);
    if (!d.ok) throw new Error(d.message);
    return d.events;
  }

  return {
    cards, load, last, past, put, patch, notToSay, remove: (id) => drop(id, "owner", "self"), define, setLive, setAnswer, act, code, sync, hidden, redact, isPrivate,
    /** Changes some of a thing's data, in turn with the copilot's writes; a key that is null goes away. */
    change: async (id, data) => { const { ok, status, error, message } = await inTurn(() => write({ id, data }, "owner")); return ok ? { ok } : { ok, status, error, message }; },
    setting, forget,
    keepPrivate: (kind) => { declared.add(kind); },
    /** A new thing of this kind gets a card, also when something on the canvas shows it already. */
    keepCard: (kind) => { carded.add(kind); },
    /** A thing of this kind gets no card by itself; whoever wrote one hears what `run` finds out about it. */
    onPut: (kind, run) => { puts.set(kind, run); },
    /** These keys of its data are what the owner said, with a press. No tool writes them. */
    keepForOwner: (kind, keys) => { ownersWords.set(kind, keys); },
    list: (kind) => [...things.values()].filter((t) => t.kind === kind).map((t) => ({ id: t.id, updated_at_ms: t.updated_at_ms, data: t.data ?? {} })),
    /** `changed` hears of every change to things; `reading` is awaited before the copilot reads them. */
    watch: ({ changed, reading: before }) => { changedThen = changed; readFirst = before; },
    /** The thing_* and kind_define operations of void_view. `by` names the owner's copilot; anybody else may only look. Null when it is not one of them. */
    tool(op, params, by) {
      if (!Object.hasOwn(OPS, op)) return null;
      if (op !== "thing_get" && !by) return Promise.resolve(fail(403, "not_your_copilot", "Only your human's own copilot may make or change things."));
      return sync().then((there) => (there.ok ? OPS[op](params || {}, by) : there));
    },
    get: (id) => things.get(id) ?? null,
    kind: (name) => kinds.get(name) ?? null,
    trouble: (id) => troubles.get(id) ?? null,
    /** `run` hears of every change a visitor made. */
    onWrote: (run) => { wrote = run; },
    onAct: (kind, run, name, { visitors = false } = {}) => { actors.set(name ? `${kind} ${name}` : kind, run); if (visitors) forVisitors.add(kind); },
    /** Words of the owner to whoever works on a thing, as when they answer on its card. */
    tell: async (thing, text, human) => onAnswer?.("answer", { text }, thing, human),
    /** The /api/things routes. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {}, human = null } = {}) {
      const file = /^\/api\/things\/proof\/([^/]+)$/.exec(url.pathname)?.[1];
      if (file && proofs && req.method === "GET") return manages(human) ? proofs.serve(file, req) : new Response("Not here", { status: 404 });
      const route = /^\/api\/things(?:\/(face|act|said|history|proof))?$/.exec(url.pathname)?.[1] ?? (url.pathname === "/api/things" ? "list" : null);
      if (!route || req.method !== (route === "act" || route === "said" ? "POST" : "GET")) return null;
      let out;
      const owner = manages(human);
      const sees = (kind) => owner || !isPrivate(kind);
      const shown = () => [...things.values()].filter((t) => sees(t.kind));
      const theirs = (o) => (isOwner(human) ? o : { ...o, data: moneyless(o.data) }); // money is the owner's alone
      if (route === "list") {
        const there = await sync();
        out = there.ok ? { ok: true, things: shown().map(view).map(theirs), kinds: [...kinds.values()].filter((k) => sees(k.kind)).map(viewKind), live: viewLive(human) } : there;
      } else if (route === "face") {
        const hash = url.searchParams.get("hash") ?? "";
        const known = owner || shown().some((t) => view(t).face?.hash === hash) || [...kinds.values()].some((k) => sees(k.kind) && viewKind(k).face?.hash === hash);
        // As data, never as a script: nothing in Void may run it by its address.
        out = { ok: true, ...((known && (await code(hash))) || { error: "This face is not here any more." }) };
      } else if (route === "proof") { // which of its pages answer now
        const pages = owner ? proofOf(things.get(url.searchParams.get("id"))?.data).flatMap((p) => p.url ?? []) : [];
        const there = await Promise.all(pages.map((page) => proofs?.answers(page)));
        out = { ok: true, urls: pages.filter((_, i) => there[i]) };
      } else if (route === "history") {
        const { fields, ...q } = Object.fromEntries(url.searchParams);
        await load();
        const secret = !owner && [things.get(q.from)?.kind, q.kind].some((kind) => isPrivate(kind));
        out = secret ? fail(404, "not_found", "There is no such thing.") : await pastFor({ ...q, fields: fields?.split(",") }, sees);
        if (out.points) out.points = out.points.map(theirs);
      } else {
        const body = (await req.json().catch(() => null)) || {};
        const there = await load();
        const secret = !owner && [body.id, body.from].some((id) => things.has(id) && isPrivate(things.get(id).kind));
        if (!there.ok) out = there;
        else if (secret) out = route === "act" ? fail(404, "not_found", "There is no such thing.") : { ok: true };
        else if (route === "act") out = await act(body, human);
        else if (typeof body.page === "string") { // of itself: only a page of this Void is believed
          if (owner) heardOf({ page: body.page.slice(0, 64), away: Boolean(body.away), ...(body.unseen && { unseen: String(body.id), version: Number(body.version) || 0 }) });
          out = { ok: true };
        } else {
          heard({ id: body.id, face: String(body.face ?? "").slice(0, 64), why: body.why ? String(body.why).slice(0, 600) : null, version: Number(body.version) || 0 });
          out = { ok: true };
        }
      }
      const { status = 200, ...rest } = out;
      return Response.json(rest, { status, headers: { ...corsHeaders, "X-Content-Type-Options": "nosniff" } });
    },
  };
}
