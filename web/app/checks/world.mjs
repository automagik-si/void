/** A world in memory with the answers of the real one (kernel/src/server.rs), for checks. A kind keeps its face. */
export function createWorld() {
  const objects = new Map(), types = new Map();
  return async (address, { body } = {}) => {
    const { pathname } = new URL(address), b = body ? JSON.parse(body) : {};
    const answer = (d, status = 200) => Response.json({ ok: status === 200, ...d }, { status });
    if (pathname === "/world") return answer({ objects: [...objects.values()] });
    if (pathname === "/ontology") return answer({ types: [...types.values()] });
    if (pathname === "/ontology/define") {
      const type = { kind: b.kind, label: b.label ?? b.kind, schema: b.schema ?? {}, actions: b.actions ?? [], ...(b.face && { face: b.face }), version: (types.get(b.kind)?.version ?? 0) + 1 };
      types.set(b.kind, type);
      return answer({ type });
    }
    if (pathname === "/objects") {
      const old = objects.get(b.id);
      const object = { id: b.id, kind: b.kind ?? old?.kind, version: (old?.version ?? 0) + 1, owner: b.owner ?? old?.owner ?? null, status: b.status ?? old?.status ?? "active", data: b.data ?? old?.data ?? {} };
      objects.set(b.id, object);
      return answer({ object });
    }
    return answer({ error: "not_found" }, 404);
  };
}
