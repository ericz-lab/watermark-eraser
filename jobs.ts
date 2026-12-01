// A job is one picture cut into square parts; each part is one call to the Space's picture model.
// The page cuts the parts and puts the answers back together (public/pixels.ts): the server has
// no image library. It keeps the files and runs the calls, so they go on after the page is closed.
// Shared by watermark-eraser and ai-upscale; keep the copies the same.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { dimensions, sniff } from "./images.ts";
import type { Draw } from "./model.ts";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message = code) { super(message); }
}

export type Tile = { x: number; y: number; size: number };
export type PartStatus = "queued" | "running" | "done" | "failed" | "stopped";
export type Part = Tile & { idx: number; status: PartStatus; error: string | null };
export type Job = {
  id: number; name: string; width: number; height: number; params: Record<string, unknown>;
  status: "working" | "done" | "failed"; parts: Part[]; error: string | null;
  hasResult: boolean; drift: boolean; createdAt: string;
};

export type Kind = {
  tag: string;
  maxParts: number;
  /** Input pictures of a part, in the order the prompt names them. */
  inputs: string[];
  /** Whole-picture files kept beside the original. */
  extras: string[];
  params: (raw: Record<string, unknown>) => Record<string, unknown>;
  prompt: (job: Job, part: Part) => string;
};

const MAX_PIXELS = 40_000_000;
const MAX_MODEL_IMAGE = 5 * 1024 * 1024;
const TIMEOUT_MS = 600_000;
const PARALLEL = 2;
const FILE = /^(original|thumb|mask|result|out-\d{1,2})$/;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
  params TEXT NOT NULL, has_result INTEGER NOT NULL DEFAULT 0, drift INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS parts (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
  x INTEGER NOT NULL, y INTEGER NOT NULL, size INTEGER NOT NULL,
  status TEXT NOT NULL, error TEXT, model TEXT, call_id INTEGER, PRIMARY KEY (job_id, idx)
);`;

type JobRow = { id: number; name: string; width: number; height: number; params: string; has_result: number; drift: number; created_at: string };

export class Jobs {
  readonly db: Database;
  private active = 0;

  constructor(private readonly dir: string, private readonly kind: Kind, private readonly draw: Draw) {
    mkdirSync(dir, { recursive: true });
    this.db = new Database(join(dir, "main.db"), { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    // A restart cut these calls off. They may have been paid for, so they wait for a person's retry.
    this.db.run("UPDATE parts SET status = 'failed', error = 'interrupted' WHERE status = 'running'");
    this.db.run("UPDATE parts SET status = 'stopped' WHERE status = 'queued' AND job_id IN (SELECT job_id FROM parts WHERE status = 'failed')");
  }

  private path(id: number, name: string) { return join(this.dir, "files", String(id), name); }

  get(id: number): Job {
    const r = this.db.query<JobRow, [number]>("SELECT * FROM jobs WHERE id = ?").get(id);
    if (!r) throw new HttpError(404, "not_found");
    const parts = this.db.query<Part, [number]>("SELECT idx, x, y, size, status, error FROM parts WHERE job_id = ? ORDER BY idx").all(id);
    const status = parts.some((p) => p.status === "queued" || p.status === "running") ? "working" : parts.every((p) => p.status === "done") ? "done" : "failed";
    return {
      id: r.id, name: r.name, width: r.width, height: r.height, params: JSON.parse(r.params), status, parts,
      error: parts.find((p) => p.status === "failed")?.error ?? null,
      hasResult: r.has_result === 1, drift: r.drift === 1, createdAt: r.created_at,
    };
  }

  list(): Job[] {
    return this.db.query<{ id: number }, []>("SELECT id FROM jobs ORDER BY id DESC LIMIT 60").all().map((r) => this.get(r.id));
  }

  async create(form: FormData): Promise<Job> {
    let meta: { name?: unknown; width?: unknown; height?: unknown; params?: unknown; tiles?: unknown };
    try { meta = JSON.parse(String(form.get("meta"))); } catch { throw new HttpError(400, "bad_request", "meta is not JSON"); }
    if (!meta || typeof meta !== "object") throw new HttpError(400, "bad_request", "meta is not an object");
    const width = whole(meta.width, 16), height = whole(meta.height, 16);
    if (width * height > MAX_PIXELS) throw new HttpError(400, "too_large");
    if (!Array.isArray(meta.tiles) || !meta.tiles.length) throw new HttpError(400, "bad_request", "no parts");
    if (meta.tiles.length > this.kind.maxParts) throw new HttpError(400, "too_many_parts");
    const tiles = meta.tiles.map((t: Partial<Tile> | null): Tile => {
      const tile = { x: whole(t?.x, 0), y: whole(t?.y, 0), size: whole(t?.size, 16) };
      if (tile.x + tile.size > width || tile.y + tile.size > height) throw new HttpError(400, "bad_request", "a part is outside the picture");
      return tile;
    });
    const params = this.kind.params(meta.params && typeof meta.params === "object" ? (meta.params as Record<string, unknown>) : {});

    // Everything is read and checked before anything is kept.
    const files: [string, Uint8Array][] = [];
    for (const name of ["original", "thumb", ...this.kind.extras]) {
      const { bytes, size } = await picture(form, name);
      if (name !== "thumb" && (size.width !== width || size.height !== height)) throw new HttpError(400, "bad_request", `${name} has another size`);
      files.push([name, bytes]);
    }
    for (let i = 0; i < tiles.length; i++) for (const input of this.kind.inputs) {
      const name = `${input}-${i}`;
      const { bytes } = await picture(form, name);
      if (bytes.length > MAX_MODEL_IMAGE) throw new HttpError(400, "too_large");
      files.push([name, bytes]);
    }

    const name = (typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : "picture").slice(0, 120);
    const id = Number(this.db.query("INSERT INTO jobs (name, width, height, params, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(name, width, height, JSON.stringify(params), new Date().toISOString()).lastInsertRowid);
    try {
      for (const [file, bytes] of files) await Bun.write(this.path(id, file), bytes);
      this.db.transaction(() => tiles.forEach((t, i) =>
        this.db.query("INSERT INTO parts (job_id, idx, x, y, size, status) VALUES (?, ?, ?, ?, ?, 'queued')").run(id, i, t.x, t.y, t.size)))();
    } catch (e) {
      this.db.query("DELETE FROM jobs WHERE id = ?").run(id);
      await rm(this.path(id, ""), { recursive: true, force: true });
      throw e;
    }
    this.kick();
    return this.get(id);
  }

  /** Runs again only what did not finish: finished parts are kept, not paid for twice. */
  retry(id: number): Job {
    if (this.get(id).status !== "failed") throw new HttpError(409, "not_failed");
    this.db.query("UPDATE parts SET status = 'queued', error = NULL WHERE job_id = ? AND status IN ('failed', 'stopped')").run(id);
    this.kick();
    return this.get(id);
  }

  /** Waiting parts are dropped; a call already running finishes, and its answer is kept. */
  stop(id: number): Job {
    this.get(id);
    this.db.query("UPDATE parts SET status = 'stopped' WHERE job_id = ? AND status = 'queued'").run(id);
    return this.get(id);
  }

  async remove(id: number): Promise<void> {
    if (this.get(id).parts.some((p) => p.status === "running")) throw new HttpError(409, "running");
    this.db.query("DELETE FROM jobs WHERE id = ?").run(id);
    await rm(this.path(id, ""), { recursive: true, force: true });
  }

  /** The finished picture, as the page put it together. */
  async saveResult(id: number, bytes: Uint8Array, drift: boolean): Promise<Job> {
    if (this.get(id).status !== "done") throw new HttpError(409, "not_done");
    if (!sniff(bytes)) throw new HttpError(400, "image_type");
    await Bun.write(this.path(id, "result"), bytes);
    this.db.query("UPDATE jobs SET has_result = 1, drift = ? WHERE id = ?").run(drift ? 1 : 0, id);
    return this.get(id);
  }

  async file(id: number, name: string): Promise<Response> {
    if (!FILE.test(name)) throw new HttpError(404, "not_found");
    this.get(id);
    const f = Bun.file(this.path(id, name));
    if (!(await f.exists())) throw new HttpError(404, "not_found");
    const type = sniff(await f.slice(0, 64).bytes()) ?? "application/octet-stream";
    return new Response(f, { headers: { "content-type": type, "cache-control": "private, no-cache", "x-content-type-options": "nosniff" } });
  }

  kick(): void {
    while (this.active < PARALLEL) {
      const next = this.db.query<{ job_id: number; idx: number }, []>("SELECT job_id, idx FROM parts WHERE status = 'queued' ORDER BY job_id, idx LIMIT 1").get();
      if (!next) return;
      this.db.query("UPDATE parts SET status = 'running', error = NULL WHERE job_id = ? AND idx = ?").run(next.job_id, next.idx);
      this.active++;
      void this.run(next.job_id, next.idx).finally(() => { this.active--; this.kick(); });
    }
  }

  private async run(id: number, idx: number): Promise<void> {
    let error: string | null = null, model: string | null = null, callId: number | null = null;
    try {
      const job = this.get(id);
      const images = await Promise.all(this.kind.inputs.map((n) => Bun.file(this.path(id, `${n}-${idx}`)).bytes()));
      const answer = await this.draw({ prompt: this.kind.prompt(job, job.parts[idx]!), images, tag: this.kind.tag, timeoutMs: TIMEOUT_MS });
      model = answer.model ?? null;
      callId = answer.callId ?? null;
      if (!answer.ok) error = answer.error;
      else {
        const type = sniff(answer.image);
        const size = type && dimensions(answer.image, type);
        // The parts go back by position, so an answer of another shape cannot be used.
        if (!size) error = "bad_answer";
        else if (Math.abs(size.width / size.height - 1) > 0.02) error = "not_square";
        else await Bun.write(this.path(id, `out-${idx}`), answer.image);
      }
    } catch (e) {
      error = (e as Error).message || "failed";
    }
    this.db.query("UPDATE parts SET status = ?, error = ?, model = ?, call_id = ? WHERE job_id = ? AND idx = ?").run(error ? "failed" : "done", error, model, callId, id, idx);
    if (error) {
      console.log(`job ${id} part ${idx} failed: ${error}`);
      // The other parts would most likely fail too (a usage limit, a refusal): do not pay to find out.
      this.db.query("UPDATE parts SET status = 'stopped' WHERE job_id = ? AND status = 'queued'").run(id);
    }
  }
}

function whole(v: unknown, min: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > 65_535) throw new HttpError(400, "bad_request", "a size or position is not valid");
  return v;
}

async function picture(form: FormData, name: string) {
  const f = form.get(name);
  if (!(f instanceof Blob)) throw new HttpError(400, "bad_request", `${name} is missing`);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = sniff(bytes);
  const size = type && dimensions(bytes, type);
  if (!size) throw new HttpError(400, "image_type", `${name} is not a picture`);
  return { bytes, size };
}

/** The API both apps share. `handle` turns a thrown HttpError into its JSON answer. */
export function jobRoutes(jobs: Jobs) {
  const id = (req: Request) => Number((req as Request & { params: Record<string, string> }).params.id);
  return {
    "/api/jobs": {
      GET: handle(() => Response.json({ jobs: jobs.list() })),
      POST: handle(async (req) => Response.json({ job: await jobs.create((await req.formData()) as unknown as FormData) }, { status: 201 })),
    },
    "/api/jobs/:id": {
      GET: handle((req) => Response.json({ job: jobs.get(id(req)) })),
      DELETE: handle(async (req) => { await jobs.remove(id(req)); return Response.json({ ok: true }); }),
    },
    "/api/jobs/:id/retry": { POST: handle((req) => Response.json({ job: jobs.retry(id(req)) })) },
    "/api/jobs/:id/stop": { POST: handle((req) => Response.json({ job: jobs.stop(id(req)) })) },
    "/api/jobs/:id/result": {
      PUT: handle(async (req) => Response.json({ job: await jobs.saveResult(id(req), new Uint8Array(await req.arrayBuffer()), new URL(req.url).searchParams.get("drift") === "1") })),
    },
    "/api/jobs/:id/files/:name": {
      GET: handle((req) => jobs.file(id(req), (req as Request & { params: Record<string, string> }).params.name!)),
    },
  };
}

export function handle(fn: (req: Request) => Response | Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ code: e.code, error: e.message }, { status: e.status });
      console.error(e);
      return Response.json({ code: "failed", error: "the request failed" }, { status: 500 });
    }
  };
}
