import { add, clamp, dist, dot, lerp, mid, mul, sub, unit } from "./geom.js";

export const FACE_IDS = [
  0, 1, 9, 10, 13, 14, 17, 33, 58, 61, 132, 136, 148, 149, 150, 151, 152,
  172, 176, 234, 263, 288, 291, 361, 365, 377, 378, 379, 397, 400, 454,
];

export const POSE_IDS = [0, 11, 12, 13, 14, 15, 16, 23, 24];

const RED = "#d0122d";
const RED_DARK = "#8e0c1c";
const FUR = "#fffdf8";
const FUR_SHADOW = "#e4dcd2";
const BELT = "#161616";
const GOLD = "#f0c14d";
const GOLD_DARK = "#b8860b";

function reliable(p) {
  if (!p) return false;
  return (p.visibility ?? 1) >= 0.4 && (p.presence ?? 1) >= 0.4;
}

function traceRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawTaper(ctx, a, b, w0, w1, color) {
  const d = unit(sub(b, a));
  const n = { x: -d.y, y: d.x };
  ctx.beginPath();
  ctx.moveTo(a.x + n.x * w0 * 0.5, a.y + n.y * w0 * 0.5);
  ctx.lineTo(b.x + n.x * w1 * 0.5, b.y + n.y * w1 * 0.5);
  ctx.lineTo(b.x - n.x * w1 * 0.5, b.y - n.y * w1 * 0.5);
  ctx.lineTo(a.x - n.x * w0 * 0.5, a.y - n.y * w0 * 0.5);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawCuff(ctx, from, to, width) {
  const dir = unit(sub(to, from));
  const ang = Math.atan2(dir.y, dir.x);
  ctx.save();
  ctx.translate(to.x + dir.x * width * 0.05, to.y + dir.y * width * 0.05);
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(0, -width, 0, width);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(1, FUR_SHADOW);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, width * 0.38, width * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = FUR;
  for (const k of [-0.62, 0, 0.62]) {
    ctx.beginPath();
    ctx.arc(width * 0.05, k * width * 0.42, width * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSleeve(ctx, shoulder, elbow, wrist, width, outward) {
  const hint = wrist || elbow;
  let dir = hint ? unit(sub(hint, shoulder)) : outward;
  if (dot(dir, outward) < 0.2) dir = unit(add(mul(dir, 0.35), mul(outward, 0.85)));
  else dir = unit(add(dir, mul(outward, 0.4)));
  const length = Math.max(hint ? dist(shoulder, hint) : 0, width * 2.8);
  const elbowP = add(shoulder, mul(dir, length * 0.58));
  const wristP = add(shoulder, mul(dir, length));
  drawTaper(ctx, shoulder, elbowP, width, width * 0.8, "#c11228");
  drawTaper(ctx, elbowP, wristP, width * 0.76, width * 0.64, RED_DARK);
  drawCuff(ctx, elbowP, wristP, width * 0.95);
}

function drawFurAlong(ctx, points, radius) {
  if (!points || points.length < 2 || radius < 1) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = FUR_SHADOW;
  ctx.lineWidth = radius * 2.15;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.stroke();
  ctx.fillStyle = FUR;
    const step = Math.max(radius * 0.7, 4);
  const dense = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const n = Math.max(1, Math.round(dist(a, b) / step));
    for (let k = 0; k < n; k++) dense.push(lerp(a, b, k / n));
  }
  dense.push(points[points.length - 1]);
  for (let i = 0; i < dense.length; i++) {
    const p = dense[i];
    const wobble = radius * (0.98 + 0.22 * Math.sin(i * 1.7));
    ctx.beginPath();
    ctx.arc(p.x, p.y, wobble, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  for (let i = 0; i < dense.length; i += 2) {
    const p = dense[i];
    ctx.beginPath();
    ctx.arc(p.x - radius * 0.18, p.y - radius * 0.2, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function faceFrame(face) {
  const forehead = face[10];
  const chin = face[152];
  const cheekL = face[234];
  const cheekR = face[454];
  if (!forehead || !chin || !cheekL || !cheekR) return null;
  const down = unit(sub(chin, forehead));
  const leftCheek = cheekL.x <= cheekR.x ? cheekL : cheekR;
  const rightCheek = cheekL.x <= cheekR.x ? cheekR : cheekL;
  const across = unit(sub(rightCheek, leftCheek));
  return {
    down,
    across,
    faceW: dist(leftCheek, rightCheek),
    faceH: dist(forehead, chin) || dist(leftCheek, rightCheek),
  };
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
    const eyeY = face[33] && face[263] ? (face[33].y + face[263].y) / 2 : chin.y;
    const belowFace = shoulderMid.y > eyeY;
    const saneWidth = width > faceW * 0.85 && width < faceW * 4.2;
    if (belowFace && saneWidth) {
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
    const neck = add(chin, mul(down, faceW * 0.48));
    const half = faceW * 1.25;
    ls = add(neck, mul(across, -half));
    rs = add(neck, mul(across, half));
    elbowL = null;
    wristL = null;
    elbowR = null;
    wristR = null;
  } else if (ls.x > rs.x) {
    const swapS = ls;
    ls = rs;
    rs = swapS;
    const swapE = elbowL;
    elbowL = elbowR;
    elbowR = swapE;
    const swapW = wristL;
    wristL = wristR;
    wristR = swapW;
  }

  const shoulderSpan = dist(ls, rs);
  const pad = shoulderSpan * 0.1;
  const shoulderDir = unit(sub(rs, ls));
  const ols = add(ls, mul(shoulderDir, -pad));
  const ors = add(rs, mul(shoulderDir, pad));

  let torsoDown = down;
  let torsoLen = Math.max(faceH * 1.85, shoulderSpan * 1.25);
  const hipsOk = pose && reliable(pose[23]) && reliable(pose[24]) && usedPose;
  if (hipsOk) {
    const hipMid = mid(pose[23], pose[24]);
    const shoulderMid = mid(ls, rs);
    const drop = dist(shoulderMid, hipMid);
    if (drop > faceH * 0.45 && dot(sub(hipMid, shoulderMid), down) > 0) {
      torsoDown = unit(sub(hipMid, shoulderMid));
      torsoLen = drop * 1.12;
    }
  }

  const hemMid = add(mid(ols, ors), mul(torsoDown, torsoLen));
  const hemHalf = shoulderSpan * 0.4;
  let hemL = add(hemMid, mul(shoulderDir, -hemHalf));
  let hemR = add(hemMid, mul(shoulderDir, hemHalf));

  const limit = bounds.h * 0.8;
  const clampEnd = (shoulder, hem) => {
    if (hem.y <= limit || hem.y === shoulder.y) return hem;
    const t = (limit - shoulder.y) / (hem.y - shoulder.y);
    if (t <= 0.35 || t >= 1) return hem;
    return lerp(shoulder, hem, t);
  };
  hemL = clampEnd(ols, hemL);
  hemR = clampEnd(ors, hemR);

  const collar = add(chin, mul(down, Math.min(faceH * 0.14, faceW * 0.16)));
  const neckHalf = faceW * 0.42;
  const neckL = add(collar, mul(across, -neckHalf));
  const neckR = add(collar, mul(across, neckHalf));

  const armWidth = clamp(shoulderSpan * 0.22, faceW * 0.28, faceW * 0.55);
  const pickArm = (shoulder, elbow, wrist) => {
    if (!usedPose || !reliable(elbow)) return { elbow: null, wrist: null };
    if (dist(shoulder, elbow) > shoulderSpan * 1.6) return { elbow: null, wrist: null };
    const wristOk = reliable(wrist) && dist(elbow, wrist) < shoulderSpan * 1.5;
    return { elbow, wrist: wristOk ? wrist : null };
  };
  const hang = (shoulder, sign) => {
    const outward = mul(shoulderDir, sign);
    const elbow = add(shoulder, add(mul(torsoDown, shoulderSpan * 0.5), mul(outward, shoulderSpan * 0.2)));
    const wrist = add(elbow, add(mul(torsoDown, shoulderSpan * 0.42), mul(outward, shoulderSpan * 0.06)));
    return { elbow, wrist };
  };
  let leftArm = pickArm(ls, elbowL, wristL);
  let rightArm = pickArm(rs, elbowR, wristR);
  if (!leftArm.elbow) leftArm = hang(ls, -1);
  if (!rightArm.elbow) rightArm = hang(rs, 1);

  return {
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
    across,
    faceW,
    faceH,
    shoulderSpan,
    torsoLen: dist(mid(ols, ors), mid(hemL, hemR)),
    armWidth,
    leftArm,
    rightArm,
    usedPose,
  };
}

function pathJacket(ctx, torso) {
  const { ols, ors, hemL, hemR, neckL, neckR, collar } = torso;
  ctx.beginPath();
  ctx.moveTo(hemL.x, hemL.y);
  ctx.lineTo(ols.x, ols.y);
  ctx.quadraticCurveTo(neckL.x, neckL.y, collar.x, collar.y);
  ctx.quadraticCurveTo(neckR.x, neckR.y, ors.x, ors.y);
  ctx.lineTo(hemR.x, hemR.y);
  const hem = mid(hemL, hemR);
  const bow = dist(hemL, hemR) * 0.06;
  ctx.quadraticCurveTo(hem.x + torso.down.x * bow, hem.y + torso.down.y * bow, hemL.x, hemL.y);
  ctx.closePath();
}

function drawJacket(ctx, torso) {
  const { ols, ors, hemL, hemR } = torso;
  const top = mid(ols, ors);
  const bottom = mid(hemL, hemR);
  const grad = ctx.createLinearGradient(top.x, top.y, bottom.x, bottom.y);
  grad.addColorStop(0, "#ef3d4d");
  grad.addColorStop(0.45, RED);
  grad.addColorStop(1, "#6e0a16");

  ctx.save();
  pathJacket(ctx, torso);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.clip();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.ellipse(top.x - torso.faceW * 0.15, top.y + torso.faceH * 0.35, torso.faceW * 0.45, torso.faceH * 0.7, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBelt(ctx, torso) {
  if (torso.torsoLen < torso.faceW * 0.85) return null;
  const beltL = lerp(torso.ols, torso.hemL, 0.62);
  const beltR = lerp(torso.ors, torso.hemR, 0.62);
  const center = mid(beltL, beltR);
  const angle = Math.atan2(beltR.y - beltL.y, beltR.x - beltL.x);
  const length = dist(beltL, beltR) * 0.92;
  const height = clamp(torso.torsoLen * 0.11, 10, torso.faceW * 0.34);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(angle);
  traceRoundRect(ctx, -length / 2, -height / 2, length, height, height * 0.35);
  ctx.fillStyle = BELT;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, height * 0.08);
  ctx.strokeStyle = "#3a3a3a";
  ctx.stroke();

  const bw = height * 1.35;
  const bh = height * 0.92;
  const buckle = ctx.createLinearGradient(0, -bh, 0, bh);
  buckle.addColorStop(0, "#ffe7a3");
  buckle.addColorStop(0.45, GOLD);
  buckle.addColorStop(1, GOLD_DARK);
  traceRoundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.18);
  ctx.fillStyle = buckle;
  ctx.fill();
  ctx.strokeStyle = "#8a6412";
  ctx.lineWidth = Math.max(1, height * 0.06);
  ctx.stroke();
  traceRoundRect(ctx, -bw * 0.28, -bh * 0.28, bw * 0.56, bh * 0.56, bh * 0.08);
  ctx.strokeStyle = "#fff4cc";
  ctx.stroke();
  ctx.restore();
  return center;
}

function drawSuit(ctx, torso) {
  const { ls, rs, leftArm, rightArm, armWidth } = torso;
  drawJacket(ctx, torso);
  const outwardL = unit(sub(torso.ls, torso.rs));
  const outwardR = unit(sub(torso.rs, torso.ls));
  drawSleeve(ctx, ls, leftArm.elbow, leftArm.wrist, armWidth, outwardL);
  drawSleeve(ctx, rs, rightArm.elbow, rightArm.wrist, armWidth, outwardR);

  const furR = clamp(torso.shoulderSpan * 0.085, 7, torso.faceW * 0.2);
  drawFurAlong(ctx, [torso.ols, torso.neckL, torso.collar, torso.neckR, torso.ors], furR);
  const hemMid = mid(torso.hemL, torso.hemR);
  ctx.save();
  ctx.strokeStyle = "#9a1020";
  ctx.lineCap = "round";
  ctx.lineWidth = furR * 1.8;
  ctx.beginPath();
  ctx.moveTo(torso.hemL.x, torso.hemL.y);
  ctx.quadraticCurveTo(hemMid.x, hemMid.y, torso.hemR.x, torso.hemR.y);
  ctx.stroke();
  ctx.restore();
  drawFurAlong(ctx, [torso.hemL, hemMid, torso.hemR], furR * 0.95);

  const beltCenter = drawBelt(ctx, torso);
  if (beltCenter) {
    const placketTop = lerp(torso.collar, beltCenter, 0.42);
    const placketBot = lerp(torso.collar, beltCenter, 0.92);
    drawFurAlong(ctx, [placketTop, mid(placketTop, placketBot), placketBot], furR * 0.55);
    const buttons = [0.55, 0.72, 0.88].map((t) => lerp(torso.collar, beltCenter, t));
    for (const b of buttons) {
      if (dist(b, beltCenter) < furR) continue;
      ctx.beginPath();
      ctx.fillStyle = GOLD;
      ctx.arc(b.x, b.y, Math.max(2.5, furR * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = GOLD_DARK;
      ctx.arc(b.x, b.y, Math.max(1.2, furR * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawBeard(ctx, face) {
  const frame = faceFrame(face);
  const chin = face[152];
  const mouthA = face[61];
  const mouthB = face[291];
  const upper = face[13] || face[0];
  if (!frame || !chin || !mouthA || !mouthB) return;
  const { down, across, faceW, faceH } = frame;
  const mouthL = mouthA.x <= mouthB.x ? mouthA : mouthB;
  const mouthR = mouthA.x <= mouthB.x ? mouthB : mouthA;
  const lip = upper || mid(mouthL, mouthR);

  const leftTop = add(mouthL, add(mul(across, -faceW * 0.22), mul(down, -faceH * 0.02)));
  const rightTop = add(mouthR, add(mul(across, faceW * 0.22), mul(down, -faceH * 0.02)));
  const leftCheek = add(chin, add(mul(across, -faceW * 0.62), mul(down, faceH * 0.02)));
  const rightCheek = add(chin, add(mul(across, faceW * 0.62), mul(down, faceH * 0.02)));
  const leftBot = add(chin, add(mul(across, -faceW * 0.48), mul(down, faceH * 0.42)));
  const rightBot = add(chin, add(mul(across, faceW * 0.48), mul(down, faceH * 0.42)));
  const bottom = add(chin, mul(down, faceH * 0.62));

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(leftTop.x, leftTop.y);
  ctx.quadraticCurveTo(leftCheek.x, leftCheek.y, leftBot.x, leftBot.y);
  ctx.quadraticCurveTo(bottom.x - across.x * faceW * 0.15, bottom.y - across.y * faceW * 0.15, bottom.x, bottom.y);
  ctx.quadraticCurveTo(bottom.x + across.x * faceW * 0.15, bottom.y + across.y * faceW * 0.15, rightBot.x, rightBot.y);
  ctx.quadraticCurveTo(rightCheek.x, rightCheek.y, rightTop.x, rightTop.y);
  ctx.quadraticCurveTo(mouthR.x, mouthR.y, lip.x, lip.y + faceH * 0.03);
  ctx.quadraticCurveTo(mouthL.x, mouthL.y, leftTop.x, leftTop.y);
  ctx.closePath();

  const grad = ctx.createLinearGradient(
    chin.x - down.x * faceH * 0.2,
    chin.y - down.y * faceH * 0.2,
    chin.x + down.x * faceH * 0.65,
    chin.y + down.y * faceH * 0.65,
  );
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.55, "#f6f3ee");
  grad.addColorStop(1, "#ddd4c8");
  ctx.fillStyle = grad;
  ctx.fill();

  const fluff = [leftCheek, leftBot, bottom, rightBot, rightCheek];
  ctx.fillStyle = "#fff";
  for (let i = 0; i < fluff.length; i++) {
    const p = fluff[i];
    const rad = faceH * (i === 2 ? 0.085 : 0.07);
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMustache(ctx, face) {
  const left = face[61];
  const right = face[291];
  const upper = face[13] || face[0];
  if (!left || !right || !upper) return;
  const frame = faceFrame(face);
  if (!frame) return;
  const mouthL = left.x <= right.x ? left : right;
  const mouthR = left.x <= right.x ? right : left;
  const roll = Math.atan2(mouthR.y - mouthL.y, mouthR.x - mouthL.x);
  const mouthW = dist(mouthL, mouthR);
  const w = Math.max(mouthW * 1.2, frame.faceW * 0.36);
  const midp = { x: (left.x + right.x) / 2, y: upper.y + w * 0.02 };

  ctx.save();
  ctx.translate(midp.x, midp.y);
  ctx.rotate(roll);
  const g = ctx.createLinearGradient(0, -w * 0.35, 0, w * 0.4);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(1, "#e5ddd3");
  ctx.fillStyle = g;

  const lobe = (sign) => {
    ctx.beginPath();
    ctx.moveTo(0, w * 0.02);
    ctx.bezierCurveTo(sign * w * 0.2, -w * 0.42, sign * w * 1.02, -w * 0.28, sign * w * 0.95, w * 0.02);
    ctx.bezierCurveTo(sign * w * 0.78, w * 0.36, sign * w * 0.24, w * 0.28, 0, w * 0.05);
    ctx.closePath();
    ctx.fill();
  };
  lobe(-1);
  lobe(1);
  ctx.beginPath();
  ctx.ellipse(0, w * 0.05, w * 0.18, w * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPompom(ctx, x, y, r) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.72, "#f4f0ea");
  g.addColorStop(1, "#d5cdc2");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.arc(x - r * 0.62, y + r * 0.08, r * 0.52, 0, Math.PI * 2);
  ctx.arc(x + r * 0.4, y + r * 0.2, r * 0.46, 0, Math.PI * 2);
  ctx.arc(x + r * 0.05, y - r * 0.42, r * 0.4, 0, Math.PI * 2);
  ctx.fill();
}

function drawHat(ctx, face) {
  const eyeL = face[33];
  const eyeR = face[263];
  const forehead = face[10];
  const nose = face[1];
  const frame = faceFrame(face);
  if (!eyeL || !eyeR || !forehead || !nose || !frame) return null;

  const leftEye = eyeL.x <= eyeR.x ? eyeL : eyeR;
  const rightEye = eyeL.x <= eyeR.x ? eyeR : eyeL;
  const roll = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const up = { x: Math.sin(roll), y: -Math.cos(roll) };
  const anchor = add(forehead, mul(up, frame.faceW * 0.02));
  const eyeMid = mid(leftEye, rightEye);
  const eyeDir = { x: Math.cos(roll), y: Math.sin(roll) };
  const yaw = clamp(dot(sub(nose, eyeMid), eyeDir) / (frame.faceW * 0.48), -1, 1);

  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(roll - 0.2);
  const foreshorten = clamp(1 - Math.abs(yaw) * 0.28, 0.62, 1);
  ctx.scale(frame.faceW * foreshorten, frame.faceW);

  const lean = yaw * 0.18;
  const tipX = 0.92 + lean;
  const tipY = 0.02;

  ctx.save();
  const cloth = ctx.createLinearGradient(-0.2, -0.5, 0.6, 0.15);
  cloth.addColorStop(0, "#ff6672");
  cloth.addColorStop(0.38, RED);
  cloth.addColorStop(1, "#7c0c18");
  ctx.beginPath();
  ctx.moveTo(-0.48, 0.02);
  ctx.bezierCurveTo(-0.55, -0.2, -0.12, -0.42, 0.2, -0.3);
  ctx.bezierCurveTo(0.48, -0.2, tipX - 0.18, tipY - 0.2, tipX, tipY);
  ctx.bezierCurveTo(tipX - 0.08, 0.14, 0.62, 0.05, 0.5, 0.03);
  ctx.closePath();
  ctx.fillStyle = cloth;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(-0.22, -0.08);
  ctx.bezierCurveTo(-0.05, -0.22, 0.18, -0.28, 0.36, -0.18);
  ctx.strokeStyle = "rgba(255,255,255,0.38)";
  ctx.lineWidth = 0.065;
  ctx.lineCap = "round";
  ctx.stroke();

  const brim = ctx.createLinearGradient(0, -0.08, 0, 0.22);
  brim.addColorStop(0, "#ffffff");
  brim.addColorStop(0.65, "#f3efe8");
  brim.addColorStop(1, "#ddd4c8");
  ctx.fillStyle = brim;
  ctx.beginPath();
  ctx.ellipse(0, 0.05, 0.66, 0.12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  for (let i = -3; i <= 3; i++) {
    ctx.beginPath();
    ctx.arc(i * 0.17, 0.07 + (Math.abs(i) % 2) * 0.015, 0.085, 0, Math.PI * 2);
    ctx.fill();
  }

  drawPompom(ctx, tipX + 0.03, tipY + 0.02, 0.155);
  ctx.restore();
  return { anchor, nose };
}

function drawHolly(ctx, x, y, s, flip) {
  ctx.save();
  ctx.translate(x, y);
  if (flip) ctx.scale(-1, 1);
  ctx.fillStyle = "#1c7a45";
  for (const rot of [-0.9, 0.15, 0.95]) {
    ctx.save();
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(s * 0.85, 0, s, s * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "#146338";
  ctx.beginPath();
  ctx.arc(s * 0.35, 0, s * 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(0, s * 0.05, s * 0.28, 0, Math.PI * 2);
  ctx.arc(s * 0.42, s * 0.22, s * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawPerson(ctx, face, pose, bounds) {
  if (!face?.[10] || !face?.[152] || !face?.[33] || !face?.[263]) return null;
  const torso = resolveTorso(face, pose, bounds);
  if (torso) drawSuit(ctx, torso);
  drawBeard(ctx, face);
  drawMustache(ctx, face);
  const hat = drawHat(ctx, face);
  return {
    anchor: hat?.anchor || face[10],
    nose: face[1] || face[10],
    usedPose: Boolean(torso?.usedPose),
  };
}

export function drawFestiveFrame(ctx, w, h) {
  const vignette = ctx.createRadialGradient(w * 0.5, h * 0.42, w * 0.28, w * 0.5, h * 0.5, w * 0.75);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(42, 6, 12, 0.38)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  const margin = Math.max(8, Math.min(w, h) * 0.018);
  ctx.lineWidth = Math.max(7, w * 0.012);
  ctx.strokeStyle = "#9d1428";
  traceRoundRect(ctx, margin, margin, w - margin * 2, h - margin * 2, 18);
  ctx.stroke();

  const inner = margin + ctx.lineWidth * 0.55;
  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.strokeStyle = GOLD;
  traceRoundRect(ctx, inner, inner, w - inner * 2, h - inner * 2, 14);
  ctx.stroke();

  const holly = Math.max(11, w * 0.028);
  drawHolly(ctx, inner + holly * 1.3, inner + holly * 1.15, holly, false);
  drawHolly(ctx, w - inner - holly * 1.3, inner + holly * 1.15, holly, true);

  const text = "Feliz Natal!";
  const size = Math.max(28, Math.round(w * 0.05));
  ctx.font = `700 ${size}px "Mountains of Christmas", Palatino, "Palatino Linotype", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const measured = ctx.measureText(text).width;
  const bw = measured + size * 1.35;
  const bh = size * 1.2;
  const x = (w - bw) / 2;
  const y = h - bh - Math.max(16, h * 0.04);

  ctx.fillStyle = "#6e0b16";
  ctx.beginPath();
  ctx.moveTo(x + 4, y + bh * 0.28);
  ctx.lineTo(x - bh * 0.42, y + bh * 0.58);
  ctx.lineTo(x + 4, y + bh * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + bw - 4, y + bh * 0.28);
  ctx.lineTo(x + bw + bh * 0.42, y + bh * 0.58);
  ctx.lineTo(x + bw - 4, y + bh * 0.82);
  ctx.closePath();
  ctx.fill();

  const ribbon = ctx.createLinearGradient(x, y, x, y + bh);
  ribbon.addColorStop(0, "#e1263c");
  ribbon.addColorStop(1, "#8a1020");
  traceRoundRect(ctx, x, y, bw, bh, bh / 2);
  ctx.fillStyle = ribbon;
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.06);
  ctx.strokeStyle = GOLD;
  ctx.stroke();
  ctx.fillStyle = "#fff8ee";
  ctx.fillText(text, w / 2, y + bh * 0.54);
}
