// Cutting a picture into square parts and putting the model's answers back, on plain arrays so
// the tests can run it. Shared by watermark-eraser and ai-upscale; keep the copies the same.

export type Tile = { x: number; y: number; size: number };
type Rect = { x1: number; y1: number; x2: number; y2: number };

/** The side of the square pictures the model was measured to make. */
export const MODEL_SIDE = 1254;
/** Longer pictures than this (long side / short side) are refused: square parts fit them badly. */
export const MAX_RATIO = 8;
const OVERLAP = 0.15;

function positions(length: number, size: number): number[] {
  if (length <= size) return [0];
  const n = Math.ceil((length - size) / (size * (1 - OVERLAP))) + 1;
  return Array.from({ length: n }, (_, i) => Math.round((i * (length - size)) / (n - 1)));
}

/** Overlapping squares over the whole picture, row by row. */
export function grid(width: number, height: number, size: number): Tile[] {
  const xs = positions(width, size);
  return positions(height, size).flatMap((y) => xs.map((x) => ({ x, y, size })));
}

/** The grid with the smallest parts, at least `size`, that needs at most `max` of them. */
function gridWithin(width: number, height: number, size: number, max: number, keep: (t: Tile) => boolean = () => true): Tile[] {
  const short = Math.min(width, height);
  for (let s = Math.min(size, short); ; s = Math.min(short, Math.ceil(s * 1.08))) {
    const tiles = grid(width, height, s).filter(keep);
    if (tiles.length <= max || s === short) return tiles;
  }
}

/** `fine` gives the model no more than it can draw at full size; `fast` uses the fewest calls. */
export function upscaleTiles(width: number, height: number, scale: number, quality: "fast" | "fine", max: number): Tile[] {
  const short = Math.min(width, height);
  return gridWithin(width, height, quality === "fast" ? short : Math.max(64, Math.floor(MODEL_SIDE / scale)), max);
}

/** Squares that cover every marked pixel with some of the picture around it. */
export function maskTiles(mask: Uint8Array, width: number, height: number, max: number): Tile[] {
  const short = Math.min(width, height);
  const largest = Math.min(short, MODEL_SIDE);
  const touches = (t: Tile) => {
    for (let y = t.y; y < t.y + t.size; y++) for (let x = t.x, i = y * width + x; x < t.x + t.size; x++, i++) if (mask[i]) return true;
    return false;
  };
  // Nearby strokes go into one part, as long as it still has context around them.
  const room = largest * 0.8;
  const boxes: Rect[] = [];
  for (const b of regions(mask, width, height)) boxes.push(b);
  if (boxes.length > 150) return gridWithin(width, height, largest, max, touches);
  const target = Math.min(room, 420);
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      const u = { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) };
      const inside = side(u) <= Math.max(target, side(a), side(b));
      if (inside) { boxes[i] = u; boxes.splice(j, 1); merged = true; break outer; }
    }
  }
  if (boxes.some((b) => side(b) > room)) return gridWithin(width, height, largest, max, touches);
  const tiles = boxes.map((b): Tile => {
    const size = Math.round(Math.min(largest, Math.max(Math.min(512, largest), side(b) * 1.6)));
    const at = (from: number, to: number, length: number) => Math.round(Math.min(length - size, Math.max(0, (from + to) / 2 - size / 2)));
    return { x: at(b.x1, b.x2, width), y: at(b.y1, b.y2, height), size };
  });
  return tiles.length <= max ? tiles : gridWithin(width, height, largest, max, touches);
}

const side = (r: Rect) => Math.max(r.x2 - r.x1, r.y2 - r.y1);

/** Boxes of the marked regions; marks in neighboring 16-pixel cells are one region. */
function regions(mask: Uint8Array, width: number, height: number): Rect[] {
  const cell = 16, cw = Math.ceil(width / cell), ch = Math.ceil(height / cell);
  const on = new Uint8Array(cw * ch);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) on[((y / cell) | 0) * cw + ((x / cell) | 0)] = 1;
  const out: Rect[] = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start]) continue;
    const r = { x1: cw, y1: ch, x2: 0, y2: 0 };
    const stack = [start];
    on[start] = 0;
    while (stack.length) {
      const c = stack.pop()!, cx = c % cw, cy = (c / cw) | 0;
      r.x1 = Math.min(r.x1, cx); r.y1 = Math.min(r.y1, cy); r.x2 = Math.max(r.x2, cx + 1); r.y2 = Math.max(r.y2, cy + 1);
      for (let ny = Math.max(0, cy - 1); ny <= Math.min(ch - 1, cy + 1); ny++) for (let nx = Math.max(0, cx - 1); nx <= Math.min(cw - 1, cx + 1); nx++) {
        const n = ny * cw + nx;
        if (on[n]) { on[n] = 0; stack.push(n); }
      }
    }
    out.push({ x1: r.x1 * cell, y1: r.y1 * cell, x2: Math.min(width, r.x2 * cell), y2: Math.min(height, r.y2 * cell) });
  }
  return out;
}

export function gray(rgba: Uint8ClampedArray): Float32Array {
  const g = new Float32Array(rgba.length / 4);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  return g;
}

/**
 * How far to move `out` so that it lies on `ref` (both n x n): the model may shift a picture by a
 * few pixels. `score` is their correlation there, 1 for the same picture; pixels with skip set are
 * left out. A flat picture has nothing to line up: no move, score 1.
 */
export function align(ref: Float32Array, out: Float32Array, n: number, range: number, skip?: Uint8Array): { dx: number; dy: number; score: number } {
  const at = (dx: number, dy: number) => {
    let c = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = range; y < n - range; y++) for (let x = range; x < n - range; x++) {
      const i = y * n + x;
      if (skip?.[i]) continue;
      const a = ref[i]!, b = out[(y - dy) * n + x - dx]!;
      c++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
    if (!c) return null;
    const va = saa / c - (sa / c) ** 2, vb = sbb / c - (sb / c) ** 2;
    if (va < 4) return null;
    return vb < 1e-6 ? 0 : (sab / c - (sa / c) * (sb / c)) / Math.sqrt(va * vb);
  };
  const still = at(0, 0);
  if (still === null) return { dx: 0, dy: 0, score: 1 };
  let best = { dx: 0, dy: 0, score: still };
  for (let dy = -range; dy <= range; dy++) for (let dx = -range; dx <= range; dx++) {
    const score = at(dx, dy) ?? 0;
    // A move must be clearly better than none.
    if (score > best.score + (best.dx || best.dy ? 0 : 0.002)) best = { dx, dy, score };
  }
  return best;
}

/** Moves the colors of `out` to those of `ref`, coarsely, and keeps the fine detail of `out`. */
export function matchColors(out: Uint8ClampedArray, n: number, refSmall: Uint8ClampedArray, outSmall: Uint8ClampedArray, m: number): void {
  for (let y = 0; y < n; y++) {
    const fy = Math.min(m - 1, Math.max(0, ((y + 0.5) * m) / n - 0.5)), y0 = fy | 0, y1 = Math.min(m - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < n; x++) {
      const fx = Math.min(m - 1, Math.max(0, ((x + 0.5) * m) / n - 0.5)), x0 = fx | 0, x1 = Math.min(m - 1, x0 + 1), wx = fx - x0;
      const p = (y * n + x) * 4;
      const a = (y0 * m + x0) * 4, b = (y0 * m + x1) * 4, c = (y1 * m + x0) * 4, d = (y1 * m + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = (refSmall[a + k]! - outSmall[a + k]!) * (1 - wx) + (refSmall[b + k]! - outSmall[b + k]!) * wx;
        const low = (refSmall[c + k]! - outSmall[c + k]!) * (1 - wx) + (refSmall[d + k]! - outSmall[d + k]!) * wx;
        out[p + k] = out[p + k]! + top * (1 - wy) + low * wy;
      }
    }
  }
}

/** Fades in a part's left and top edges where an earlier part lies below them. */
export function featherEdges(out: Uint8ClampedArray, n: number, left: number, top: number): void {
  for (let y = 0; y < n && (left || top); y++) for (let x = 0; x < n; x++) {
    const a = Math.min(left ? (x + 0.5) / left : 1, 1) * Math.min(top ? (y + 0.5) / top : 1, 1);
    if (a < 1) out[(y * n + x) * 4 + 3] = Math.round(255 * a);
  }
}

/** How strongly each pixel is replaced: 255 on every marked pixel, fading to 0 within 2 x r. */
export function softMask(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  // Grown by r and then averaged over r: a marked pixel's whole neighborhood is set, so it stays 255.
  const grown = box(box(mask, width, height, r, true, true), width, height, r, false, true);
  return box(box(grown, width, height, r, true, false), width, height, r, false, false);
}

/** A running window of 2r + 1 along rows or columns: its maximum (`grow`) or its average. */
function box(src: Uint8Array, width: number, height: number, r: number, rows: boolean, grow: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  const lines = rows ? height : width, length = rows ? width : height, step = rows ? 1 : width, jump = rows ? width : 1;
  for (let l = 0; l < lines; l++) {
    const base = l * jump;
    let sum = 0, count = 0;
    for (let i = 0; i < Math.min(r, length); i++) { sum += grow ? (src[base + i * step]! ? 1 : 0) : src[base + i * step]!; count++; }
    for (let i = 0; i < length; i++) {
      if (i + r < length) { sum += grow ? (src[base + (i + r) * step]! ? 1 : 0) : src[base + (i + r) * step]!; count++; }
      if (i - r - 1 >= 0) { sum -= grow ? (src[base + (i - r - 1) * step]! ? 1 : 0) : src[base + (i - r - 1) * step]!; count--; }
      out[base + i * step] = grow ? (sum > 0 ? 255 : 0) : Math.round(sum / count);
    }
  }
  return out;
}

/**
 * Puts one repaired part into `fill` (the whole picture's pixels). Its colors move by the average
 * difference just outside the mask; where parts overlap they fade into each other.
 */
export function placePatch(
  fill: Uint8ClampedArray, covered: Uint8Array, original: Uint8ClampedArray, soft: Uint8Array,
  width: number, height: number, tile: Tile, patch: Uint8ClampedArray, ring: Uint8Array,
): void {
  const n = tile.size;
  const shift = [0, 0, 0];
  let count = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (tile.y + y) * width + tile.x + x;
    if (!ring[i] || soft[i]) continue;
    const p = (y * n + x) * 4;
    if (original[i * 4 + 3]! < 255) continue;
    for (let k = 0; k < 3; k++) shift[k]! += original[i * 4 + k]! - patch[p + k]!;
    count++;
  }
  const ramp = Math.max(1, n * 0.1);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (tile.y + y) * width + tile.x + x;
    if (!soft[i]) continue;
    const p = (y * n + x) * 4;
    const toEdge = Math.min(
      tile.x > 0 ? x + 0.5 : ramp, tile.y > 0 ? y + 0.5 : ramp,
      tile.x + n < width ? n - x - 0.5 : ramp, tile.y + n < height ? n - y - 0.5 : ramp,
    );
    const a = covered[i] ? Math.min(1, toEdge / ramp) : 1;
    for (let k = 0; k < 3; k++) {
      const v = patch[p + k]! + (count ? shift[k]! / count : 0);
      fill[i * 4 + k] = fill[i * 4 + k]! * (1 - a) + v * a;
    }
    covered[i] = 1;
  }
}

/** The picture with `fill` shown through the soft mask. Other pixels, and all alpha, stay as they are. */
export function applyMask(original: Uint8ClampedArray, fill: Uint8ClampedArray, covered: Uint8Array, soft: Uint8Array): void {
  for (let i = 0; i < soft.length; i++) {
    if (!soft[i] || !covered[i]) continue;
    const a = soft[i]! / 255;
    for (let k = 0; k < 3; k++) original[i * 4 + k] = original[i * 4 + k]! * (1 - a) + fill[i * 4 + k]! * a;
  }
}
