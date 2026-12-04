export class Snow {
  constructor(calm = false) {
    this.calm = calm;
    this.flakes = [];
    this.w = 1;
    this.h = 1;
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    const area = w * h;
    const target = this.calm
      ? Math.round(Math.min(28, Math.max(12, area / 48000)))
      : Math.round(Math.min(90, Math.max(36, area / 18000)));
    while (this.flakes.length < target) this.flakes.push(this.spawn(true));
    this.flakes.length = target;
  }

  spawn(anywhere) {
    const r = this.calm ? 1.4 + Math.random() * 1.8 : 1.1 + Math.random() * 3.1;
    return {
      x: Math.random() * this.w,
      y: anywhere ? Math.random() * this.h : -r - Math.random() * 20,
      r,
      speed: (this.calm ? 22 : 36) + Math.random() * (this.calm ? 20 : 70),
      drift: this.calm ? 0 : 10 + Math.random() * 22,
      phase: Math.random() * Math.PI * 2,
    };
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    for (const flake of this.flakes) {
      flake.y += flake.speed * step;
      flake.x += Math.sin(flake.phase + flake.y * 0.012) * flake.drift * step;
      if (flake.y - flake.r > this.h) {
        flake.y = -flake.r;
        flake.x = Math.random() * this.w;
      }
      if (flake.x < -10) flake.x = this.w + 5;
      if (flake.x > this.w + 10) flake.x = -5;
    }
  }

  draw(ctx) {
    ctx.save();
    for (const flake of this.flakes) {
      ctx.globalAlpha = 0.35 + Math.min(0.55, flake.r / 6);
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
