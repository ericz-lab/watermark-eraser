import type { Kind } from "./jobs.ts";

export const kind: Kind = {
  tag: "erase",
  maxParts: 12,
  inputs: ["image", "mask"],
  extras: ["mask"],
  params: () => ({}),
  prompt: () => `Edit img1. It is a square crop of a larger picture. img2 is a mask of the same crop: white marks an overlay (a watermark, logo, caption or date stamp) that must go, black marks everything that stays.

Remove whatever overlay lies in the white area and rebuild what would be behind it, continuing the surrounding lines, texture, lighting, focus, grain and colors so the repair cannot be seen. Do not put any text, logo, signature or new object there.

Everything in the black area stays exactly as in img1: same framing, same position and scale, same colors. Do not crop, zoom, shift, rotate, sharpen or restyle. Do not draw the mask. Return one square picture of the same crop.`,
};

/** Asks for the overlays' boxes on a 0-1000 scale. */
export const DETECT_PROMPT = `Look at img1 and find every watermark laid over it: semi-transparent or solid site names, stock-photo marks, logos, user handles, date stamps or captions added on top of the picture. Text and logos that are part of the scene itself (signs, clothes, packaging, book covers) are not watermarks.

Answer with JSON only, no other words: {"boxes":[[x1,y1,x2,y2]]}. Coordinates are whole numbers from 0 to 1000, measured from the picture's left and top edges, as a share of its width (x) and height (y). Each box closely encloses one watermark. For a repeated pattern give one box per repeat, at most 40. With no watermark answer {"boxes":[]}.`;

export type Box = [number, number, number, number];

/** The boxes in a model's answer, 0-1 of the picture; null when it is not the asked JSON. */
export function parseBoxes(text: string): Box[] | null {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return null;
  let raw: unknown;
  try { raw = (JSON.parse(json) as { boxes?: unknown }).boxes; } catch { return null; }
  if (!Array.isArray(raw)) return null;
  const boxes: Box[] = [];
  for (const b of raw.slice(0, 40)) {
    if (!Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    const [x1, y1, x2, y2] = b.map((n: number) => Math.min(1000, Math.max(0, n)) / 1000) as Box;
    if (x2 > x1 && y2 > y1) boxes.push([x1, y1, x2, y2]);
  }
  return boxes;
}
