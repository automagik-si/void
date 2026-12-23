/**
 * Your computers: which there are and how many agents work on each, and another one by asking (pairing.mjs). Which computer an
 * agent may come in from is not decided here: that rule is the bridge's own (bridge/computers.mjs, away.mjs), and holds with this turned off.
 * The page draws it itself (web/app/src/computers.tsx), because a press in it does something for good.
 */
import { isOwner } from "../../bridge/roles.mjs";
import { createPairing } from "./pairing.mjs";

let own = null;
const now = (what) => (params) => own?.[what](params) ?? { ok: false, error: "not_started", message: "Computers are not started in this Void." };

export default {
  id: "computers",
  name: "Computers",
  description: "Your other computers, and how many agents work on each. Ask your copilot to add one.",
  connect({ tell, broadcast }) { own ??= createPairing({ tell, changed: () => broadcast({ type: "computers" }) }); },
  ops: { computers: now("stand"), computer_add: now("add"), computer_remove: now("remove") },
  /** /api/computers, for the owner's own page: how it stands, a press on what was asked, and taking one away. */
  async handleHttp(req, url, { human, corsHeaders, isEnabled }) {
    if (url.pathname !== "/api/computers" || !own || !isEnabled()) return null;
    const json = ({ status = 200, ...body }) => Response.json(body, { status, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    if (!isOwner(human)) return json({ ok: false, status: 403, error: "owner_only" });
    if (req.method === "GET") return json({ ...(await own.stand()), status: 200 }); // without `hc` there is nothing to show, and nothing is wrong
    if (req.method !== "POST") return json({ ok: false, status: 405, error: "method" });
    const body = (await req.json().catch(() => null)) ?? {};
    return json(body.take !== undefined ? await own.take(body.take) : body.add !== undefined ? await own.put(body.add) : own.press(body));
  },
};
