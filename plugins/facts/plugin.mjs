/** Live facts: how the things that a task card names really stand (facts.mjs). What reads them are springs (bridge/springs.mjs), so nobody has to keep it true by hand. */
import { createFacts } from "./facts.mjs";

let own = null, world = async () => ({ ok: true });

export default {
  id: "facts",
  name: "Live facts",
  description: "What a card names, as a change on GitHub, a release, a page or a computer, is read by Void itself. So a card says how it is, and not how it was.",
  connect({ world: answers, ...ctx }) { world = answers ?? world; if (ctx.river) own ??= createFacts(ctx); },
  async live(now) {
    if (!own) return {};
    if (now.ask) await own.look(now);
    return own.live({ ...now, world: (await world()).ok });
  },
};
