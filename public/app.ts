import { breathe, canvas, crop, encode, fit, loadImage, place } from "./canvas.ts";
import { applyMask, maskTiles, placePatch, softMask } from "./pixels.ts";
import { api, ApiError, busy, button, explain, h, type Job, render, say, start, submit, t } from "./shell.ts";

const MAX_PARTS = 12;

const strings = {
  en: {
    title: "Watermark Eraser", heading: "Erase it, keep the rest",
    intro: "Brush over a watermark, logo or date stamp, or let AI find it. The Space's picture model rebuilds what was behind it.",
    tip: "Only the brushed area and a thin soft edge around it change. Use it on pictures you own or may edit.",
    privacy: "Erasing sends the marked areas and what surrounds them to your Space's picture model. Find with AI sends a copy of the whole picture, at most 1600 pixels a side, to your Space's text model. Originals and results are saved in your Space.",
    editTitle: "Mark what to erase", editHint: "Cover the whole watermark. A little extra around it is fine.",
    brush: "Brush", eraser: "Eraser", size: "Size", clear: "Clear", find: "Find with AI", finding: "Looking…",
    found: "Marked {n} place(s). Check them, and fix them with the brush or the eraser.", none: "No watermark found. Brush over it by hand.",
    go: "Erase", needMask: "Brush over the watermark first.", canvas: "Area to erase",
  },
  zh: {
    title: "AI 去水印", heading: "只去水印，不动其他画面",
    intro: "涂抹水印、标志或日期，也可以让 AI 自动查找。Space 的图像模型会补出被遮住的画面。",
    tip: "只会改动涂抹区域和周围一圈很窄的过渡边缘。请只处理你拥有或有权修改的图片。",
    privacy: "去水印时，涂抹区域和周围画面会发给你的 Space 的图像模型。使用 AI 自动查找时，整张图会发给你的 Space 的文字模型（长边最多 1600 像素）。原图和结果保存在你的 Space。",
    editTitle: "标出要去掉的内容", editHint: "把水印完整盖住，稍微多涂一点没关系。",
    brush: "笔刷", eraser: "橡皮擦", size: "大小", clear: "清空", find: "AI 自动查找", finding: "正在查找…",
    found: "标出了 {n} 处，请检查，可用笔刷或橡皮擦修改。", none: "没有找到水印，请手动涂抹。",
    go: "开始去水印", needMask: "请先涂抹水印。", canvas: "要去掉的区域",
  },
};

const feather = (width: number, height: number) => Math.max(2, Math.min(12, Math.round(Math.max(width, height) / 400)));

function edit(picture: HTMLCanvasElement, name: string) {
  const { width, height } = picture;
  const { c: layer, ctx } = canvas(width, height);
  layer.className = "mask";
  let brush = Math.max(8, Math.round(Math.max(width, height) / 30));
  const largest = Math.max(60, Math.round(Math.max(width, height) / 6));
  let erasing = false, finding = false;
  let parts: number | null = 0;
  let last: { x: number; y: number } | null = null;

  const read = () => {
    const d = ctx.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3]! > 0 ? 255 : 0;
    return mask;
  };
  const tilesOf = (mask: Uint8Array) => (mask.includes(255) ? maskTiles(mask, width, height, MAX_PARTS) : []);
  const changed = () => { parts = tilesOf(read()).length; render(); };
  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    ctx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
    ctx.strokeStyle = "#ff2d6f";
    ctx.lineWidth = brush;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };
  const point = (e: PointerEvent) => {
    const r = layer.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height };
  };
  layer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || busy() || finding) return;
    layer.setPointerCapture(e.pointerId);
    last = point(e);
    stroke(last, last);
  });
  layer.addEventListener("pointermove", (e) => {
    if (!last) return;
    const p = point(e);
    stroke(last, p);
    last = p;
  });
  for (const end of ["pointerup", "pointercancel"]) layer.addEventListener(end, () => { if (last) { last = null; changed(); } });

  async function find() {
    finding = true;
    say("");
    try {
      const { boxes } = await api<{ boxes: number[][] }>("detect", { method: "POST", body: await encode(fit(picture, 1600), "image/jpeg", 0.92) });
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#ff2d6f";
      // A box is the model's estimate, so it gets a margin.
      const pad = Math.max(width, height) * 0.008;
      for (const [x1, y1, x2, y2] of boxes as [number, number, number, number][]) ctx.fillRect(x1 * width - pad, y1 * height - pad, (x2 - x1) * width + 2 * pad, (y2 - y1) * height + 2 * pad);
      parts = tilesOf(read()).length;
      finding = false;
      say(boxes.length ? t("found", { n: boxes.length }) : t("none"));
    } catch (e) {
      finding = false;
      say(explain(e instanceof ApiError ? e.code : "detect_failed", (e as Error).message));
    }
  }

  const go = () => submit(async () => {
    const mask = read();
    const tiles = tilesOf(mask);
    if (!tiles.length) throw new Error(t("needMask"));
    const whole = canvas(width, height);
    const px = whole.ctx.createImageData(width, height);
    for (let i = 0; i < mask.length; i++) { px.data[i * 4] = px.data[i * 4 + 1] = px.data[i * 4 + 2] = mask[i]!; px.data[i * 4 + 3] = 255; }
    whole.ctx.putImageData(px, 0, 0);
    const files: Record<string, Blob> = {
      original: await encode(picture, "image/png"), mask: await encode(whole.c, "image/png"), thumb: await encode(fit(picture, 360), "image/jpeg", 0.85),
    };
    for (const [i, tile] of tiles.entries()) {
      files[`image-${i}`] = await encode(crop(picture, tile).c, "image/jpeg", 0.95);
      files[`mask-${i}`] = await encode(crop(whole.c, tile).c, "image/png");
      await breathe();
    }
    return { file: name, width, height, params: {}, tiles, files };
  });

  const stage = h("div", { className: "canvas", style: `--ratio:${width / height}` }, picture, layer);
  layer.setAttribute("role", "img");
  return {
    stage,
    panel: () => {
      layer.setAttribute("aria-label", t("canvas"));
      const off = busy() || finding;
      const slider = h("input", { type: "range", min: "4", max: String(largest), value: String(brush), disabled: off });
      slider.oninput = () => { brush = Number(slider.value); };
      const tool = (text: string, on: boolean, value: boolean) => {
        const b = button(text, () => { erasing = value; render(); }, "", off);
        b.setAttribute("aria-pressed", String(on));
        return b;
      };
      return [
        h("h2", { textContent: t("editTitle") }), h("p", { textContent: t("editHint") }),
        h("div", { className: "actions" }, tool(t("brush"), !erasing, false), tool(t("eraser"), erasing, true),
          button(t("clear"), () => { ctx.clearRect(0, 0, width, height); changed(); }, "", off)),
        h("label", { className: "field" }, t("size"), slider),
        h("div", { className: "actions" }, button(t(finding ? "finding" : "find"), () => void find(), "", off), button(t("go"), () => void go(), "primary", off || !parts)),
        h("p", { className: "muted", textContent: parts ? t("calls", { n: parts }) : t("needMask") }),
      ];
    },
  };
}

async function compose(job: Job) {
  const { width, height } = job;
  const [original, maskImage] = await Promise.all(["original", "mask"].map((n) => loadImage(`api/jobs/${job.id}/files/${n}`))) as [HTMLImageElement, HTMLImageElement];
  const whole = canvas(width, height);
  whole.ctx.drawImage(maskImage, 0, 0);
  const md = whole.ctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = md[i * 4]! > 127 ? 255 : 0;
  const r = feather(width, height);
  const soft = softMask(mask, width, height, r);
  const ring = softMask(mask, width, height, r * 4);
  // White where a part is not compared with the original.
  const px = whole.ctx.createImageData(width, height);
  for (let i = 0; i < soft.length; i++) px.data[i * 4] = soft[i]!, px.data[i * 4 + 3] = 255;
  whole.ctx.putImageData(px, 0, 0);

  const { c, ctx } = canvas(width, height);
  ctx.drawImage(original, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height);
  const fill = new Uint8ClampedArray(pixels.data);
  const covered = new Uint8Array(width * height);
  let drift = false;
  for (const part of job.parts) {
    const answer = await loadImage(`api/jobs/${job.id}/files/out-${part.idx}`);
    const placed = place(original, answer, part, part.size, whole.c);
    if (placed.score < 0.8) drift = true;
    placePatch(fill, covered, pixels.data, soft, width, height, part, placed.ctx.getImageData(0, 0, part.size, part.size).data, ring);
    await breathe();
  }
  applyMask(pixels.data, fill, covered, soft);
  ctx.putImageData(pixels, 0, 0);
  return { blob: await encode(c, "image/png"), drift };
}

start({ id: "watermark-eraser", strings, edit, compose, facts: (job) => [`${job.width} × ${job.height}`] });
