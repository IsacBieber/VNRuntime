import { sampleFrame } from '../lib/animation.mjs';

// One clock per player. All animation draws are projections of a committed
// engine frame. Neither the display refresh rate nor a suspended interval
// changes the number of events sent to the backend.
export class Timeline {
  constructor(host = globalThis) {
    this.clock = host;
    this.frame = null;
    this.elapsed = 0;
    this.start = null;
    this.timer = 0;
    this.raf = 0;
    this.epoch = 0;
  }
  stop() {
    const c = this.clock;
    if (this.start !== null) {
      this.elapsed += Math.max(0, c.performance.now() - this.start);
      this.start = null;
    }
    this.epoch++;
    c.cancelAnimationFrame(this.raf);
    c.clearTimeout(this.timer);
    this.timer = this.raf = 0;
  }
  clear() {
    this.stop();
    this.frame = null;
    this.elapsed = 0;
  }
  schedule(frame, fast, draw, finish) {
    this.stop();
    if (this.frame !== frame) {
      this.frame = frame;
      this.elapsed = 0;
    }
    const c = this.clock,
      epoch = this.epoch;
    this.start = c.performance.now();
    const done = () => {
      if (epoch !== this.epoch) return;
      this.clear();
      finish(fast ? 'skip' : 'tick', fast ? 0 : frame.remain);
    };
    if (fast || frame.fx === 'NONE') {
      this.timer = c.setTimeout(done, fast ? 40 : Math.max(0, Math.ceil(frame.remain - this.elapsed)));
      return;
    }
    const paint = () => {
      if (epoch !== this.epoch) return;
      const delta = this.elapsed + Math.max(0, c.performance.now() - this.start);
      if (delta >= frame.remain) {
        done();
        return;
      }
      draw(sampleFrame(frame, delta));
      if (epoch === this.epoch) this.raf = c.requestAnimationFrame(paint);
    };
    this.raf = c.requestAnimationFrame(paint);
  }
}
