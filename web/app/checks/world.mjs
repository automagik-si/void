/** A world in memory with the answers of the real one (kernel/src/server.rs), for checks. A kind keeps its face. */
export function createWorld() {
  const objects = new Map(), types = new Map(), events = [];
  const record = (kind, object_id, payload) => events.push({ seq: events.length + 1, kind, object_id, payload });
  return async (address, { body } = {}) => {
    const { pathname, searchParams } = new URL(address), b = body ? JSON.parse(body) : {};
    const answer = (d, status = 200) => Response.json({ ok: status === 200, ...d }, { status });
    if (pathname === "/world") return answer({ objects: [...objects.values()], events_count: events.length });
    if (pathname === "/events") return answer({ events: events.slice(Number(searchParams.get("since"))), more: false, head_seq: events.length });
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
      const object = { id: b.id, kind: b.kind ?? old?.kind, version: (old?.version ?? 0) + 1, owner: b.owner ?? old?.owner ?? null, status: b.status ?? old?.status ?? "active", data: b.data ?? old?.data ?? {}, updated_at_ms: Date.now() };
      objects.set(b.id, object);
      record(old ? "object.updated" : "object.created", b.id, { object });
      return answer({ object });
    }
    return answer({ error: "not_found" }, 404);
  };
}
