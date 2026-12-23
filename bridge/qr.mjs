/**
 * A QR code for a short address: bytes, error correction level M, versions 1 to 9 (up to 180 bytes). ISO/IEC 18004.
 * `qr(text)` gives the rows, each a list of 0 and 1, without the white border every reader needs around it.
 */
const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292], EC = [10, 16, 26, 18, 24, 16, 18, 22, 22], BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5];
const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3,
  (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

/** Multiplication in the field of 256 numbers that the correction codes are made in. */
function times(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i--) z = (z << 1) ^ ((z >>> 7) * 0x11d) ^ (((b >>> i) & 1) * a);
  return z;
}
function divisor(degree) {
  const d = Array(degree).fill(0);
  d[degree - 1] = 1;
  for (let i = 0, root = 1; i < degree; i++, root = times(root, 2)) for (let j = 0; j < degree; j++) d[j] = times(d[j], root) ^ (d[j + 1] || 0);
  return d;
}
function remainder(data, by) {
  const out = Array(by.length).fill(0);
  for (const b of data) { const f = b ^ out.shift(); out.push(0); by.forEach((c, i) => { out[i] ^= times(c, f); }); }
  return out;
}

/** The text and its correction codes, in the order they are drawn. */
function codewords(bytes, v) {
  const ec = EC[v - 1], blocks = BLOCKS[v - 1], total = TOTAL[v - 1], room = total - ec * blocks;
  const bits = [0, 1, 0, 0], put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const by = divisor(ec), short = Math.floor(room / blocks), long = room % blocks, parts = [];
  for (let i = 0, at = 0; i < blocks; i++) { const n = short + (i >= blocks - long ? 1 : 0); parts.push(data.slice(at, at += n)); }
  const out = [], codes = parts.map((p) => remainder(p, by));
  for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.length) out.push(p[i]);
  for (let i = 0; i < ec; i++) for (const c of codes) out.push(c[i]);
  return out;
}

/** How hard a drawing is to read: long runs, squares, what looks like a corner, too much of one colour. */
function penalty(m) {
  const n = m.length;
  let sum = 0, dark = 0;
  for (const get of [(i, j) => m[i][j], (i, j) => m[j][i]]) for (let i = 0; i < n; i++) {
    let line = "";
    for (let j = 0; j < n; j++) line += get(i, j);
    for (const run of line.match(/0{5,}|1{5,}/g) || []) sum += run.length - 2;
    for (let j = 0; j + 11 <= n; j++) if (["10111010000", "00001011101"].includes(line.slice(j, j + 11))) sum += 40;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    dark += m[y][x];
    if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) sum += 3;
  }
  return sum + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export function qr(text) {
  const bytes = new TextEncoder().encode(text), v = TOTAL.findIndex((t, i) => bytes.length + 2 <= t - EC[i] * BLOCKS[i]) + 1;
  if (!v) throw new Error("too long for a QR code");
  const n = 17 + 4 * v, m = Array.from({ length: n }, () => Array(n).fill(0)), fixed = m.map((r) => r.map(() => false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = dark ? 1 : 0; fixed[y][x] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const far = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, far !== 2 && far !== 4); }
  const places = v === 1 ? [] : v < 7 ? [6, n - 7] : [6, (n - 1) / 2, n - 7];
  for (const cy of places) for (const cx of places) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const format = (mask) => { // level M is 0
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((mask << 10) | rem) ^ 0x5412, bit = (i) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, 1);
  };
  format(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (bits >>> i) & 1); set(b, a, (bits >>> i) & 1); }
  }
  const all = codewords(bytes, v);
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let up = 0; up < n; up++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? n - 1 - up : up;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = (all[i >>> 3] >>> (7 - (i & 7))) & 1; i++; }
    }
  }
  const turn = (mask) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) m[y][x] ^= 1; };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) { turn(mask); format(mask); const p = penalty(m); if (p < least) { least = p; best = mask; } turn(mask); }
  turn(best);
  format(best);
  return m;
}
