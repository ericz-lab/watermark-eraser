import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { type Job, Jobs } from "./jobs.ts";
import { kind } from "./kind.ts";
import type { Draw } from "./model.ts";
import { align, applyMask, featherEdges, grid, matchColors, maskTiles, placePatch, softMask, upscaleTiles } from "./public/pixels.ts";

const dirs: string[] = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), "parts-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))), chunk("IEND", Buffer.alloc(0))]));
}

const PARAMS = { scale: 2, quality: "fine", content: "photo" };
function form(tiles: unknown[], width = 200, height = 100) {
  const f = new FormData();
  f.set("meta", JSON.stringify({ name: "a.png", width, height, params: PARAMS, tiles }));
  for (const n of ["original", "thumb", ...kind.extras]) f.set(n, new Blob([png(200, 100)]));
  tiles.forEach((_, i) => { for (const n of kind.inputs) f.set(`${n}-${i}`, new Blob([png(64, 64)])); });
  return f;
}
const TILES = [{ x: 0, y: 0, size: 100 }, { x: 50, y: 0, size: 100 }, { x: 100, y: 0, size: 100 }];
async function settled(jobs: Jobs, id: number): Promise<Job> {
  for (let i = 0; i < 200; i++) { const j = jobs.get(id); if (j.status !== "working") return j; await Bun.sleep(5); }
  throw new Error("still working");
}

test("a job runs every part, keeps the answers and takes the result", async () => {
  const calls: Parameters<Draw>[0][] = [];
  const jobs = new Jobs(fresh(), kind, async (c) => { calls.push(c); return { ok: true, image: png(64, 64), model: "m", callId: 1 }; });
  const job = await settled(jobs, (await jobs.create(form(TILES))).id);
  expect(job.status).toBe("done");
  expect(calls.length).toBe(3);
  expect(calls[0]!.images.length).toBe(kind.inputs.length);
  expect(calls[0]!.tag).toBe(kind.tag);
  expect((await jobs.file(job.id, "out-2")).headers.get("content-type")).toBe("image/png");
  expect((await jobs.saveResult(job.id, png(8, 8), true)).hasResult).toBe(true);
  expect(jobs.file(job.id, "../main.db")).rejects.toThrow();
  await jobs.remove(job.id);
  expect(jobs.list()).toEqual([]);
});

test("a failure stops the waiting parts, and a retry runs only what is missing", async () => {
  let n = 0;
  let broken = true;
  const jobs = new Jobs(fresh(), kind, async () => {
    n++;
    if (n === 1) return { ok: true, image: png(64, 64) };
    await Bun.sleep(5);
    return broken ? { ok: false, error: "usage limit" } : { ok: true, image: png(64, 64) };
  });
  const five = [...TILES, ...TILES.slice(0, 2)];
  const job = await settled(jobs, (await jobs.create(form(five))).id);
  expect(job.status).toBe("failed");
  expect(job.error).toBe("usage limit");
  expect(job.parts.some((p) => p.status === "stopped")).toBe(true);
  const done = job.parts.filter((p) => p.status === "done").length;
  expect(jobs.saveResult(job.id, png(8, 8), false)).rejects.toThrow("not_done");
  broken = false;
  n = 1;
  jobs.retry(job.id);
  expect((await settled(jobs, job.id)).status).toBe("done");
  expect(n - 1).toBe(five.length - done);
});

test("an answer of another shape fails its part", async () => {
  const jobs = new Jobs(fresh(), kind, async () => ({ ok: true, image: png(90, 60) }));
  expect((await settled(jobs, (await jobs.create(form(TILES.slice(0, 1)))).id)).error).toBe("not_square");
});

test("a restart leaves an interrupted call for a person to retry", async () => {
  const dir = fresh();
  let calls = 0;
  const never: Draw = () => { calls++; return new Promise(() => {}); };
  const id = (await new Jobs(dir, kind, never).create(form(TILES))).id;
  while (calls < 2) await Bun.sleep(5);
  const again = new Jobs(dir, kind, never);
  again.kick();
  expect(again.get(id).status).toBe("failed");
  expect(again.get(id).error).toBe("interrupted");
  expect(calls).toBe(2);
});

test("bad requests keep nothing", async () => {
  const jobs = new Jobs(fresh(), kind, async () => ({ ok: false, error: "x" }));
  expect(jobs.create(form([{ x: 150, y: 0, size: 100 }]))).rejects.toThrow("outside");
  expect(jobs.create(form([{ x: 0.5, y: 0, size: 100 }]))).rejects.toThrow();
  expect(jobs.create(form(Array(kind.maxParts + 1).fill(TILES[0])))).rejects.toThrow("too_many_parts");
  expect(jobs.create(form(TILES, 300, 100))).rejects.toThrow("another size");
  const text = form(TILES);
  text.set("image-0", new Blob(["hello"]));
  expect(jobs.create(text)).rejects.toThrow("not a picture");
  await Bun.sleep(20);
  expect(jobs.list()).toEqual([]);
});

test("the grid covers the picture and stays inside it, and parts overlap", () => {
  for (const [w, h, s] of [[1000, 700, 313], [4000, 500, 500], [640, 640, 640], [300, 2400, 300]] as const) {
    const seen = new Uint8Array(w * h);
    for (const t of grid(w, h, s)) {
      expect(t.x >= 0 && t.y >= 0 && t.x + t.size <= w && t.y + t.size <= h).toBe(true);
      for (let y = t.y; y < t.y + t.size; y++) seen.fill(1, y * w + t.x, y * w + t.x + t.size);
    }
    expect(seen.includes(0)).toBe(false);
    const row = grid(w, h, s).filter((t) => t.y === 0);
    for (let i = 1; i < row.length; i++) expect(row[i - 1]!.x + s - row[i]!.x).toBeGreaterThan(s * 0.1);
  }
});

test("upscaling stays within the number of calls", () => {
  for (const [w, h] of [[1000, 1000], [4000, 4000], [3840, 2160], [512, 4096], [64, 64]] as const) for (const q of ["fast", "fine"] as const) for (const s of [2, 4]) {
    const n = upscaleTiles(w, h, s, q, 24).length;
    expect(n > 0 && n <= 24).toBe(true);
  }
  expect(upscaleTiles(600, 600, 2, "fine", 24).length).toBe(1);
});

test("mask parts cover every mark: one small mark, two corners, a pattern", () => {
  const w = 1600, h = 1200;
  const check = (rects: number[][]) => {
    const mask = new Uint8Array(w * h);
    for (const [x, y, rw, rh] of rects as [number, number, number, number][]) for (let j = y; j < y + rh; j++) mask.fill(255, j * w + x, j * w + x + rw);
    const tiles = maskTiles(mask, w, h, 12);
    const left = mask.slice();
    for (const t of tiles) {
      expect(t.x >= 0 && t.y >= 0 && t.x + t.size <= w && t.y + t.size <= h).toBe(true);
      for (let y = t.y; y < t.y + t.size; y++) left.fill(0, y * w + t.x, y * w + t.x + t.size);
    }
    expect(left.includes(255)).toBe(false);
    expect(tiles.length).toBeLessThanOrEqual(12);
    return tiles;
  };
  expect(check([[1300, 1100, 200, 40]])).toEqual([{ x: 1088, y: 688, size: 512 }]);
  expect(check([[0, 0, 100, 40], [1500, 1160, 100, 40]]).length).toBe(2);
  expect(check([[100, 580, 1400, 60]]).length).toBe(2);
  check(Array.from({ length: 60 }, (_, i) => [(i % 10) * 160 + 20, Math.floor(i / 10) * 200 + 20, 80, 30]));
});

test("a shifted answer is found, other colors do not matter, and a flat part stays", () => {
  const n = 80;
  // A fixed sequence, so the test is the same each time.
  let seed = 7;
  const noise = Float32Array.from({ length: n * n }, () => (seed = (seed * 16807) % 2147483647) % 256);
  const moved = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) moved[y * n + x] = 20 + 0.5 * (noise[((y + 2) % n) * n + ((x + n - 3) % n)] ?? 0);
  const found = align(noise, moved, n, 5);
  expect([found.dx, found.dy]).toEqual([-3, 2]);
  expect(found.score).toBeGreaterThan(0.99);
  expect(align(new Float32Array(n * n), noise, n, 5)).toEqual({ dx: 0, dy: 0, score: 1 });
});

test("colors go back to the original's, and detail stays", () => {
  const out = new Uint8ClampedArray([100, 100, 100, 255, 120, 120, 120, 255, 120, 120, 120, 255, 100, 100, 100, 255]);
  matchColors(out, 2, new Uint8ClampedArray([140, 110, 90, 255]), new Uint8ClampedArray([110, 110, 110, 255]), 1);
  expect([...out.slice(0, 8)]).toEqual([130, 100, 80, 255, 150, 120, 100, 255]);
});

test("only edges over an earlier part fade in", () => {
  const out = new Uint8ClampedArray(10 * 10 * 4).fill(255);
  featherEdges(out, 10, 4, 0);
  expect(out[3]).toBeLessThan(60);
  expect(out[5 * 4 + 3]).toBe(255);
  expect(out[9 * 4 + 3]).toBe(255);
});

test("the repair changes the marked area only, with the colors around it", () => {
  const w = 60, h = 40, r = 2;
  const original = new Uint8ClampedArray(w * h * 4).fill(100).map((v, i) => (i % 4 === 3 ? 255 : v));
  const mask = new Uint8Array(w * h);
  for (let y = 15; y < 25; y++) mask.fill(255, y * w + 20, y * w + 40);
  for (let i = 0; i < mask.length; i++) if (mask[i]) original.fill(250, i * 4, i * 4 + 3);
  const kept = original.slice();
  const soft = softMask(mask, w, h, r);
  mask.forEach((m, i) => { if (m) expect(soft[i]).toBe(255); });
  expect(soft[20 * w + 20 - 2 * r - 1]).toBe(0);
  const fill = original.slice(), covered = new Uint8Array(w * h);
  // The model's picture is 30 darker everywhere.
  const tile = { x: 10, y: 0, size: 40 };
  placePatch(fill, covered, kept, soft, w, h, tile, new Uint8ClampedArray(40 * 40 * 4).fill(70), softMask(mask, w, h, r * 4));
  applyMask(original, fill, covered, soft);
  expect(original[(20 * w + 30) * 4]).toBe(100);
  for (let i = 0; i < w * h; i++) {
    if (!soft[i]) expect(original[i * 4]).toBe(kept[i * 4]!);
    expect(original[i * 4 + 3]).toBe(255);
  }
});

// The two apps share these files; on a machine that has both sources, the copies must match.
test("the shared files match the other app's", async () => {
  const other = import.meta.dir.endsWith("ai-upscale") ? "watermark-eraser" : "ai-upscale";
  for (const f of ["images.ts", "model.ts", "jobs.ts", "app.test.ts", "public/pixels.ts", "public/canvas.ts", "public/compare.ts", "public/shell.ts"]) {
    const theirs = Bun.file(join(import.meta.dir, "..", other, f));
    if (await theirs.exists()) expect(await Bun.file(join(import.meta.dir, f)).text()).toBe(await theirs.text());
  }
});
