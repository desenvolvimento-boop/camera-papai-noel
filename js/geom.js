export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function mul(a, s) {
  return { x: a.x * s, y: a.y * s };
}

export function unit(a) {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
}

export function lerp(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function mid(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
