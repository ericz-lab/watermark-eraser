// What both apps' pages share: language, theme, the history, and a job's progress and result.
// Shared by watermark-eraser and ai-upscale; keep the copies the same.
// Relative URLs only: ai-space serves the app under an origin of its own.
import { decode } from "./canvas.ts";
import { Compare } from "./compare.ts";
import { MAX_RATIO } from "./pixels.ts";

export type Part = { idx: number; x: number; y: number; size: number; status: string; error: string | null };
export type Job = {
  id: number; name: string; width: number; height: number; params: Record<string, unknown>;
  status: "working" | "done" | "failed"; parts: Part[]; error: string | null; hasResult: boolean; drift: boolean; createdAt: string;
};
export type Lang = "en" | "zh";
export type Strings = Record<Lang, Record<string, string>>;
type Theme = "system" | "light" | "dark";
type Child = Node | string | null | false | undefined;

const COMMON: Strings = {
  en: {
    language: "Language", theme_system: "Theme: system", theme_light: "Theme: light", theme_dark: "Theme: dark", themeNext: "click to change",
    choose: "Choose a picture", drop: "Drop a picture here, or paste one", limits: "JPEG, PNG or WebP, up to 40 megapixels",
    privacy: "Generating sends these parts of the picture to your Space's picture model. Originals and results are saved in your Space.",
    newPicture: "New picture", back: "Choose another", history: "History", empty: "Finished pictures are listed here.",
    calls: "{n} picture-model call(s), usually 1 to 2 minutes each, 2 at a time", uploading: "Preparing and uploading…",
    working: "{done} of {total} parts done. You can close this page; the work goes on.", composing: "Putting the picture together…",
    stop: "Stop", retry: "Retry the unfinished parts", remove: "Delete", removeSure: "Click again to delete", download: "Download",
    before: "Before", after: "After", slider: "Compare before and after", zoomIn: "Zoom in", zoomOut: "Zoom out", zoomHint: "Zoomed in: drag the picture to move it, and the round handle to compare.",
    drift: "The model changed part of this picture more than expected. Compare closely before you use it.",
    failedTitle: "Not finished", stopped: "Stopped. Finished parts are kept, so a retry runs only the rest.", doneTitle: "Done", workingTitle: "Working…",
    s_working: "working", s_done: "done", s_failed: "not finished", saveFailed: "The result is shown but could not be saved in your Space. It is made again when you reopen it.",
    notConnected: "This app is not connected to ai-space, so it cannot make pictures.",
    e_image_type: "This file cannot be read as a picture.", e_too_large: "The picture is too large (40 megapixels at most).",
    e_ratio: "The picture is too long and narrow (8:1 at most).", e_too_many_parts: "This needs too many parts.", e_small: "The picture is too small (64 pixels a side at least).",
    e_interrupted: "The app restarted during this call.", e_not_square: "The model returned a picture of another shape. Retry.", e_bad_answer: "The model's picture could not be read. Retry.",
    e_running: "A call is still running. Delete the picture when it ends.", e_encode: "This browser could not make a picture this large. Try a desktop browser.",
    e_runtime: "The model returned no picture. The usage limit of the Space's picture model may have been reached; try again later.",
    e_limit: "The model's usage limit may have been reached.",
    e_detect_failed: "The picture could not be checked. Brush over the watermark by hand. {detail}", e_failed: "It failed: {detail}",
  },
  zh: {
    language: "语言", theme_system: "主题：跟随系统", theme_light: "主题：浅色", theme_dark: "主题：深色", themeNext: "点击切换",
    choose: "选择图片", drop: "把图片拖到这里，也可以直接粘贴", limits: "支持 JPEG、PNG、WebP，最大 4000 万像素",
    privacy: "生成时，要处理的画面会发给你的 Space 的图像模型。原图和结果保存在你的 Space。",
    newPicture: "处理新图片", back: "换一张", history: "历史记录", empty: "处理过的图片会列在这里。",
    calls: "需要调用 {n} 次图像模型，每次通常 1–2 分钟，最多同时 2 次", uploading: "正在准备并上传…",
    working: "已完成 {done}/{total} 块。可以关闭页面，处理会继续。", composing: "正在合成图片…",
    stop: "停止", retry: "重试未完成的部分", remove: "删除", removeSure: "再点一次确认删除", download: "下载",
    before: "处理前", after: "处理后", slider: "对比处理前后", zoomIn: "放大查看", zoomOut: "缩小查看", zoomHint: "已放大：拖动画面可移动，拖动圆形手柄可对比。",
    drift: "模型对部分画面的改动比预期大，使用前请仔细对比。",
    failedTitle: "未完成", stopped: "已停止。完成的部分会保留，重试时只处理剩下的。", doneTitle: "处理完成", workingTitle: "处理中…",
    s_working: "处理中", s_done: "已完成", s_failed: "未完成", saveFailed: "结果已显示，但没能保存到你的 Space，下次打开会重新合成。",
    notConnected: "应用没有连接到 ai-space，无法生成图片。",
    e_image_type: "无法读取这个图片文件。", e_too_large: "图片太大，最多 4000 万像素。",
    e_ratio: "图片太狭长，长宽比最多 8:1。", e_too_many_parts: "需要处理的块数太多。", e_small: "图片太小，每边至少 64 像素。",
    e_interrupted: "这次调用时应用重启了。", e_not_square: "模型返回的图片形状不对，请重试。", e_bad_answer: "无法读取模型返回的图片，请重试。",
    e_running: "还有一次调用没结束，结束后才能删除。", e_encode: "当前浏览器生成不了这么大的图片，请换电脑浏览器试试。",
    e_runtime: "模型没有返回图片，可能是 Space 图像模型的用量已用完，请稍后再试。",
    e_limit: "模型用量可能已用完。",
    e_detect_failed: "自动查找失败，请手动涂抹水印。{detail}", e_failed: "处理失败：{detail}",
  },
};

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Omit<HTMLElementTagNameMap[K], "style">> & { style?: string } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { style, ...rest } = props;
  if (style) el.setAttribute("style", style);
  Object.assign(el, rest);
  el.append(...children.filter((c): c is Node | string => Boolean(c)));
  return el;
}

export class ApiError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`api/${path}`, init);
  const data = (await res.json().catch(() => null)) as (T & { code?: string; error?: string }) | null;
  if (!res.ok || !data) throw new ApiError(data?.code ?? "failed", data?.error ?? `HTTP ${res.status}`);
  return data;
}

export type Submission = { file: string; width: number; height: number; params: Record<string, unknown>; tiles: { x: number; y: number; size: number }[]; files: Record<string, Blob> };

export type AppSpec = {
  id: string;
  strings: Strings;
  /** Starts on a decoded picture; `panel` is drawn again on every change, `stage` is kept. */
  edit: (picture: HTMLCanvasElement, name: string) => { stage: HTMLElement; panel: () => Child[] };
  /** The finished picture, and whether the model strayed from the original. */
  compose: (job: Job) => Promise<{ blob: Blob; drift: boolean }>;
  /** Facts about a job for its result page. */
  facts: (job: Job) => string[];
};

const ICONS: Record<Theme, string> = {
  system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
};

const root = document.documentElement;
let lang: Lang = root.lang.startsWith("zh") ? "zh" : "en";
let theme: Theme = (root.dataset.theme as Theme | undefined) ?? "system";
let spec: AppSpec;

export const t = (key: string, vars: Record<string, string | number> = {}): string =>
  (spec.strings[lang][key] ?? COMMON[lang][key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => String(vars[k] ?? m));

/** An error as a sentence in the page's language. */
export function explain(code: string, detail = ""): string {
  // What a Codex call that ended early leaves in the Space's ledger instead of its reason.
  const ended = /Reading prompt from stdin|usage limit|no image produced|returned no picture/i;
  if (ended.test(code)) return t("e_runtime");
  if (ended.test(detail)) detail = t("e_limit");
  return COMMON[lang][`e_${code}`] ? t(`e_${code}`, { detail }) : t("e_failed", { detail: detail || code });
}
const explainError = (e: unknown) => (e instanceof ApiError ? explain(e.code, e.message) : explain((e as Error).message));

type View = { kind: "start" } | { kind: "edit"; stage: HTMLElement; panel: () => Child[] } | { kind: "job"; id: number };
let view: View = { kind: "start" };
let jobs: Job[] = [];
let isConnected = true;
let notice = "";
let uploading = false;
let sure = 0;
let opening = 0;
/** Results of the open job: the comparison stays the same element, so a redraw keeps its position. */
let shown: { id: number; url: string; compare: Compare; drift: boolean; unsaved: boolean } | null = null;
let composing = 0;
let composeFailed: { id: number; message: string } | null = null;

const labels = () => ({ before: t("before"), after: t("after"), slider: t("slider") });
const fileUrl = (id: number, name: string) => `api/jobs/${id}/files/${name}`;

function open(next: View) {
  opening++;
  if (shown) { if (shown.url.startsWith("blob:")) URL.revokeObjectURL(shown.url); shown = null; }
  view = next;
  notice = "";
  sure = 0;
  composeFailed = null;
  render();
}

export async function openFile(file: Blob & { name?: string }) {
  if (uploading) return;
  const mine = ++opening;
  try {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new ApiError("image_type", "");
    const picture = await decode(file).catch(() => { throw new ApiError("image_type", ""); });
    if (mine !== opening) return;
    const { width, height } = picture;
    if (width * height > 40_000_000) throw new ApiError("too_large", "");
    if (Math.min(width, height) < 64) throw new ApiError("small", "");
    if (Math.max(width, height) / Math.min(width, height) > MAX_RATIO) throw new ApiError("ratio", "");
    open({ kind: "edit", ...spec.edit(picture, file.name ?? "picture.png") });
  } catch (e) {
    if (mine !== opening) return;
    notice = explainError(e);
    render();
  }
}

/** Sends a new job and opens it. `build` does the cutting, after the page has shown that it started. */
export async function submit(build: () => Promise<Submission>) {
  if (uploading) return;
  uploading = true;
  notice = "";
  render();
  await new Promise((ok) => setTimeout(ok, 30));
  try {
    const { file, files, ...meta } = await build();
    const form = new FormData();
    form.set("meta", JSON.stringify({ name: file, ...meta }));
    for (const [name, blob] of Object.entries(files)) form.set(name, blob, name);
    const { job } = await api<{ job: Job }>("jobs", { method: "POST", body: form });
    jobs = [job, ...jobs];
    uploading = false;
    open({ kind: "job", id: job.id });
  } catch (e) {
    uploading = false;
    notice = explainError(e);
    render();
  }
}

export const busy = () => uploading || !isConnected;
export const button = (text: string, onclick: () => void, kind = "", disabled = false) => h("button", { type: "button", className: `btn ${kind}`, textContent: text, onclick, disabled });
export function say(message: string) { notice = message; render(); }

function picker(className: string, ...children: Child[]) {
  const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", className: "file" });
  input.onchange = () => { const f = input.files?.[0]; input.value = ""; if (f) void openFile(f); };
  return h("label", { className }, input, ...children);
}

async function act(job: Job, method: string, action = "") {
  try {
    const answer = await api<{ job?: Job }>(`jobs/${job.id}${action}`, { method });
    notice = "";
    jobs = answer.job ? jobs.map((j) => (j.id === job.id ? answer.job! : j)) : jobs.filter((j) => j.id !== job.id);
    if (!answer.job && view.kind === "job" && view.id === job.id) return open({ kind: "start" });
  } catch (e) {
    notice = explainError(e);
  }
  render();
}

async function show(job: Job) {
  if (shown?.id === job.id || composing || composeFailed?.id === job.id) return;
  const current = () => view.kind === "job" && view.id === job.id;
  const put = (url: string, drift: boolean, unsaved: boolean) => {
    if (!current()) { if (url.startsWith("blob:")) URL.revokeObjectURL(url); return; }
    shown = { id: job.id, url, drift, unsaved, compare: new Compare(fileUrl(job.id, "original"), url, job.width, job.height, labels()) };
  };
  if (job.hasResult) return put(fileUrl(job.id, "result"), job.drift, false);
  composing = job.id;
  try {
    const { blob, drift } = await spec.compose(job);
    let unsaved = false;
    try {
      const saved = await api<{ job: Job }>(`jobs/${job.id}/result?drift=${drift ? 1 : 0}`, { method: "PUT", body: blob });
      jobs = jobs.map((j) => (j.id === job.id ? saved.job : j));
    } catch { unsaved = true; }
    put(URL.createObjectURL(blob), drift, unsaved);
  } catch (e) {
    composeFailed = { id: job.id, message: explainError(e) };
  }
  composing = 0;
  render();
}

function jobPanel(job: Job): Child[] {
  const done = job.parts.filter((p) => p.status === "done").length;
  const out: Child[] = [];
  const ready = job.status === "done" && shown?.id === job.id;
  out.push(h("h2", { textContent: t(job.status === "working" || (job.status === "done" && !ready && !composeFailed) ? "workingTitle" : job.status === "failed" || composeFailed ? "failedTitle" : "doneTitle") }));
  out.push(h("p", { className: "name", textContent: job.name }));
  for (const f of spec.facts(job)) out.push(h("p", { className: "muted", textContent: f }));
  if (job.status === "working") {
    out.push(h("p", { textContent: t("working", { done, total: job.parts.length }) }), h("progress", { max: job.parts.length, value: done }));
  } else if (job.status === "failed") {
    out.push(h("p", { className: "warn", textContent: job.error ? explain(job.error) : t("stopped") }));
  } else if (composeFailed) {
    out.push(h("p", { className: "warn", textContent: composeFailed.message }));
  } else if (!ready) out.push(h("p", { textContent: t("composing") }));
  if (ready && shown!.drift) out.push(h("p", { className: "warn", textContent: t("drift") }));
  if (ready && shown!.unsaved) out.push(h("p", { className: "warn", textContent: t("saveFailed") }));

  const row = h("div", { className: "actions" });
  if (ready) {
    const { url, compare } = shown!;
    const ext = async () => {
      // The saved result's type is known only from its bytes.
      const blob = await (await fetch(url)).blob();
      const href = URL.createObjectURL(blob);
      h("a", { href, download: `${job.name.replace(/\.[^.]+$/, "")}-${spec.id}.${blob.type === "image/jpeg" ? "jpg" : "png"}` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    };
    row.append(button(t("download"), () => void ext().catch((e) => say(explainError(e))), "primary"));
    const zoom = (k: number) => { compare.setZoom(compare.zoomed * k); render(); };
    const out2 = button("−", () => zoom(0.5), "icon", compare.zoomed <= 1), in2 = button("+", () => zoom(2), "icon", compare.zoomed >= 8);
    out2.title = t("zoomOut"); out2.setAttribute("aria-label", t("zoomOut"));
    in2.title = t("zoomIn"); in2.setAttribute("aria-label", t("zoomIn"));
    row.append(h("span", { className: "zoom" }, out2, h("span", { textContent: `${compare.zoomed}×` }), in2));
  }
  if (job.status === "failed") row.append(button(t("retry"), () => void act(job, "POST", "/retry"), "primary", !isConnected));
  if (job.parts.some((p) => p.status === "queued")) row.append(button(t("stop"), () => void act(job, "POST", "/stop")));
  row.append(button(t("newPicture"), () => open({ kind: "start" })));
  if (job.status !== "working" && composing !== job.id) row.append(button(t(sure === job.id ? "removeSure" : "remove"), () => {
    if (sure === job.id) return void act(job, "DELETE");
    sure = job.id;
    render();
  }, "quiet"));
  out.push(row);
  if (ready && shown!.compare.zoomed > 1) out.push(h("p", { className: "muted", textContent: t("zoomHint") }));
  return out;
}

const panel = document.querySelector<HTMLElement>("#panel")!;
const stage = document.querySelector<HTMLElement>("#stage")!;
const historyBox = document.querySelector<HTMLElement>("#history")!;
let stageKey = "";

/** Puts a stage in only when it changes: a canvas or a comparison in use is never taken out. */
function setStage(key: string, make: () => HTMLElement) {
  if (key === stageKey) return;
  stageKey = key;
  stage.replaceChildren(make());
}

export function render() {
  root.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = t("title");
  document.querySelector("#title")!.textContent = t("title");
  const langs = document.querySelector<HTMLElement>("#langs")!;
  langs.setAttribute("aria-label", t("language"));
  for (const b of langs.querySelectorAll<HTMLElement>("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  const themes = document.querySelector<HTMLButtonElement>("#theme")!;
  themes.title = `${t(`theme_${theme}`)} (${t("themeNext")})`;
  themes.setAttribute("aria-label", themes.title);
  themes.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[theme]}</svg>`;

  const alerts: Child[] = [
    !isConnected && h("p", { className: "warn", textContent: t("notConnected") }),
    notice && h("p", { className: "warn", role: "alert", textContent: notice }),
    uploading && h("p", { role: "status", textContent: t("uploading") }),
  ];
  const v = view;
  const job = v.kind === "job" ? jobs.find((j) => j.id === v.id) : undefined;
  if (v.kind === "edit") {
    setStage(`edit-${opening}`, () => v.stage);
    panel.replaceChildren(...[...v.panel(), h("p", { className: "muted", textContent: t("privacy") }), ...alerts, !uploading && button(t("back"), () => open({ kind: "start" }), "quiet")].filter((c): c is Node | string => Boolean(c)));
  } else if (job) {
    if (job.status === "done") void show(job).then(() => { if (shown?.id === job.id && stageKey !== `result-${job.id}`) render(); });
    if (shown?.id === job.id) {
      shown.compare.label(labels());
      setStage(`result-${job.id}`, () => shown!.compare.el);
    } else {
      setStage(`wait-${job.id}`, () => h("img", { className: "preview", src: fileUrl(job.id, "original"), alt: "" }));
      stage.querySelector("img")?.classList.toggle("pulse", job.status === "working" || composing === job.id);
    }
    panel.replaceChildren(...[...jobPanel(job), ...alerts].filter((c): c is Node | string => Boolean(c)));
  } else {
    panel.replaceChildren(...[h("h2", { textContent: t("heading") }), h("p", { textContent: t("intro") }), h("p", { className: "muted", textContent: t("tip") }), h("p", { className: "muted", textContent: t("privacy") }), ...alerts].filter((c): c is Node | string => Boolean(c)));
    setStage(`start-${lang}`, () => picker("drop", h("span", { className: "btn primary", textContent: t("choose") }), h("span", { textContent: t("drop") }), h("span", { className: "muted", textContent: t("limits") })));
  }

  historyBox.replaceChildren(h("h2", { textContent: t("history") }), jobs.length ? h("div", { className: "cards" }, ...jobs.map((j) => {
    const card = h("button", { type: "button", className: "card", disabled: uploading, onclick: () => { open({ kind: "job", id: j.id }); window.scrollTo({ top: 0 }); } },
      h("img", { src: fileUrl(j.id, "thumb"), alt: "", loading: "lazy" }), h("span", { className: "name", textContent: j.name }), h("span", { className: "muted", textContent: t(`s_${j.status}`) }));
    card.setAttribute("aria-current", String(job?.id === j.id));
    return card;
  })) : h("p", { className: "muted", textContent: t("empty") }));
}

async function poll() {
  if (!jobs.some((j) => j.status === "working")) return;
  try {
    const next = (await api<{ jobs: Job[] }>("jobs")).jobs;
    if (JSON.stringify(next) !== JSON.stringify(jobs)) { jobs = next; render(); }
  } catch { /* the next poll tries again */ }
}

export function start(app: AppSpec) {
  spec = app;
  const save = (key: string, value: string) => { try { localStorage.setItem(`${app.id}.${key}`, value); } catch { /* the choice lasts this visit */ } };
  if (new URLSearchParams(location.search).get("lang")) save("lang", lang);
  // In the system bar the panel's language and theme hold, and change while the page is open.
  addEventListener("space-bar", (e) => {
    const panel = (e as CustomEvent<{ lang: Lang; theme: Theme }>).detail;
    lang = panel.lang;
    theme = panel.theme;
    render();
  });
  document.querySelector("#langs")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
    if (!b) return;
    lang = b.dataset.lang as Lang;
    save("lang", lang);
    render();
  });
  document.querySelector("#theme")!.addEventListener("click", () => {
    theme = ({ system: "light", light: "dark", dark: "system" } as const)[theme];
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    save("theme", theme);
    render();
  });
  // Dropping or pasting works on the start page only, so it never throws away a drawn mask.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files[0];
    if (f && view.kind === "start") void openFile(f);
  });
  window.addEventListener("paste", (e) => {
    const f = e.clipboardData?.files[0];
    if (f && view.kind === "start") void openFile(f);
  });
  render();
  void Promise.all([api<{ connected: boolean }>("state"), api<{ jobs: Job[] }>("jobs")])
    .then(([state, list]) => { isConnected = state.connected; jobs = list.jobs; }, (e) => { notice = explainError(e); })
    .then(render);
  setInterval(() => void poll(), 3000);
}
