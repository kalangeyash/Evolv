/** Playback position. Separate from drawing so it can be tested and shared by both figures. */
export class Clock {
  frame = 0;
  frames = 0;
  fps = 30;
  speed = 1;
  loop = true;
  running = true;

  /** Moves on by `dt` seconds. Returns true when a movement without loop has just finished. */
  advance(dt: number, rush = 0): boolean {
    if (!this.running || !this.frames) return false;
    const next = this.frame + dt * this.fps * this.speed * (1 + rush);
    if (next < this.frames) {
      this.frame = next;
      return false;
    }
    if (this.loop) {
      this.frame = next % this.frames;
      return false;
    }
    this.frame = this.frames - 1;
    this.running = false;
    return true;
  }

  seek(frame: number) {
    if (this.frames) this.frame = ((frame % this.frames) + this.frames) % this.frames;
  }

  /** Playing again after the end starts from the beginning. */
  play() {
    if (!this.loop && this.frame >= this.frames - 1) this.frame = 0;
    this.running = true;
  }
}
