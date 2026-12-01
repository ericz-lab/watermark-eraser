// Canvas helpers. Shared by watermark-eraser and ai-upscale; keep the copies the same.
import { align, gray, MODEL_SIDE, type Tile } from "./pixels.ts";

export type Source = HTMLCanvasElement | HTMLImageElement;

export function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingQuality = "high";
  return { c, ctx };
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** The decoded picture: turned as its EXIF says, and free of its metadata once encoded again. */
export async function decode(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const { c, ctx } = canvas(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function encode(c: HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Blob> {
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("encode"))), type, quality));
}

/** A scaled copy on white: the model gets no transparency. */
export function fit(src: HTMLCanvasElement, max: number): HTMLCanvasElement {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const { c, ctx } = canvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)));
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** One square part, drawn at `side` pixels on white. */
export function crop(src: Source, t: Tile, side = MODEL_SIDE) {
  const made = canvas(side, side);
  made.ctx.fillStyle = "#fff";
  made.ctx.fillRect(0, 0, side, side);
  made.ctx.drawImage(src, t.x, t.y, t.size, t.size, 0, 0, side, side);
  return made;
}

const N = 160, RANGE = 5;

/**
 * The model's answer for a part at `side` pixels, moved back onto the original. What the move
 * uncovers at an edge shows the unmoved answer, never the original: there the watermark would
 * come back, or a strip with other colors would show. `skip` (the mask's part) is not compared.
 */
export function place(src: Source, answer: Source, t: Tile, side: number, skip?: HTMLCanvasElement) {
  const { width, height } = answer instanceof HTMLImageElement ? { width: answer.naturalWidth, height: answer.naturalHeight } : answer;
  const pixels = (c: ReturnType<typeof crop>) => c.ctx.getImageData(0, 0, N, N).data;
  const small = canvas(N, N);
  small.ctx.drawImage(answer, 0, 0, width, height, 0, 0, N, N);
  let off: Uint8Array | undefined;
  if (skip) {
    const s = canvas(N, N);
    s.ctx.drawImage(skip, t.x, t.y, t.size, t.size, 0, 0, N, N);
    const d = pixels(s);
    off = Uint8Array.from({ length: N * N }, (_, i) => (d[i * 4]! > 0 ? 1 : 0));
  }
  const move = align(gray(pixels(crop(src, t, N))), gray(pixels(small)), N, RANGE, off);
  const out = crop(src, t, side);
  out.ctx.drawImage(answer, 0, 0, width, height, 0, 0, side, side);
  if (move.dx || move.dy) out.ctx.drawImage(answer, 0, 0, width, height, (move.dx * side) / N, (move.dy * side) / N, side, side);
  return { ...out, score: move.score };
}

/** Lets the page draw between long steps. */
export const breathe = () => new Promise<void>((ok) => setTimeout(ok, 0));
