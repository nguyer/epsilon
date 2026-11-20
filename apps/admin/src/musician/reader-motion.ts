/** Audio waits for the native page strip to settle; it never drives scrolling. */
export class ReaderMotion {
  private moving = false;
  private waiters = new Set<() => void>();
  get running() {
    return this.moving;
  }
  setMoving(moving: boolean) {
    this.moving = moving;
    if (!moving) for (const done of [...this.waiters]) done();
  }
  whenIdle = (signal: AbortSignal): Promise<void> => {
    signal.throwIfAborted();
    if (!this.moving) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        signal.removeEventListener("abort", abort);
        this.waiters.delete(done);
        resolve();
      };
      const abort = () => {
        this.waiters.delete(done);
        reject(signal.reason);
      };
      this.waiters.add(done);
      signal.addEventListener("abort", abort, { once: true });
    });
  };
  cancel = () => this.setMoving(false);
}
