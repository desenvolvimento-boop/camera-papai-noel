import { add, clamp, dist, dot, lerp, mid, mul, sub, unit } from "./geom.js";
import { drawMesh, meshTriangles } from "./warp.js";

export const FACE_IDS = [
  0, 1, 2, 9, 10, 13, 14, 17, 33, 58, 61, 132, 136, 148, 149, 150, 151, 152,
  172, 176, 234, 263, 288, 291, 361, 365, 377, 378, 379, 397, 400, 454,
];

const BEARD_COLS = 3;
const BEARD_ROWS = 4;

let look = null;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(url));
    image.src = url;
  });
}

function scaled(image, maxSide) {
  const largest = Math.max(image.width, image.height);
  if (largest <= maxSide) return image;
  const factor = maxSide / largest;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(image.width * factor));
  canvas.height = Math.max(2, Math.round(image.height * factor));
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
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
  ]).then(([meta, hatImage, beardImage, mustacheImage]) => {
    const hat = scaled(hatImage, 420);
    const beard = scaled(beardImage, 320);
    const mustache = scaled(mustacheImage, 420);
    look = {
      meta,
      hat,
      beard,
      mustache,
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

function softBlob(ctx, x, y, rx, ry, rotation, inner) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(rx, ry);
  const shade = ctx.createRadialGradient(0, 0, 0.15, 0, 0, 1);
  shade.addColorStop(0, inner);
  shade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBeard(ctx, face, frame) {
  const dest = beardPoints(face, frame);
  if (!dest) return;
  const chin = face[152];
  softBlob(
    ctx,
    chin.x + frame.down.x * frame.faceH * 0.22,
    chin.y + frame.down.y * frame.faceH * 0.22,
    frame.faceW * 0.5,
    frame.faceH * 0.2,
    frame.roll,
    "rgba(20, 12, 10, 0.34)",
  );
  ctx.save();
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
  softBlob(ctx, 0, frame.faceW * 0.05, hatW * 0.36, frame.faceW * 0.07, 0, "rgba(30, 10, 10, 0.4)");
  ctx.scale(narrow, 1);
  ctx.drawImage(look.hat, -hatW * ax, -hatH * ay, hatW, hatH);
  ctx.restore();
  return { anchor, hatW, hatH, furBottomY, eyeY: frame.eyeMid.y, faceH: frame.faceH, faceW: frame.faceW };
}

export function drawPerson(ctx, face) {
  if (!look || !face?.[10] || !face?.[152] || !face?.[1]) return null;
  const frame = faceFrame(face);
  if (!frame) return null;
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
  };
}
