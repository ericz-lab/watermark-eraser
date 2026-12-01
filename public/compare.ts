// Before and after in one rounded picture: a white line with a round handle to drag, and a label
// in each bottom corner. Shared by watermark-eraser and ai-upscale; keep the copies the same.

export type CompareLabels = { before: string; after: string; slider: string };

const MAX_ZOOM = 8;

export class Compare {
  readonly el = document.createElement("div");
  private readonly handle = document.createElement("div");
  private readonly images: HTMLImageElement[] = [];
  private readonly tags: HTMLElement[] = [];
  private at = 50;
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private drag: { slide: boolean; x: number; y: number } | null = null;

  constructor(before: string, after: string, width: number, height: number, labels: CompareLabels) {
    this.el.className = "compare";
    this.el.style.setProperty("--ratio", String(width / height));
    for (const [name, url] of [["after", after], ["before", before]] as const) {
      const layer = document.createElement("div");
      layer.className = `layer ${name}`;
      const img = document.createElement("img");
      img.src = url;
      img.draggable = false;
      layer.append(img);
      this.images.push(img);
      this.el.append(layer);
    }
    const line = document.createElement("div");
    line.className = "line";
    this.handle.className = "handle";
    this.handle.tabIndex = 0;
    this.handle.setAttribute("role", "slider");
    this.handle.setAttribute("aria-valuemin", "0");
    this.handle.setAttribute("aria-valuemax", "100");
    this.handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 7-5 5 5 5M15 7l5 5-5 5"/></svg>';
    for (const name of ["before", "after"]) {
      const tag = document.createElement("span");
      tag.className = `tag ${name}`;
      this.tags.push(tag);
    }
    this.el.append(line, this.handle, ...this.tags);
    this.label(labels);

    this.el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.el.setPointerCapture(e.pointerId);
      const slide = this.zoom === 1 || this.handle.contains(e.target as Node);
      this.drag = { slide, x: e.clientX, y: e.clientY };
      if (slide) { this.handle.focus({ preventScroll: true }); this.slideTo(e.clientX); }
    });
    this.el.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      if (this.drag.slide) return this.slideTo(e.clientX);
      this.panX += e.clientX - this.drag.x;
      this.panY += e.clientY - this.drag.y;
      this.drag = { slide: false, x: e.clientX, y: e.clientY };
      this.draw();
    });
    for (const end of ["pointerup", "pointercancel"]) this.el.addEventListener(end, () => { this.drag = null; });
    this.handle.addEventListener("keydown", (e) => {
      const to = { ArrowLeft: this.at - 2, ArrowRight: this.at + 2, Home: 0, End: 100 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      this.set(to);
    });
    this.draw();
  }

  label(l: CompareLabels) {
    this.images[0]!.alt = this.tags[1]!.textContent = l.after;
    this.images[1]!.alt = this.tags[0]!.textContent = l.before;
    this.handle.setAttribute("aria-label", l.slider);
  }

  get zoomed() { return this.zoom; }

  setZoom(zoom: number) {
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
    this.panX *= next / this.zoom;
    this.panY *= next / this.zoom;
    this.zoom = next;
    this.draw();
  }

  private slideTo(clientX: number) {
    const r = this.el.getBoundingClientRect();
    this.set(((clientX - r.left) / r.width) * 100);
  }

  private set(at: number) {
    this.at = Math.min(100, Math.max(0, at));
    this.draw();
  }

  private draw() {
    const limit = (length: number) => (length * (this.zoom - 1)) / 2;
    const w = limit(this.el.clientWidth), h = limit(this.el.clientHeight);
    this.panX = Math.min(w, Math.max(-w, this.panX));
    this.panY = Math.min(h, Math.max(-h, this.panY));
    for (const img of this.images) img.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.el.style.setProperty("--at", `${this.at}%`);
    this.el.classList.toggle("zoomed", this.zoom > 1);
    // A label goes away when the line reaches it, so it never names the wrong side.
    this.tags[0]!.hidden = this.at < 22;
    this.tags[1]!.hidden = this.at > 78;
    this.handle.setAttribute("aria-valuenow", String(Math.round(this.at)));
  }
}
