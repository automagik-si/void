/** Circles of these relative sizes packed around the middle of a circle of radius `room`; none gets bigger than `max`. */
export function pack(sizes: number[], room: number, max: number): { x: number; y: number; r: number }[] {
  const GAP = 0.18;
  const out: { x: number; y: number; r: number }[] = [];
  for (const size of sizes) {
    const r = Math.sqrt(size);
    let spot = { x: 0, y: 0 };
    // Out along a spiral until it touches nobody.
    for (let k = 0; out.some((o) => Math.hypot(o.x - spot.x, o.y - spot.y) < o.r + r + GAP); k++) {
      const far = 0.09 * Math.sqrt(k), turn = k * 0.35;
      spot = { x: far * Math.cos(turn) * 2, y: far * Math.sin(turn) * 2 };
    }
    out.push({ ...spot, r });
  }
  if (!out.length) return out;
  // The middle of what came out goes to the middle of the planet.
  const mid = { x: (Math.min(...out.map((o) => o.x - o.r)) + Math.max(...out.map((o) => o.x + o.r))) / 2, y: (Math.min(...out.map((o) => o.y - o.r)) + Math.max(...out.map((o) => o.y + o.r))) / 2 };
  const reach = Math.max(...out.map((o) => Math.hypot(o.x - mid.x, o.y - mid.y) + o.r));
  const scale = Math.min(room / reach, max);
  return out.map((o) => ({ x: (o.x - mid.x) * scale, y: (o.y - mid.y) * scale, r: o.r * scale }));
}
