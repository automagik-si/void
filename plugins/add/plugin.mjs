/**
 * What makes "Add a device or a person" (web/matrix/add.js) short: picking from the owner's network instead of typing (network.mjs),
 * and asking the copilot for it (asking.mjs; the page draws the question in web/app/src/adding.tsx). Turned off, that place is still there.
 */
import { isOwner } from "../../bridge/roles.mjs";
import { createAsking } from "./asking.mjs";
import { network } from "./network.mjs";

let own = null;
const now = (what) => (params) => own?.[what](params) ?? { ok: false, error: "not_started", message: "This is not started in this Void." };

export default {
  id: "add",
  name: "Adding",
  description: "Ask your copilot to add a phone or to invite somebody. Picks people and computers from your Tailscale network when you add one. Only you see the names, and nothing keeps them.",
  connect({ tell, broadcast }) { own ??= createAsking({ tell, changed: () => broadcast({ type: "adding" }) }); },
  ops: { add_device: now("device"), add_person: now("person") },
  /** For the owner's own page: /api/add/network, and /api/add with what the copilot asks and the press on it. */
  async handleHttp(req, url, { human, corsHeaders, isEnabled }) {
    const names = url.pathname === "/api/add/network";
    if ((!names && url.pathname !== "/api/add") || !own || !isEnabled()) return null;
    const json = ({ status = 200, ...body }, as = status) => Response.json(body, { status: as, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    if (!isOwner(human)) return json({ ok: false, error: "owner_only" }, 403);
    if (req.method === "GET") return json(names ? await network() : own.stand());
    if (names || req.method !== "POST") return json({ ok: false, error: "method" }, 405);
    return json(own.press((await req.json().catch(() => null)) ?? {}));
  },
};
