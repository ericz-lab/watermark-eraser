// The app's server: the page and its API on the port ai-space gives it, loopback only.
// Bun only, no dependencies to install: `space app build` packs these files as they are.
import { resolve } from "node:path";
import { sniff } from "./images.ts";
import { handle, HttpError, jobRoutes, Jobs } from "./jobs.ts";
import { DETECT_PROMPT, kind, parseBoxes } from "./kind.ts";
import { connected, draw, look } from "./model.ts";
import page from "./public/index.html";

const port = Number(process.env.PORT) || 8711;
const jobs = new Jobs(resolve(process.env.SPACE_APP_DATA_DIR ?? "data"), kind, draw);

const detect = handle(async (req) => {
  const image = new Uint8Array(await req.arrayBuffer());
  if (!sniff(image) || image.length > 5 * 1024 * 1024) throw new HttpError(400, "image_type");
  let text: string;
  try { text = await look(DETECT_PROMPT, [image], "detect"); } catch (e) { throw new HttpError(502, "detect_failed", (e as Error).message); }
  const boxes = parseBoxes(text);
  if (!boxes) throw new HttpError(502, "detect_failed", "the model's answer could not be read");
  return Response.json({ boxes });
});

Bun.serve({
  hostname: "127.0.0.1",
  port,
  // Bun closes a request idle for 10 s by default; a model call can be quiet longer.
  idleTimeout: 255,
  maxRequestBodySize: 256 * 1024 * 1024,
  // Without this Bun serves the page in development mode, whose hot-reload socket stays open while
  // the page is; the Space counts that as use and refuses to upgrade or stop the app.
  development: false,
  routes: {
    "/": page,
    "/healthz": new Response("ok"),
    "/api/state": () => Response.json({ connected: connected() }),
    "/api/detect": { POST: detect },
    ...jobRoutes(jobs),
  },
});
jobs.kick();

console.log(`watermark-eraser listening on http://127.0.0.1:${port}`);
