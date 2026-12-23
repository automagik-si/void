/**
 * Things: objects of the world (kernel/) that are drawn on the canvas, each by its own face. This keeps what the page
 * needs of them, tells it when one changes, and decides what a face may do. It knows no kind: a kind says itself which
 * actions it has, and whoever registers for one (`onAct`) carries them out.
 *
 *   face   thing.data.face, else its kind's, else none. The page gets its hash and fetches the compiled text once.
 *   live   what is happening now (`setLive`). It goes to the page and is never written to the world.
 */
import { compileFace, hashOf } from "./face-compile.mjs";

const fail = (status, error, message) => ({ ok: false, status, error, message });
const MAX_KEPT = 300; // compiled faces
/** What a face made by an agent may do, whatever its kind declares: answer the question of its own thing. */
const AGENT_MAY = new Set(["answer"]);

export function createThings({ kernelUrl, onEvent = () => {}, compile = compileFace, fetch: ask = fetch }) {
  const things = new Map(), kinds = new Map(), live = new Map();
  const sources = new Map(); // hash -> TSX
  const compiled = new Map(); // hash -> Promise<{ code } | { error }>
  const troubles = new Map(); // thing id -> { face, why }: what a page said of the face it drew
  const actors = new Map(); // kind -> (name, args, thing, who) => answer
  let loaded = null;

  async function kernel(path, body) {
    try {
      const r = await ask(`${kernelUrl}${path}`, { signal: AbortSignal.timeout(5000), ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      const d = await r.json();
      return r.ok && d.ok ? d : fail(r.status, d.error || "refused", d.reason ? `${d.path}: ${d.reason}` : d.error || "The world refused it.");
    } catch { return fail(503, "void_kernel_offline", "Void's world does not answer."); }
  }

  const keep = (text) => { const hash = hashOf(text); sources.set(hash, text); return hash; };
  const faceOf = (text, by) => (typeof text === "string" && text.trim() ? { hash: keep(text), ...(by && { by }) } : null);
  /** For the page: a face goes as its hash, because it is long and seldom changes. */
  const view = (t) => {
    const { face, face_by, ...data } = t.data ?? {};
    return { id: t.id, kind: t.kind, version: t.version, status: t.status, owner: t.owner ?? null, data, face: faceOf(face, face_by) };
  };
  const viewKind = (k) => ({ kind: k.kind, label: k.label, actions: k.actions ?? [], face: faceOf(k.face) });

  function load() {
    return (loaded ??= (async () => {
      const [w, o] = await Promise.all([kernel("/world"), kernel("/ontology")]);
      if (!w.ok || !o.ok) { loaded = null; return w.ok ? o : w; }
      for (const k of o.types) kinds.set(k.kind, k);
      for (const t of w.objects) things.set(t.id, t);
      return { ok: true };
    })());
  }

  /** Creates a thing or changes it. `data` replaces all of it, as in the kernel. */
  async function put({ id, kind, data, status, owner }, actor = "owner") {
    const there = await load();
    if (!there.ok) return there;
    const d = await kernel("/objects", { id, kind, data, status, owner, actor_id: actor });
    if (!d.ok) return d;
    things.set(d.object.id, d.object);
    onEvent({ type: "things", changed: [view(d.object)], removed: [] });
    return { ok: true, thing: d.object };
  }
  async function define({ kind, label, schema, actions, face }, actor = "owner") {
    const d = await kernel("/ontology/define", { kind, label, schema, actions, face, registered_by: actor });
    if (!d.ok) return d;
    kinds.set(kind, d.type);
    onEvent({ type: "things", changed: [], removed: [], kinds: [viewKind(d.type)] });
    return { ok: true, kind: d.type };
  }

  function setLive(id, now) {
    if (JSON.stringify(live.get(id) ?? null) === JSON.stringify(now ?? null)) return;
    if (now) live.set(id, now); else live.delete(id);
    onEvent({ type: "things", changed: [], removed: [], live: { [id]: now ?? null } });
  }

  function code(hash) {
    if (!sources.has(hash)) return null;
    let made = compiled.get(hash);
    compiled.delete(hash);
    compiled.set(hash, (made ??= compile(sources.get(hash)))); // the last one used is the last one thrown away
    if (compiled.size > MAX_KEPT) compiled.delete(compiled.keys().next().value);
    return made;
  }

  /** What a container shows: only kinds its own data names. A face an agent made shows nothing but its own thing. */
  const showsOf = (t) => (t.data?.face && t.data.face_by === "agent" ? [] : Array.isArray(t.data?.shows) ? t.data.shows : []);

  /** A face did something. `from` is the thing it draws, `id` the one it means. The page is asked, never believed. */
  async function act({ from, id, name, args } = {}, who = null) {
    const there = await load();
    if (!there.ok) return there;
    const thing = things.get(id), maker = things.get(from);
    if (!thing || !maker) return fail(404, "not_found", "There is no such thing.");
    if (thing !== maker && !showsOf(maker).includes(thing.kind)) return fail(403, "not_yours", "A face acts only on its own thing, or on what its thing shows.");
    if (!kinds.get(thing.kind)?.actions?.includes(name)) return fail(403, "no_such_action", `A ${thing.kind} has no action "${String(name).slice(0, 40)}".`);
    if (maker.data?.face && maker.data.face_by === "agent" && !AGENT_MAY.has(name)) return fail(403, "not_for_this_face", "A face its agent made can only answer.");
    const given = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const run = actors.get(thing.kind);
    return run ? run(name, given, thing, who) : fail(501, "nobody_does_it", `Nothing in Void carries out "${name}" for a ${thing.kind} yet.`);
  }

  return {
    load, put, define, setLive, act, code,
    get: (id) => things.get(id) ?? null,
    kind: (name) => kinds.get(name) ?? null,
    trouble: (id) => troubles.get(id) ?? null,
    onAct: (kind, run) => { actors.set(kind, run); },
    /** The /api/things routes. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {}, human = null } = {}) {
      const route = /^\/api\/things(?:\/(face|act|said))?$/.exec(url.pathname)?.[1] ?? (url.pathname === "/api/things" ? "list" : null);
      if (!route || req.method !== (route === "act" || route === "said" ? "POST" : "GET")) return null;
      let out;
      if (route === "list") {
        const there = await load();
        out = there.ok ? { ok: true, things: [...things.values()].map(view), kinds: [...kinds.values()].map(viewKind), live: Object.fromEntries(live) } : there;
      } else if (route === "face") {
        // As data, never as a script: nothing in Void may run it by its address.
        out = { ok: true, ...((await code(url.searchParams.get("hash") ?? "")) ?? { error: "This face is not here any more." }) };
      } else {
        const body = (await req.json().catch(() => null)) || {};
        if (route === "act") out = await act(body, human?.id ?? null);
        else {
          const face = String(body.face ?? "").slice(0, 64);
          if (things.has(body.id) && body.why) troubles.set(body.id, { face, why: String(body.why).slice(0, 600) });
          else if (troubles.get(body.id)?.face === face) troubles.delete(body.id);
          out = { ok: true };
        }
      }
      const { status = 200, ...rest } = out;
      return Response.json(rest, { status, headers: { ...corsHeaders, "X-Content-Type-Options": "nosniff" } });
    },
  };
}
