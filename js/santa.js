import { add, clamp, dist, dot, lerp, mid, mul, sub, unit } from "./geom.js";
import { drawMesh, meshTriangles } from "./warp.js";

export const FACE_IDS = [
  0, 1, 2, 9, 10, 13, 14, 17, 33, 58, 61, 132, 136, 148, 149, 150, 151, 152,
  172, 176, 234, 263, 288, 291, 361, 365, 377, 378, 379, 397, 400, 454,
];

export const POSE_IDS = [0, 11, 12, 13, 14, 15, 16, 23, 24];

const BEARD_COLS = 4;
const BEARD_ROWS = 5;

let look = null;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(url));
    image.src = url;
  });
}

function gridSrc(image, cols, rows) {
  const pts = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      pts.push({
        x: (col / (cols - 1)) * image.width,
        y: (row / (rows - 1)) * image.height,
      });
    }
  }
  return pts;
}

export function loadLook() {
  return Promise.all([
    fetch("assets/meta.json").then((response) => response.json()),
    loadImage("assets/hat.png"),
    loadImage("assets/beard.png"),
    loadImage("assets/mustache.png"),
    loadImage("assets/buckle.png"),
    loadImage("assets/fur-tuft.png"),
    loadImage("assets/velvet.jpg"),
    loadImage("assets/fur.jpg"),
  ]).then(([meta, hat, beard, mustache, buckle, tuft, velvet, fur]) => {
    look = {
      meta,
      hat,
      beard,
      mustache,
      buckle,
      tuft,
      velvet,
      fur,
      beardSrc: gridSrc(beard, BEARD_COLS, BEARD_ROWS),
      beardTris: meshTriangles(BEARD_COLS, BEARD_ROWS),
    };
    return look;
  });
}

function ordered(a, b) {
  if (!a || !b) return [a, b];
  return a.x <= b.x ? [a, b] : [b, a];
}

function faceFrame(face) {
  const forehead = face[10];
  const chin = face[152];
  const [cheekL, cheekR] = ordered(face[234], face[454]);
  if (!forehead || !chin || !cheekL || !cheekR) return null;
  const down = unit(sub(chin, forehead));
  const across = unit(sub(cheekR, cheekL));
  const [eyeL, eyeR] = ordered(face[33], face[263]);
  const roll = eyeL && eyeR ? Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) : 0;
  const eyeMid = eyeL && eyeR ? mid(eyeL, eyeR) : forehead;
  const eyeDir = { x: Math.cos(roll), y: Math.sin(roll) };
  const nose = face[1] || forehead;
  const faceW = dist(cheekL, cheekR) || 1;
  const yaw = clamp(dot(sub(nose, eyeMid), eyeDir) / (faceW * 0.48), -1, 1);
  return {
    down,
    across,
    roll,
    yaw,
    eyeDir,
    eyeMid,
    nose,
    faceW,
    faceH: dist(forehead, chin) || faceW * 1.25,
    up: { x: Math.sin(roll), y: -Math.cos(roll) },
  };
}

function reliable(point) {
  if (!point) return false;
  return (point.visibility ?? 1) >= 0.35 && (point.presence ?? 1) >= 0.35;
}

function resolveTorso(face, pose, bounds) {
  const frame = faceFrame(face);
  if (!frame) return null;
  const { down, across, faceW, faceH } = frame;
  const chin = face[152];
  let ls = null;
  let rs = null;
  let usedPose = false;
  if (pose && reliable(pose[11]) && reliable(pose[12])) {
    const width = dist(pose[11], pose[12]);
    const shoulderMid = mid(pose[11], pose[12]);
    const eyeY = frame.eyeMid.y;
    if (shoulderMid.y > eyeY && width > faceW * 0.8 && width < faceW * 4.2) {
      ls = pose[11];
      rs = pose[12];
      usedPose = true;
    }
  }
  let elbowL = pose?.[13];
  let wristL = pose?.[15];
  let elbowR = pose?.[14];
  let wristR = pose?.[16];
  if (!ls || !rs) {
    const neck = add(chin, mul(down, faceW * 0.42));
    const half = faceW * 1.15;
    ls = add(neck, mul(across, -half));
    rs = add(neck, mul(across, half));
    elbowL = null;
    wristL = null;
    elbowR = null;
    wristR = null;
  } else if (ls.x > rs.x) {
    [ls, rs] = [rs, ls];
    [elbowL, elbowR] = [elbowR, elbowL];
    [wristL, wristR] = [wristR, wristL];
  }

  const span = dist(ls, rs);
  const dir = unit(sub(rs, ls));
  const ols = add(ls, mul(dir, -span * 0.06));
  const ors = add(rs, mul(dir, span * 0.06));
  let torsoDown = down;
  let length = Math.max(faceH * 1.7, span * 1.15);
  if (usedPose && reliable(pose[23]) && reliable(pose[24])) {
    const hipMid = mid(pose[23], pose[24]);
    const drop = dist(mid(ls, rs), hipMid);
    if (drop > faceH * 0.4 && dot(sub(hipMid, mid(ls, rs)), down) > 0) {
      torsoDown = unit(sub(hipMid, mid(ls, rs)));
      length = drop * 1.05;
    }
  }
  const hemMid = add(mid(ols, ors), mul(torsoDown, length));
  const hemHalf = span * 0.42;
  let hemL = add(hemMid, mul(dir, -hemHalf));
  let hemR = add(hemMid, mul(dir, hemHalf));
  const limit = bounds.h * 0.97;
  const clampEnd = (shoulder, hem) => {
    if (hem.y <= limit || hem.y === shoulder.y) return hem;
    const t = (limit - shoulder.y) / (hem.y - shoulder.y);
    return t > 0.3 && t < 1 ? lerp(shoulder, hem, t) : hem;
  };
  hemL = clampEnd(ols, hemL);
  hemR = clampEnd(ors, hemR);
  const collar = add(chin, mul(down, Math.min(faceH * 0.16, faceW * 0.18)));
  const neckL = add(collar, mul(across, -faceW * 0.34));
  const neckR = add(collar, mul(across, faceW * 0.34));

  const pick = (shoulder, elbow, wrist) => {
    if (!usedPose || !reliable(elbow) || dist(shoulder, elbow) > span * 1.7) {
      const outward = unit(sub(shoulder, mid(ls, rs)));
      const hang = add(shoulder, add(mul(torsoDown, span * 0.62), mul(outward, span * 0.08)));
      return { elbow: hang, wrist: add(hang, mul(torsoDown, span * 0.48)) };
    }
    const wristOk = reliable(wrist) && dist(elbow, wrist) < span * 1.6;
    return { elbow, wrist: wristOk ? wrist : null };
  };

  return {
    frame,
    ls,
    rs,
    ols,
    ors,
    hemL,
    hemR,
    collar,
    neckL,
    neckR,
    down: torsoDown,
    span,
    leftArm: pick(ls, elbowL, wristL),
    rightArm: pick(rs, elbowR, wristR),
    usedPose,
  };
}

function polyPath(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

function boundsOf(points, pad = 8) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

function fillVelvet(ctx, points, light) {
  if (!look || points.length < 3) return;
  const box = boundsOf(points, 12);
  ctx.save();
  polyPath(ctx, points);
  ctx.clip();
  ctx.drawImage(look.velvet, box.x, box.y, box.w, box.h);
  const shade = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.h);
  shade.addColorStop(0, "rgb(236,236,236)");
  shade.addColorStop(0.42, "rgb(176,176,176)");
  shade.addColorStop(1, "rgb(92,78,78)");
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = shade;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const exposure = Math.round(128 + clamp(light, 0.15, 1) * 110);
  ctx.fillStyle = `rgb(${exposure},${exposure},${exposure})`;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}

function ribbon(a, b, w0, w1) {
  const d = unit(sub(b, a));
  const n = { x: -d.y, y: d.x };
  return [
    add(a, mul(n, w0 * 0.5)),
    add(b, mul(n, w1 * 0.5)),
    add(b, mul(n, -w1 * 0.5)),
    add(a, mul(n, -w0 * 0.5)),
  ];
}

function densify(points, step) {
  const out = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const count = Math.max(1, Math.round(dist(points[i], points[i + 1]) / step));
    for (let k = 0; k < count; k += 1) out.push(lerp(points[i], points[i + 1], k / count));
  }
  out.push(points[points.length - 1]);
  return out;
}

function stampFur(ctx, points, radius) {
  if (!look) return;
  const samples = densify(points, Math.max(8, radius * 0.72));
  for (let i = 0; i < samples.length; i += 1) {
    const size = radius * (1.85 + (i % 3) * 0.18);
    const point = samples[i];
    ctx.drawImage(look.tuft, point.x - size / 2, point.y - size / 2, size, size);
  }
}

function drawSleeve(ctx, shoulder, elbow, wrist, width, light, outward) {
  if (!elbow) return;
  const elbowP = add(elbow, mul(outward, width * 0.45));
  const wristP = wrist ? add(wrist, mul(outward, width * 0.55)) : null;
  fillVelvet(ctx, ribbon(shoulder, elbowP, width, width * 0.84), light);
  const cuffAt = wristP && dist(elbowP, wristP) > width * 0.35 ? wristP : elbowP;
  if (cuffAt !== elbowP) fillVelvet(ctx, ribbon(elbowP, cuffAt, width * 0.8, width * 0.72), light);
  const dir = unit(sub(cuffAt, shoulder));
  const n = { x: -dir.y, y: dir.x };
  stampFur(
    ctx,
    [add(cuffAt, mul(n, width * 0.46)), cuffAt, add(cuffAt, mul(n, -width * 0.46))],
    width * 0.52,
  );
}

function jacketPoints(torso) {
  const { ols, ors, hemL, hemR, neckL, neckR, collar } = torso;
  return [hemL, ols, neckL, collar, neckR, ors, hemR];
}

function drawSuit(ctx, torso, light) {
  const width = clamp(torso.span * 0.22, torso.frame.faceW * 0.22, torso.frame.faceW * 0.48);
  const body = jacketPoints(torso);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(torso.hemL.x, torso.hemL.y);
  ctx.lineTo(torso.ols.x, torso.ols.y);
  ctx.quadraticCurveTo(torso.neckL.x, torso.neckL.y, torso.collar.x, torso.collar.y);
  ctx.quadraticCurveTo(torso.neckR.x, torso.neckR.y, torso.ors.x, torso.ors.y);
  ctx.lineTo(torso.hemR.x, torso.hemR.y);
  const hem = mid(torso.hemL, torso.hemR);
  ctx.quadraticCurveTo(
    hem.x + torso.down.x * torso.span * 0.04,
    hem.y + torso.down.y * torso.span * 0.04,
    torso.hemL.x,
    torso.hemL.y,
  );
  ctx.closePath();
  ctx.clip();
  const box = boundsOf(body, 20);
  ctx.drawImage(look.velvet, box.x, box.y, box.w, box.h);
  const shade = ctx.createLinearGradient(box.x, box.y, box.x + box.w * 0.15, box.y + box.h);
  shade.addColorStop(0, "rgb(244,236,236)");
  shade.addColorStop(0.4, "rgb(168,150,150)");
  shade.addColorStop(1, "rgb(78,62,64)");
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = shade;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const exposure = Math.round(130 + clamp(light, 0.12, 1) * 115);
  ctx.fillStyle = `rgb(${exposure},${Math.round(exposure * 0.96)},${Math.round(exposure * 0.96)})`;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();

  const chest = mid(torso.ls, torso.rs);
  drawSleeve(ctx, torso.ls, torso.leftArm.elbow, torso.leftArm.wrist, width, light, unit(sub(torso.ls, chest)));
  drawSleeve(ctx, torso.rs, torso.rightArm.elbow, torso.rightArm.wrist, width, light, unit(sub(torso.rs, chest)));

  const fur = clamp(torso.span * 0.11, 10, torso.frame.faceW * 0.22);
  stampFur(ctx, [torso.ols, torso.neckL, torso.collar, torso.neckR, torso.ors], fur);
  const lift = mul(torso.down, -fur * 0.35);
  stampFur(ctx, [add(torso.hemL, lift), add(hem, lift), add(torso.hemR, lift)], fur * 0.9);
  const placketTop = lerp(torso.collar, hem, 0.22);
  const placketBot = lerp(torso.collar, hem, 0.58);
  stampFur(ctx, [placketTop, mid(placketTop, placketBot), placketBot], fur * 0.42);

  const beltL = lerp(torso.ols, torso.hemL, 0.6);
  const beltR = lerp(torso.ors, torso.hemR, 0.6);
  const center = mid(beltL, beltR);
  const angle = Math.atan2(beltR.y - beltL.y, beltR.x - beltL.x);
  const length = dist(beltL, beltR) * 0.9;
  const height = clamp(dist(mid(torso.ols, torso.ors), hem) * 0.1, 8, torso.frame.faceW * 0.22);
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(angle);
  const leather = ctx.createLinearGradient(0, -height, 0, height);
  leather.addColorStop(0, "#3a342f");
  leather.addColorStop(0.45, "#161311");
  leather.addColorStop(1, "#2a241f");
  ctx.fillStyle = leather;
  ctx.beginPath();
  ctx.roundRect?.(-length / 2, -height / 2, length, height, height * 0.35);
  if (!ctx.roundRect) {
    ctx.rect(-length / 2, -height / 2, length, height);
  }
  ctx.fill();
  const buckleW = height * 2.15;
  const buckleH = height * 1.7;
  ctx.drawImage(look.buckle, -buckleW / 2, -buckleH / 2, buckleW, buckleH);
  ctx.restore();
}

function beardPoints(face, frame) {
  const chin = face[152];
  const [mouthL, mouthR] = ordered(face[61], face[291]);
  const [cheekL, cheekR] = ordered(face[234], face[454]);
  if (!chin || !mouthL || !mouthR || !cheekL) return null;
  const { across, down, faceW, faceH, yaw } = frame;
  const narrow = 0.62 + 0.38 * Math.cos(Math.abs(yaw) * 1.15);
  const open = face[13] && face[14] ? dist(face[13], face[14]) / faceH : 0;
  // Sideburns start on the cheeks, beside the mouth, not down on the chin.
  const topL = add(lerp(cheekL, mouthL, 0.28), mul(across, -faceW * 0.05 * narrow));
  const topR = add(lerp(cheekR, mouthR, 0.28), mul(across, faceW * 0.05 * narrow));
  const pts = [];
  for (let row = 0; row < BEARD_ROWS; row += 1) {
    const v = row / (BEARD_ROWS - 1);
    for (let col = 0; col < BEARD_COLS; col += 1) {
      const u = col / (BEARD_COLS - 1);
      const side = u * 2 - 1;
      const arch = Math.sin(u * Math.PI);
      const top = lerp(topL, topR, u);
      const spread = faceW * (0.42 + 0.16 * arch) * narrow;
      const drop = faceH * (0.34 + 0.28 * arch + open * 0.55);
      const bottom = add(add(chin, mul(down, drop)), mul(across, side * spread));
      let point = lerp(top, bottom, v);
      const bulge = Math.sin(v * Math.PI) * side * faceW * 0.1 * narrow;
      point = add(point, mul(across, bulge));
      point = add(point, mul(across, yaw * faceW * 0.05 * (1 - v * 0.3)));
      pts.push(point);
    }
  }
  return pts;
}

function drawBeard(ctx, face, frame) {
  const dest = beardPoints(face, frame);
  if (!dest) return;
  const chin = face[152];
  ctx.save();
  ctx.filter = `blur(${Math.max(3, frame.faceW * 0.035)}px)`;
  ctx.fillStyle = "rgba(20, 12, 10, 0.32)";
  ctx.beginPath();
  ctx.ellipse(
    chin.x + frame.down.x * frame.faceH * 0.22,
    chin.y + frame.down.y * frame.faceH * 0.22,
    frame.faceW * 0.46,
    frame.faceH * 0.16,
    frame.roll,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();
  drawMesh(ctx, look.beard, look.beardSrc, dest, look.beardTris);
}

function drawMustache(ctx, face, frame) {
  const [mouthL, mouthR] = ordered(face[61], face[291]);
  const lip = face[13] || face[0];
  const noseBase = face[2];
  if (!mouthL || !mouthR || !lip) return null;
  const { faceW, roll } = frame;
  const mouthW = dist(mouthL, mouthR);
  const width = Math.max(mouthW * 1.7, faceW * 0.62);
  const height = width * (look.mustache.height / look.mustache.width);
  // Under the nose, on the upper lip. No extra drop toward the chin.
  const anchor = noseBase ? lerp(noseBase, lip, 0.45) : lip;
  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(roll);
  ctx.drawImage(look.mustache, -width / 2, -height * 0.38, width, height);
  ctx.restore();
  return anchor;
}

function drawHat(ctx, face, frame) {
  const hairline = face[10];
  const brow = face[9] || frame.eyeMid;
  if (!hairline || !brow) return null;
  const { x: ax, y: ay } = look.meta.hatAnchor;
  // Wide enough to cover the skull, not just the cheeks.
  const hatW = frame.faceW * 1.52;
  const hatH = hatW * (look.hat.height / look.hat.width);
  const brimBottom = 0.96;
  // Bottom of the fur sits on the hairline, above the forehead.
  const brimPoint = add(hairline, mul(frame.up, frame.faceH * 0.02));
  const furBottomY = brimPoint.y;
  const anchor = {
    x: brimPoint.x + frame.eyeDir.x * frame.yaw * frame.faceW * 0.05,
    y: furBottomY - (brimBottom - ay) * hatH,
  };
  void brow;
  const narrow = clamp(Math.cos(frame.yaw * 1.05), 0.58, 1);

  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(frame.roll);
  ctx.filter = `blur(${Math.max(2, frame.faceW * 0.03)}px)`;
  ctx.fillStyle = "rgba(30, 10, 10, 0.28)";
  ctx.beginPath();
  ctx.ellipse(0, frame.faceW * 0.04, hatW * 0.34, frame.faceW * 0.055, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.filter = "none";
  ctx.scale(narrow, 1);
  ctx.drawImage(look.hat, -hatW * ax, -hatH * ay, hatW, hatH);
  ctx.restore();
  return { anchor, hatW, hatH, furBottomY, eyeY: frame.eyeMid.y, faceH: frame.faceH, faceW: frame.faceW };
}

export function drawPerson(ctx, face, pose, bounds) {
  if (!look || !face?.[10] || !face?.[152] || !face?.[33] || !face?.[263]) return null;
  const frame = faceFrame(face);
  if (!frame) return null;
  const light = bounds.light ?? 0.55;
  const torso = resolveTorso(face, pose, bounds);
  if (torso) drawSuit(ctx, torso, light);
  drawBeard(ctx, face, frame);
  const mustache = drawMustache(ctx, face, frame);
  const hat = drawHat(ctx, face, frame);
  return {
    anchor: hat?.anchor || face[10],
    hat,
    mustache,
    hairline: face[10],
    lip: face[13],
    chin: face[152],
    nose: face[1] || face[10],
    usedPose: Boolean(torso?.usedPose),
  };
}
