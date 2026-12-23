/** Where an answer stands: free room in what the person sees, in px of the window. Never over a card, a ship or a control. */
export type Rect = { x: number; y: number; w: number; h: number };
/** `cards` move with the view, `fixed` do not. `about`: what it stands beside. `line`: the middle of the upper edge of the line they write in. `zoom`: that of the view. */
export type Scene = { win: { w: number; h: number }; top: number; fixed: Rect[]; cards: Rect[]; about?: Rect | null; line: { x: number; y: number }; zoom?: number };
/** `k`, `dx`, `dy`: how the view has to change first, around the middle of the window. */
export type Spot = Rect & { k: number; dx: number; dy: number };

const GAP = 18, EDGE = 20, FAR = 0.55; // from there on a card shows only its name (purposes.js)
export const hits = (a: Rect, b: Rect, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const apart = (a: Rect, b: Rect) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

function best({ win, top, fixed, cards, about, line }: Scene, sizes: { w: number; h: number }[]): (Rect & { cost: number }) | null {
  const all = [...fixed, ...cards].filter((b) => hits(b, { x: 0, y: 0, ...win }));
  const most = sizes[0]!;
  let found: (Rect & { cost: number }) | null = null;
  for (const { w, h } of sizes) {
    const small = (most.w - w) * 0.7 + (most.h - h) * 0.9;
    if (found && small >= found.cost) continue;
    const xs = new Set([line.x - w / 2, EDGE, win.w - EDGE - w]), ys = new Set([line.y - GAP - h, top, (top + line.y - h) / 2]);
    if (about) { xs.add(about.x); ys.add(about.y); }
    for (const b of all) { xs.add(b.x + b.w + GAP).add(b.x - GAP - w); ys.add(b.y + b.h + GAP).add(b.y - GAP - h); }
    for (const x of xs) {
      if (x < EDGE || x + w > win.w - EDGE) continue;
      for (const y of ys) {
        if (y < top || y + h > win.h - EDGE) continue;
        const here = { x, y, w, h };
        const far = about ? apart(here, about) * 1.6 + Math.abs(y - Math.max(top, about.y)) * 0.25 + (x < about.x ? 12 : 0) : Math.abs(x + w / 2 - line.x) * 0.5 + Math.abs(line.y - y - h) * 0.35;
        const cost = small + far;
        if (found && cost >= found.cost) continue;
        if (all.some((b) => hits(here, b, GAP - 1))) continue;
        found = { ...here, cost };
      }
    }
  }
  return found;
}

const moved = (b: Rect, win: Scene["win"], k: number, dx: number, dy: number): Rect => ({ x: (b.x - win.w / 2) * k + win.w / 2 + dx, y: (b.y - win.h / 2) * k + win.h / 2 + dy, w: b.w * k, h: b.h * k });
const seen = (b: Rect, s: Scene) => b.x >= 0 && b.x + b.w <= s.win.w && b.y >= s.top - 8 && b.y + Math.min(b.h, 220) <= s.win.h;

/** Room for a short word, near the line. */
export const nook = (s: Scene, w = 340, h = 108): Spot | null => { const at = best(s, [{ w, h }, { w: 260, h: 104 }]); return at && { ...at, k: 1, dx: 0, dy: 0 }; };

/** Room to read in. When there is little, the view gives way as little as it can: that is asked once, before the first word. */
export function room(s: Scene, mayMove = true): Spot | null {
  const wide = Math.min(700, s.win.w - 2 * EDGE), sizes = [700, 620, 540, 460, 390, 330].flatMap((w) => [600, 480, 380, 280, 240, 200].map((h) => ({ w, h }))).filter((z) => z.w <= wide && z.h <= s.win.h - s.top);
  if (!sizes.length) return null;
  const now = best(s, sizes);
  if (now && ((now.w >= 460 && now.h >= 240) || !mayMove)) return { ...now, k: 1, dx: 0, dy: 0 };
  let found: (Spot & { cost: number }) | null = now && { ...now, k: 1, dx: 0, dy: 0 };
  if (!mayMove) return found;
  const some = [{ w: 620, h: 480 }, { w: 540, h: 380 }, { w: 460, h: 280 }, { w: 460, h: 240 }].filter((z) => z.w <= wide && z.h <= s.win.h - s.top);
  if (!some.length) return found;
  const zoom = s.zoom ?? 1, least = zoom < FAR ? 0 : FAR / zoom; // cards that can be read stay so
  for (const k of [1, 0.86, 0.72, 0.58].filter((k) => k >= least)) for (const dx of [0, -80, 80, -160, 160, -320, 320, -480, 480, -640, 640]) for (const dy of [0, -80, 80, -160, 160, -320, 320]) {
    let cost = 60 + (Math.abs(dx) + Math.abs(dy)) * 0.55 + (1 - k) * 700;
    if (found && cost >= found.cost) continue;
    const cards = s.cards.map((b) => moved(b, s.win, k, dx, dy)), about = s.about && moved(s.about, s.win, k, dx, dy);
    if (about && !seen(about, s)) continue;
    cost += cards.filter((b, i) => !seen(b, s) && seen(s.cards[i]!, s)).length * 90; // what goes out of sight is missed
    if (found && cost >= found.cost) continue;
    const at = best({ ...s, cards, about }, some);
    if (at && (!found || at.cost + cost < found.cost)) found = { ...at, cost: at.cost + cost, k, dx, dy };
  }
  return found;
}
