import type { RecordState } from "@church/slides-model";
export type SaveStatus = {
  state: "saved" | "pending" | "saving" | "error" | "conflict";
  message?: string;
};
/** One revision-aware writer per editor. New edits replace only the queued
 * snapshot, never an in-flight request. A rejected revision stops the queue. */
export class AutoSave<T> {
  private desired: T;
  private saved: T;
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private blocked = false;
  constructor(
    public revision: number,
    initial: T,
    private save: (
      data: T,
      revision: number,
    ) => Promise<Pick<RecordState, "revision">>,
    private status: (status: SaveStatus) => void,
    private clock: {
      schedule: (fn: () => void) => ReturnType<typeof setTimeout>;
      cancel: (timer: ReturnType<typeof setTimeout>) => void;
    } = {
      schedule: (fn: () => void) => setTimeout(fn, 350),
      cancel: (timer) => clearTimeout(timer),
    },
  ) {
    this.desired = structuredClone(initial);
    this.saved = structuredClone(initial);
  }
  get pending() {
    return JSON.stringify(this.desired) !== JSON.stringify(this.saved);
  }
  get writing() {
    return this.running !== null;
  }
  change(data: T) {
    this.desired = structuredClone(data);
    if (this.timer !== undefined) this.clock.cancel(this.timer);
    if (this.stopped || this.blocked) return;
    this.status({
      state: this.writing ? "saving" : this.pending ? "pending" : "saved",
    });
    if (this.pending)
      this.timer = this.clock.schedule(() => {
        this.timer = undefined;
        void this.flush();
      });
  }
  flush(): Promise<boolean> {
    if (this.timer !== undefined) {
      this.clock.cancel(this.timer);
      this.timer = undefined;
    }
    if (this.stopped) return Promise.resolve(false);
    if (this.blocked) return Promise.resolve(!this.pending);
    if (this.running) return this.running;
    this.running = this.drain().finally(() => {
      this.running = null;
    });
    return this.running;
  }
  private async drain() {
    while (this.pending && !this.stopped && !this.blocked) {
      const sent = structuredClone(this.desired);
      this.status({ state: "saving" });
      try {
        const result = await this.save(sent, this.revision);
        this.revision = result.revision;
        this.saved = sent;
      } catch (e) {
        this.blocked = true;
        const error = e as Error & { status?: number };
        this.status({
          state: error.status === 409 ? "conflict" : "error",
          message: error.message,
        });
        return false;
      }
    }
    if (!this.stopped && !this.blocked) this.status({ state: "saved" });
    return !this.stopped && !this.blocked;
  }
  block(message: string) {
    this.blocked = true;
    if (this.timer !== undefined) {
      this.clock.cancel(this.timer);
      this.timer = undefined;
    }
    if (!this.stopped) this.status({ state: "conflict", message });
  }
  retry() {
    this.blocked = false;
    return this.flush();
  }
  activate() {
    this.stopped = false;
  }
  dispose() {
    this.stopped = true;
    if (this.timer !== undefined) this.clock.cancel(this.timer);
  }
}
