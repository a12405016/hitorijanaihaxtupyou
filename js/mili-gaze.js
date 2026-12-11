// Adapted from F:/AI/TSUMU/viewer/mili_live2d.js, Natural Movement & Eye Tracking.
// Preserve MILI's 60 Hz state transitions, dwell ranges, micro-saccades and Y sign.
// Webcam, speech and sleep ownership belong to MILI and are not imported here.
export class MiliGaze {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 0; this.timer = 0;
    this.dwell = 1200 + Math.floor(random() * 1200);
    this.targetX = this.targetY = this.x = this.y = this.microX = this.microY = 0;
    this.accumulator = 0;
  }
  step(front = false, fixed = null) {
    const random = this.random;
    if (front || fixed) {
      this.targetX = front ? 0 : fixed.x;
      this.targetY = front ? 0 : -fixed.y;
      this.state = 0; this.timer = 0;
      this.dwell = 1200 + Math.floor(random() * 1200);
      this.microX = this.microY = 0;
    } else {
      this.timer++;
      if (this.timer >= this.dwell) {
        if (this.state === 0) {
          if (random() < .5) {
            this.state = 1;
            this.dwell = 24 + Math.floor(random() * 24);
            if (random() < .25) { this.targetX = .25; this.targetY = -.15; }
            else {
              const a = random() * Math.PI * 2;
              const r = .15 + random() * .20;
              this.targetX = Math.cos(a) * r;
              this.targetY = Math.sin(a) * r;
            }
          } else {
            this.state = 2;
            this.dwell = 24 + Math.floor(random() * 24);
            this.targetX = (random() < .5 ? -1 : 1) * (.15 + random() * .20);
            this.targetY = -.10 - random() * .15;
          }
        } else {
          this.state = 0;
          this.dwell = 1200 + Math.floor(random() * 1200);
          this.targetX = this.targetY = 0;
        }
        this.timer = 0;
      }
      this.microX = this.microY = 0;
    }
    this.x += (this.targetX - this.x) * .2;
    this.y += (this.targetY - this.y) * .2;
  }
  update(dt, front = false, fixed = null) {
    this.accumulator += Math.max(0, Math.min(dt, .1));
    while (this.accumulator + 1e-9 >= 1 / 60) {
      this.step(front, fixed);
      this.accumulator -= 1 / 60;
    }
    return { x: this.x + this.microX, y: -(this.y + this.microY) };
  }
}
