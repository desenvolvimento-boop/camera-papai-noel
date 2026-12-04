function affine(s0, s1, s2, d0, d1, d2) {
  const denom = s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y);
  if (Math.abs(denom) < 1e-4) return null;
  const a = (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / denom;
  const c = (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / denom;
  const e =
    (d0.x * (s1.x * s2.y - s2.x * s1.y) +
      d1.x * (s2.x * s0.y - s0.x * s2.y) +
      d2.x * (s0.x * s1.y - s1.x * s0.y)) /
    denom;
  const b = (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / denom;
  const d = (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / denom;
  const f =
    (d0.y * (s1.x * s2.y - s2.x * s1.y) +
      d1.y * (s2.x * s0.y - s0.x * s2.y) +
      d2.y * (s0.x * s1.y - s1.x * s0.y)) /
    denom;
  return { a, b, c, d, e, f };
}

function grow(a, b, c) {
  const cx = (a.x + b.x + c.x) / 3;
  const cy = (a.y + b.y + c.y) / 3;
  const k = 1.035;
  const puff = (p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k });
  return [puff(a), puff(b), puff(c)];
}

export function meshTriangles(cols, rows) {
  const tris = [];
  const index = (x, y) => y * cols + x;
  for (let y = 0; y < rows - 1; y += 1) {
    for (let x = 0; x < cols - 1; x += 1) {
      tris.push([index(x, y), index(x + 1, y), index(x + 1, y + 1)]);
      tris.push([index(x, y), index(x + 1, y + 1), index(x, y + 1)]);
    }
  }
  return tris;
}

export function drawMesh(ctx, image, src, dst, tris) {
  for (let i = 0; i < tris.length; i += 1) {
    const [ia, ib, ic] = tris[i];
    const [d0, d1, d2] = grow(dst[ia], dst[ib], dst[ic]);
    const m = affine(src[ia], src[ib], src[ic], d0, d1, d2);
    if (!m) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y);
    ctx.lineTo(d1.x, d1.y);
    ctx.lineTo(d2.x, d2.y);
    ctx.closePath();
    ctx.clip();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  }
}
