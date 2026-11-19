/** Keep the old page visible until the next chart/PDF has actually rendered. */
export class PageTransition {
  private host: HTMLDivElement | null = null;
  private outgoing: HTMLElement | null = null;
  private animations: Animation[] = [];
  private preview: HTMLElement | null = null;
  private dragging = false;
  private dragOffset = 0;
  private generation = 0;
  private direction = 1;
  private busy = false;
  get running() {
    return this.busy;
  }
  attach = (node: HTMLDivElement | null) => {
    if (this.host !== node) this.cancel();
    this.host = node;
  };
  begin(paper: HTMLElement | null, direction: number) {
    if (this.busy) return false;
    if (
      !this.host ||
      !paper ||
      typeof paper.animate !== "function" ||
      (typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches)
    )
      return true;
    this.cancel();
    const bounds = paper.getBoundingClientRect(),
      frame = this.host.getBoundingClientRect();
    const copy = paper.cloneNode(true) as HTMLElement;
    try {
      const original = paper.querySelectorAll("canvas"),
        clones = copy.querySelectorAll("canvas");
      original.forEach((canvas, index) => {
        clones[index].width = canvas.width;
        clones[index].height = canvas.height;
        clones[index].getContext("2d")!.drawImage(canvas, 0, 0);
      });
      Object.assign(copy.style, {
        position: "absolute",
        left: `${bounds.left - frame.left}px`,
        top: `${bounds.top - frame.top}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        margin: "0",
        transform: "none",
      });
      this.host.replaceChildren(copy);
      this.host.classList.add("active");
      this.outgoing = copy;
      this.direction = direction < 0 ? -1 : 1;
      this.busy = true;
    } catch {
      this.cancel();
    }
    return true;
  }
  startDrag(paper: HTMLElement | null, direction: number) {
    if (!this.begin(paper, direction)) return false;
    this.dragging = this.busy;
    return this.dragging;
  }
  dragTo(offset: number, direction: number, canTurn: boolean) {
    if (!this.dragging || !this.host || !this.outgoing) return;
    const nextDirection = direction < 0 ? -1 : 1;
    if (this.direction !== nextDirection) {
      this.preview = null;
      this.host.replaceChildren(this.outgoing);
    }
    this.direction = nextDirection;
    const width = Math.max(1, this.host.getBoundingClientRect().width);
    this.dragOffset = canTurn
      ? Math.max(-width * 0.95, Math.min(width * 0.95, offset))
      : offset * 0.2;
    this.outgoing.style.transform = `translateX(${this.dragOffset}px)`;
    if (this.preview)
      this.preview.style.transform = `translateX(${this.direction * width + this.dragOffset}px)`;
  }
  showPreview(paper: HTMLElement | null) {
    if (!this.dragging || !this.host || !this.outgoing || !paper) return;
    const bounds = paper.getBoundingClientRect(),
      frame = this.host.getBoundingClientRect(),
      copy = paper.cloneNode(true) as HTMLElement;
    try {
      const original = paper.querySelectorAll("canvas"),
        clones = copy.querySelectorAll("canvas");
      original.forEach((canvas, index) => {
        clones[index].width = canvas.width;
        clones[index].height = canvas.height;
        clones[index].getContext("2d")!.drawImage(canvas, 0, 0);
      });
      Object.assign(copy.style, {
        position: "absolute",
        left: `${bounds.left - frame.left}px`,
        top: `${bounds.top - frame.top}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        visibility: "visible",
        margin: "0",
        transform: `translateX(${this.direction * Math.max(1, frame.width) + this.dragOffset}px)`,
      });
      this.preview = copy;
      this.host.replaceChildren(copy, this.outgoing);
    } catch {
      /* A missing preview must not interrupt the current page drag. */
    }
  }
  finishDrag() {
    this.dragging = false;
  }
  async snapBack() {
    if (!this.busy || !this.outgoing) return;
    this.dragging = false;
    const token = this.generation,
      width = Math.max(1, this.host?.getBoundingClientRect().width ?? 1);
    const options: KeyframeAnimationOptions = {
      duration: 180,
      easing: "cubic-bezier(.22,.61,.36,1)",
      fill: "both",
    };
    try {
      this.animations = [
        this.outgoing.animate(
          [
            { transform: `translateX(${this.dragOffset}px)` },
            { transform: "translateX(0)" },
          ],
          options,
        ),
      ];
      if (this.preview)
        this.animations.push(
          this.preview.animate(
            [
              {
                transform: `translateX(${this.direction * width + this.dragOffset}px)`,
              },
              { transform: `translateX(${this.direction * width}px)` },
            ],
            options,
          ),
        );
      await Promise.allSettled(
        this.animations.map((animation) => animation.finished),
      );
    } catch {
    } finally {
      if (token === this.generation) this.cancel();
    }
  }
  async commit(paper: HTMLElement | null) {
    if (
      !this.busy ||
      this.dragging ||
      !this.host ||
      !this.outgoing ||
      !paper ||
      this.animations.length
    )
      return;
    const token = this.generation;
    const distance =
      Math.max(1, this.host.getBoundingClientRect().width) * this.direction;
    const options: KeyframeAnimationOptions = {
      duration: Math.max(
        120,
        280 * (1 - Math.min(0.9, Math.abs(this.dragOffset / distance))),
      ),
      easing: "cubic-bezier(.22,.61,.36,1)",
      fill: "both",
    };
    try {
      this.host.replaceChildren(this.outgoing);
      this.preview = null;
      this.animations = [
        this.outgoing.animate(
          [
            {
              transform: this.dragOffset
                ? `translateX(${this.dragOffset}px)`
                : "translateX(0)",
            },
            { transform: `translateX(${-distance}px)` },
          ],
          options,
        ),
        paper.animate(
          [
            { transform: `translateX(${distance + this.dragOffset}px)` },
            { transform: "translateX(0)" },
          ],
          options,
        ),
      ];
      // Cover loading content only while waiting; the incoming page sits below
      // this overlay and must be visible as the outgoing snapshot slides away.
      this.host.classList.remove("active");
      await Promise.allSettled(
        this.animations.map((animation) => animation.finished),
      );
    } catch {
      // A browser that cannot animate can still turn pages normally.
    } finally {
      if (token === this.generation) this.cancel();
    }
  }
  cancel = () => {
    ++this.generation;
    for (const animation of this.animations) animation.cancel();
    this.animations = [];
    this.host?.replaceChildren();
    this.host?.classList.remove("active");
    this.outgoing = null;
    this.preview = null;
    this.dragging = false;
    this.dragOffset = 0;
    this.busy = false;
  };
}
