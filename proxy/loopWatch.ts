const TICK_MS = 20;
const TICKS_PER_SECOND = 1000 / TICK_MS;

/** How long this process kept things waiting. Runs only while somebody asks. */
export class LoopWatch {
  private timer: NodeJS.Timeout | undefined;
  private users = 0;
  private ticks = 0;
  private last = 0;
  private current = 0;
  private previous = 0;

  start(): void {
    if (this.users++) return;
    this.ticks = this.current = this.previous = 0;
    this.last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      this.current = Math.max(this.current, now - this.last - TICK_MS);
      this.last = now;
      if (++this.ticks % TICKS_PER_SECOND) return;
      this.previous = this.current;
      this.current = 0;
    }, TICK_MS).unref();
  }

  stop(): void {
    if (!--this.users) clearInterval(this.timer);
  }

  /** The longest wait of the last one to two seconds, in ms. */
  get worst(): number {
    return Math.max(this.current, this.previous);
  }
}
