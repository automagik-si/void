/** A world in memory with the answers of the real one (kernel/src/server.rs), for checks. A kind keeps its face. */
export function createWorld(now = Date.now) {
  const objects = new Map(), types = new Map(), events = [];
  let gone = 0;
  const record = (kind, object_id, payload) => events.push({ seq: events.length + 1, kind, object_id, payload, occurred_at_ms: now() });
  return async (address, { body } = {}) => {
    const { pathname, searchParams } = new URL(address), b = body ? JSON.parse(body) : {};
    // The real one keeps the names in an object in the order of the alphabet, not in the order they came in.
    const sorted = (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
    const answer = (d, status = 200) => new Response(JSON.stringify({ ok: status === 200, ...d }, sorted), { status, headers: { "content-type": "application/json" } });
    if (pathname === "/world") return answer({ objects: [...objects.values()], events_count: events.length });
    if (pathname === "/events") {
      const about = searchParams.get("object"), last = Number(searchParams.get("last") ?? events.length);
      const found = events.slice(Math.max(gone, Number(searchParams.get("since")))).filter((e) => !about || e.object_id === about);
      return answer({ events: found.slice(Math.max(0, found.length - last)), more: false, head_seq: events.length, first_seq: gone + 1 });
    }
    if (pathname === "/history") {
      const q = Object.fromEntries(searchParams), since = Number(q.since ?? 0), its = new Map();
      for (const { payload: { object: o }, occurred_at_ms } of events.slice(gone)) {
        if (!o || (q.kind && !q.kind.split(",").includes(o.kind)) || (q.object && o.id !== q.object)) continue;
        const all = its.get(o.id) ?? its.set(o.id, []).get(o.id);
        all.push({ id: o.id, at: Math.max(all.at(-1)?.at ?? 0, Math.min(o.data.as_of ?? occurred_at_ms, occurred_at_ms)), data: o.data });
      }
      const points = [...its].flatMap(([id, all]) => {
        const inside = all.filter((p) => p.at >= since && p.at <= Number(q.until ?? Infinity)), before = all.findLast((p) => p.at < since);
        const steps = q.step ? [...new Map(inside.map((p) => [Math.floor((p.at - since) / q.step), p])).values()] : inside;
        return [...(before && (inside.length || objects.has(id)) ? [before] : []), ...steps];
      }).sort((a, b) => a.at - b.at);
      const only = (data) => Object.fromEntries(Object.entries(data).filter(([name]) => !/^face(_by)?$/.test(name) && (!q.fields || q.fields.split(",").includes(name))));
      return answer({ points: points.map((p) => ({ ...p, data: only(p.data) })), from: Math.min(...[...its.values()].map((all) => all[0].at)), more: false });
    }
    if (pathname === "/history/forget") {
      const kept = events.findIndex((e, i) => i >= gone && e.occurred_at_ms >= b.before), before = gone;
      gone = kept < 0 ? events.length : kept;
      return answer({ forgotten: gone - before, first_seq: gone + 1 });
    }
    if (pathname === "/objects/remove") {
      const removed = objects.delete(b.id);
      if (removed) record("object.removed", b.id, {});
      return answer({ removed });
    }
    if (pathname === "/ontology") return answer({ types: [...types.values()] });
    if (pathname === "/ontology/define") {
      const face = b.face === undefined ? types.get(b.kind)?.face : b.face;
      const type = { kind: b.kind, label: b.label ?? b.kind, schema: b.schema ?? {}, actions: b.actions ?? [], ...(face && { face }), ...((b.private ?? types.get(b.kind)?.private) && { private: true }), registered_by: b.registered_by, version: (types.get(b.kind)?.version ?? 0) + 1 };
      types.set(b.kind, type);
      record("ontology.defined", null, { type });
      return answer({ type });
    }
    if (pathname === "/objects") {
      const old = objects.get(b.id);
      const object = { id: b.id, kind: b.kind ?? old?.kind, version: (old?.version ?? 0) + 1, owner: b.owner ?? old?.owner ?? null, status: b.status ?? old?.status ?? "active", data: b.data ?? old?.data ?? {}, updated_at_ms: now() };
      objects.set(b.id, object);
      record(old ? "object.updated" : "object.created", b.id, { object });
      return answer({ object });
    }
    return answer({ error: "not_found" }, 404);
  };
}
