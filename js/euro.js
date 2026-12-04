function alpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/** One Euro filter. Timestamps are in seconds. */
export class OneEuroFilter {
  constructor({ minCutoff = 1.15, beta = 8, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  filter(x, t) {
    if (this.tPrev == null || t < this.tPrev) {
      this.tPrev = t;
      this.xPrev = x;
      this.dxPrev = 0;
      return x;
    }
    const dt = Math.max(1e-3, t - this.tPrev);
    const dx = (x - this.xPrev) / dt;
    const dxHat = alpha(this.dCutoff, dt) * dx + (1 - alpha(this.dCutoff, dt)) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const xHat = alpha(cutoff, dt) * x + (1 - alpha(cutoff, dt)) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = t;
    return xHat;
  }
}

export class PointSmoother {
  constructor(indices) {
    this.indices = indices;
    this.x = new Map();
    this.y = new Map();
    for (const id of indices) {
      this.x.set(id, new OneEuroFilter());
      this.y.set(id, new OneEuroFilter());
    }
  }

  smooth(landmarks, t) {
    const out = {};
    for (const id of this.indices) {
      const p = landmarks?.[id];
      if (!p) continue;
      out[id] = {
        x: this.x.get(id).filter(p.x, t),
        y: this.y.get(id).filter(p.y, t),
        z: p.z,
        visibility: p.visibility ?? 1,
        presence: p.presence ?? 1,
      };
    }
    return out;
  }
}
