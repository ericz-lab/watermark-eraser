// The Space's model service (docs/model.md in ai-space). No model is named: the Space picks one
// for this app and tag, so the operator can change it from the panel.
export type Picture = { ok: true; image: Uint8Array; model?: string; callId?: number } | { ok: false; error: string; model?: string; callId?: number };
export type DrawCall = { prompt: string; images: Uint8Array[]; tag: string; timeoutMs: number };
export type Draw = (call: DrawCall) => Promise<Picture>;

type Answer = { ok?: boolean; error?: string; text?: string; images?: { data: string }[]; call?: { id?: number; model?: string } };

export const connected = () => Boolean(process.env.SPACE_API_URL && process.env.SPACE_APP_TOKEN);

async function post(path: string, body: Record<string, unknown>, images: Uint8Array[], timeoutMs: number): Promise<Answer> {
  if (!connected()) return { ok: false, error: "SPACE_API_URL and SPACE_APP_TOKEN are missing: run the app inside ai-space" };
  try {
    const res = await fetch(new URL(path, process.env.SPACE_API_URL), {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.SPACE_APP_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ ...body, timeoutMs, images: images.map((b) => ({ data: Buffer.from(b).toString("base64") })) }),
      signal: AbortSignal.timeout(timeoutMs + 60_000),
      // Bun's fetch drops a connection idle for 5 minutes; a model call sends nothing until it answers.
      timeout: false,
    } as RequestInit);
    const data = (await res.json().catch(() => null)) as Answer | null;
    if (!data) return { ok: false, error: `ai-space answered something unreadable (HTTP ${res.status})` };
    return res.ok && data.ok ? data : { ...data, ok: false, error: data.error || `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: `cannot reach ai-space: ${(e as Error).message}` };
  }
}

/** One picture made from the prompt and the input pictures (img1, img2, ... in order). */
export const draw: Draw = async ({ prompt, images, tag, timeoutMs }) => {
  const a = await post("/api/model/image", { prompt, tag }, images, timeoutMs);
  const meta = { model: a.call?.model, callId: a.call?.id };
  if (!a.ok) return { ok: false, error: a.error ?? "the model call failed", ...meta };
  const first = a.images?.[0];
  if (!first) return { ok: false, error: "the model returned no picture", ...meta };
  return { ok: true, image: new Uint8Array(Buffer.from(first.data, "base64")), ...meta };
};

/** A text answer about the pictures. */
export async function look(prompt: string, images: Uint8Array[], tag: string, timeoutMs = 180_000): Promise<string> {
  const a = await post("/api/model/run", { prompt, tag }, images, timeoutMs);
  if (!a.ok || typeof a.text !== "string") throw new Error(a.error ?? "the model call failed");
  return a.text;
}
