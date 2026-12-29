/** Live facts: what a task card names is read by Void itself, so nobody has to keep it true by hand (facts.mjs, sources.mjs). */
import { createFacts } from "./facts.mjs";

let own = null;

export default {
  id: "facts",
  name: "Live facts",
  description: "What a card names, as a change on GitHub, a release, a page or a computer, is read by Void itself. So a card says how it is, and not how it was.",
  connect({ stateDir, tell, busy, hears, on }) { own ??= createFacts({ stateDir, tell, busy, hears, on }); },
  live: (now) => own?.live(now) ?? {},
};
