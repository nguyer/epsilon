/** Defer chart repagination while a native page turn is in progress. */
export class ReaderMotion {
  private moving = false;
  get running() {
    return this.moving;
  }
  setMoving(moving: boolean) {
    this.moving = moving;
  }
  cancel() {
    this.moving = false;
  }
}
