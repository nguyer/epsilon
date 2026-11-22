/** Rotation can deliver its breakpoint and orientation events in either order. */
export class SidebarResizePolicy {
  private rotationUntil = 0;
  constructor(private angle: number | undefined) {}
  rotated(angle: number | undefined, now: number) {
    this.angle = angle;
    this.rotationUntil = now + 1000;
  }
  resized(
    small: boolean,
    angle: number | undefined,
    now: number,
  ): boolean | null {
    if (angle !== this.angle) this.rotated(angle, now);
    return now < this.rotationUntil ? null : !small;
  }
}
