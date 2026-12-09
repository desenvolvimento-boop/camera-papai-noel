import { FACE_IDS, drawPerson, loadLook } from "./santa.js";
import { PointSmoother } from "./euro.js";
import { Snow } from "./snow.js";

const DETECT_MAX_WIDTH = 1280;
const TRACK_MATCH = 0.16;
const TRACK_GRACE = 1.1;

const params = new URLSearchParams(location.search);
const debug = params.has("debug");
const showPoints = params.has("pontos");

const intro = document.querySelector("#intro");
const live = document.querySelector("#live");
const stage = document.querySelector("#stage");
const video = document.querySelector("#video");
const canvas = document.querySelector("#output");
const startBtn = document.querySelector("#start");
const photoBtn = document.querySelector("#photo");
const stopBtn = document.querySelector("#stop");
const modelNote = document.querySelector("#model-note");
const errorBox = document.querySelector("#error");
const statusEl = document.querySelector("#status");
const toast = document.querySelector("#toast");
const flash = document.querySelector("#flash");

const ctx = canvas.getContext("2d", { alpha: false });
let cover = { dx: 0, dy: 0, dw: 1, dh: 1 };
const snow = new Snow(window.matchMedia("(prefers-reduced-motion: reduce)").matches);

let engine = null;
let modelsPromise = null;
let rebuilding = false;
let stream = null;
let running = false;
let starting = false;
let tracks = [];
let nextTrackId = 1;
let lastDetectAt = 0;
let lastMediaTime = -1;
let sawPersonAt = 0;
let emptySince = 0;
let photoReady = false;
let toastTimer = 0;
let fpsFrames = 0;
let fpsStamp = performance.now();
let lastRender = performance.now();

const debugState = {
  faces: 0,
  poses: 0,
  tracks: 0,
  fps: 0,
  detectMs: 0,
  delegate: "",
  ready: false,
  nose: null,
  anchor: null,
  usedPose: false,
};
if (debug) window.__santa = debugState;

function setModelNote(text) {
  modelNote.textContent = text;
}

function showError(text) {
  errorBox.hidden = false;
  errorBox.textContent = text;
}

function clearError() {
  errorBox.hidden = true;
  errorBox.textContent = "";
}

function setStatus(text) {
  if (!text) {
    statusEl.hidden = true;
    statusEl.textContent = "";
    return;
  }
  statusEl.hidden = false;
  statusEl.textContent = text;
}

function cameraMessage(err) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return "O navegador bloqueou a câmera. Abra esta página em localhost ou em um site HTTPS.";
  }
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "O acesso à câmera foi negado. Permita a câmera nas configurações do navegador e tente de novo.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Não encontramos uma câmera neste aparelho.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "A câmera está em uso por outro aplicativo. Feche-o e tente de novo.";
  }
  return "Não foi possível acessar a câmera. Tente de novo.";
}

async function openCamera() {
  const ideal = {
    audio: false,
    video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
  };
  try {
    return await navigator.mediaDevices.getUserMedia(ideal);
  } catch (err) {
    if (err?.name !== "OverconstrainedError") throw err;
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } });
  }
}

let worker = null;
let workerReady = false;
let framePending = false;
let boxTick = 0;

function applyDetections(message) {
  const landmarks = message.faces || [];
  const detections = landmarks
    .map((points) => ({ landmarks: points, center: faceCenter(points), kind: "mesh" }))
    .filter((det) => det.center);
  for (const detection of message.boxes || []) {
    const covered = landmarks.some((points) =>
      boxContains(detection, faceCenter(points), message.width, message.height),
    );
    if (covered) continue;
    const synthetic = syntheticFace(detection, message.width, message.height);
    const center = faceCenter(synthetic);
    if (!center) continue;
    const nearMesh = detections.some(
      (det) => det.kind === "mesh" && Math.hypot(det.center.x - center.x, det.center.y - center.y) < 0.12,
    );
    if (nearMesh) continue;
    detections.push({ landmarks: synthetic, center, kind: "box" });
  }
  updateTracks(detections, performance.now() / 1000);
  debugState.detectMs = message.ms || 0;
  debugState.detectW = message.width || 0;
  debugState.detectH = message.height || 0;
  debugState.meshCount = message.meshCount || 0;
  debugState.boxCount = message.boxCount || 0;
  debugState.boxDebug = message.boxDebug || [];
  debugState.faceDebug = message.faceDebug || [];
  if (message.boxes?.[0]) debugState.sampleBox = message.boxes[0];
}

function spawnWorker(delegate) {
  worker = new Worker("js/detect-worker.js", { type: "module" });
  worker.onerror = (event) => {
    console.warn("worker", event.message || event);
  };
  worker.onmessage = (event) => {
    const message = event.data;
    if (message.type === "log") {
      console.info("worker", message.message);
      return;
    }
    if (message.type === "ready") {
      workerReady = true;
      engine = { delegate: message.delegate, worker: true, face: { close() {} }, boxes: null };
      debugState.delegate = message.delegate;
      debugState.ready = true;
      setModelNote("Tudo pronto. Pode ligar a câmera.");
      return;
    }
    if (message.type === "faces") {
      framePending = false;
      applyDetections(message);
      if (running) scheduleDetect();
      return;
    }
    if (message.type === "error") {
      window.__bootError = message.message + "\n" + (message.stack || "");
      console.error("BOOT", message.message);
      framePending = false;
      if (!workerReady && delegate === "GPU") {
        worker.terminate();
        spawnWorker("CPU");
      }
    }
  };
  worker.postMessage({ type: "init", delegate, skipDetector: params.has("mesh") });
}

function loadModels() {
  if (!modelsPromise) {
    setModelNote("Carregando o efeito…");
    modelsPromise = new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (workerReady) {
          clearInterval(timer);
          resolve(engine);
        }
      }, 50);
      setTimeout(() => {
        if (!workerReady) {
          clearInterval(timer);
          reject(new Error("timeout"));
        }
      }, 20000);
      try {
        spawnWorker("GPU");
      } catch (err) {
        clearInterval(timer);
        reject(err);
      }
    }).catch((err) => {
      modelsPromise = null;
      debugState.ready = false;
      setModelNote("Não conseguimos carregar o efeito. Confira a internet e atualize a página.");
      throw err;
    });
  }
  return modelsPromise;
}

function fallbackToCpu() {
  if (rebuilding || engine?.delegate === "CPU") return;
  rebuilding = true;
  workerReady = false;
  framePending = false;
  worker?.terminate();
  setStatus("Ajustando o efeito para este aparelho…");
  spawnWorker("CPU");
  const wait = setInterval(() => {
    if (workerReady) {
      clearInterval(wait);
      rebuilding = false;
      setStatus("");
    }
  }, 50);
}

function fitCover(w, h) {
  const sourceW = video.videoWidth || w;
  const sourceH = video.videoHeight || h;
  const scale = Math.max(w / sourceW, h / sourceH);
  const dw = sourceW * scale;
  const dh = sourceH * scale;
  cover = { dx: (w - dw) / 2, dy: (h - dh) / 2, dw, dh };
}

function project(points) {
  if (!points) return null;
  const out = {};
  for (const key of Object.keys(points)) {
    const p = points[key];
    out[key] = {
      x: cover.dx + (1 - p.x) * cover.dw,
      y: cover.dy + p.y * cover.dh,
      z: p.z,
      visibility: p.visibility,
      presence: p.presence,
    };
  }
  return out;
}

function normKeypoint(point, imageW, imageH) {
  if (!point) return null;
  const pixel = point.x > 1.5 || point.y > 1.5;
  return {
    x: pixel ? point.x / imageW : point.x,
    y: pixel ? point.y / imageH : point.y,
  };
}

function syntheticFace(detection, imageW, imageH) {
  const box = detection.boundingBox || {};
  const width = imageW || 1;
  const height = imageH || 1;
  const originX = (box.originX ?? 0) / width;
  const originY = (box.originY ?? 0) / height;
  const boxW = (box.width ?? width * 0.2) / width;
  const boxH = (box.height ?? height * 0.2) / height;
  const keypoints = detection.keypoints || [];
  const eyeA = normKeypoint(keypoints[0], width, height);
  const eyeB = normKeypoint(keypoints[1], width, height);
  const noseKp = normKeypoint(keypoints[2], width, height);
  const mouthKp = normKeypoint(keypoints[3], width, height);
  const eyeGap = eyeA && eyeB ? Math.hypot(eyeA.x - eyeB.x, eyeA.y - eyeB.y) : 0;
  const eyesOk = eyeGap > boxW * 0.18 && eyeGap < boxW * 0.7;
  const nose = eyesOk && noseKp ? noseKp : { x: originX + boxW / 2, y: originY + boxH * 0.58 };
  const mouth = eyesOk && mouthKp ? mouthKp : { x: nose.x, y: originY + boxH * 0.74 };
  const eyeY = eyesOk ? (eyeA.y + eyeB.y) / 2 : originY + boxH * 0.4;
  const leftEye = eyesOk ? (eyeA.x < eyeB.x ? eyeA : eyeB) : { x: nose.x - boxW * 0.18, y: eyeY };
  const rightEye = eyesOk ? (eyeA.x < eyeB.x ? eyeB : eyeA) : { x: nose.x + boxW * 0.18, y: eyeY };
  const point = (x, y) => ({ x, y, z: 0 });
  return {
    1: point(nose.x, nose.y),
    2: point(nose.x, (nose.y + mouth.y) / 2),
    10: point(nose.x, originY + boxH * 0.06),
    9: point(nose.x, eyeY - boxH * 0.08),
    13: point(mouth.x, mouth.y - boxH * 0.015),
    14: point(mouth.x, mouth.y + boxH * 0.03),
    0: point(mouth.x, mouth.y),
    17: point(mouth.x, mouth.y + boxH * 0.07),
    33: point(leftEye.x, leftEye.y),
    263: point(rightEye.x, rightEye.y),
    61: point(mouth.x - boxW * 0.12, mouth.y),
    291: point(mouth.x + boxW * 0.12, mouth.y),
    152: point(mouth.x, Math.min(originY + boxH * 0.98, mouth.y + boxH * 0.2)),
    234: point(originX + boxW * 0.08, originY + boxH * 0.55),
    454: point(originX + boxW * 0.92, originY + boxH * 0.55),
  };
}

function boxContains(detection, point, imageW, imageH) {
  const box = detection.boundingBox;
  if (!box || !point) return false;
  const x = box.originX / imageW;
  const y = box.originY / imageH;
  const w = box.width / imageW;
  const h = box.height / imageH;
  const padX = w * 0.25;
  const padY = h * 0.25;
  return point.x >= x - padX && point.x <= x + w + padX && point.y >= y - padY && point.y <= y + h + padY;
}

function faceCenter(landmarks) {
  const n = landmarks[1] || landmarks[10];
  return n ? { x: n.x, y: n.y } : null;
}

function predictedCenter(track, time) {
  if (!track.center) return null;
  const dt = Math.min(0.08, Math.max(0, time - (track.time || time)));
  const vx = track.centerVel?.x || 0;
  const vy = track.centerVel?.y || 0;
  return { x: track.center.x + vx * dt, y: track.center.y + vy * dt };
}

function rememberVelocity(track, nextFace, nextCenter, time) {
  const dt = track.time == null ? 0 : time - track.time;
  if (dt > 1e-3 && track.face && track.center) {
    const vel = {};
    for (const id of FACE_IDS) {
      const before = track.face[id];
      const after = nextFace[id];
      if (!before || !after) continue;
      vel[id] = { x: (after.x - before.x) / dt, y: (after.y - before.y) / dt };
    }
    track.vel = vel;
    track.centerVel = {
      x: (nextCenter.x - track.center.x) / dt,
      y: (nextCenter.y - track.center.y) / dt,
    };
  }
  track.face = nextFace;
  track.center = nextCenter;
  track.time = time;
  track.seenAt = time;
}

function updateTracks(detections, time) {
  debugState.faces = detections.length;
  const pairs = [];
  for (const det of detections) {
    for (const track of tracks) {
      const center = predictedCenter(track, time) || track.center;
      if (!center) continue;
      pairs.push({
        det,
        track,
        d: Math.hypot(center.x - det.center.x, center.y - det.center.y),
      });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const usedDet = new Set();
  const usedTrack = new Set();
  for (const pair of pairs) {
    if (pair.d > TRACK_MATCH || usedDet.has(pair.det) || usedTrack.has(pair.track)) continue;
    if (pair.track.kind === "mesh" && pair.det.kind === "box") continue;
    if (pair.track.kind === "box" && pair.det.kind === "mesh") {
      pair.track.faceSmooth = new PointSmoother(FACE_IDS);
    }
    usedDet.add(pair.det);
    usedTrack.add(pair.track);
    const smoothed = pair.track.faceSmooth.smooth(pair.det.landmarks, time);
    pair.track.kind = pair.det.kind;
    pair.track.hits = (pair.track.hits || 0) + 1;
    rememberVelocity(pair.track, smoothed, pair.det.center, time);
  }
  for (const det of detections) {
    if (usedDet.has(det)) continue;
    const track = {
      id: nextTrackId++,
      center: det.center,
      face: null,
      vel: null,
      centerVel: { x: 0, y: 0 },
      time: null,
      seenAt: time,
      faceSmooth: new PointSmoother(FACE_IDS),
      kind: det.kind,
      hits: 1,
    };
    const smoothed = track.faceSmooth.smooth(det.landmarks, time);
    rememberVelocity(track, smoothed, det.center, time);
    tracks.push(track);
    usedTrack.add(track);
  }
  tracks = tracks.filter((track) => usedTrack.has(track) || time - track.seenAt < TRACK_GRACE);
  debugState.tracks = tracks.length;
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
  let w = Math.max(2, Math.round(rect.width * dpr));
  let h = Math.max(2, Math.round(rect.height * dpr));
  const maxSide = 1280;
  const longest = Math.max(w, h);
  if (longest > maxSide) {
    const scale = maxSide / longest;
    w = Math.max(2, Math.round(w * scale));
    h = Math.max(2, Math.round(h * scale));
  }
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    snow.resize(w, h);
  }
}

function render(now) {
  const dt = Math.min(0.05, (now - lastRender) / 1000);
  lastRender = now;
  resizeCanvas();
  const w = canvas.width;
  const h = canvas.height;
  fitCover(w, h);
  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, w, h);
  if (video.readyState >= 2 && video.videoWidth) {
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, cover.dx, cover.dy, cover.dw, cover.dh);
    ctx.restore();
    photoReady = true;
    photoBtn.disabled = false;
  }

  const nowSec = now / 1000;
  const people = [];
  for (const track of tracks) {
    if ((track.hits || 0) < 2) continue;
    const source = faceForRender(track, nowSec);
    if (!source) continue;
    const face = project(source);
    const cheekL = face[234];
    const cheekR = face[454];
    const depth = cheekL && cheekR ? Math.hypot(cheekR.x - cheekL.x, cheekR.y - cheekL.y) : 0;
    people.push({ face, depth });
  }
  people.sort((a, b) => a.depth - b.depth);
  let primary = null;
  for (const person of people) {
    const info = drawPerson(ctx, person.face);
    if (info && (!primary || person.depth > (primary.depth || 0))) {
      primary = { ...info, depth: person.depth };
    }
    if (showPoints) drawDebugPoints(person.face);
  }
  debugState.nose = primary?.nose || null;
  debugState.anchor = primary?.anchor || null;
  debugState.hat = primary?.hat || null;
  debugState.mustache = primary?.mustache || null;
  debugState.hairline = primary?.hairline || null;
  debugState.lip = primary?.lip || null;
  debugState.chin = primary?.chin || null;
  debugState.video = { w: video.videoWidth || 0, h: video.videoHeight || 0 };
  debugState.cover = { ...cover };
  debugState.usedPose = false;

  snow.update(dt);
  snow.draw(ctx);
  if (debug) drawFps();

  if (people.length || tracks.some((track) => (track.hits || 0) >= 1)) {
    sawPersonAt = now;
    emptySince = 0;
    if (engine) setStatus("");
  } else if (engine && !rebuilding && video.readyState >= 2) {
    if (!emptySince) emptySince = now;
    if (now - emptySince > 900) {
      setStatus("Ninguém na frente da câmera ainda. Entre no quadro.");
    }
  }

  fpsFrames += 1;
  if (now - fpsStamp > 500) {
    debugState.fps = Math.round((fpsFrames * 1000) / (now - fpsStamp));
    fpsFrames = 0;
    fpsStamp = now;
  }
}

function faceForRender(track, time) {
  if (!track.face) return null;
  const dt = Math.min(0.05, Math.max(0, time - (track.time || time)));
  if (dt < 0.001 || !track.vel) return track.face;
  const out = {};
  for (const key of Object.keys(track.face)) {
    const point = track.face[key];
    const velocity = track.vel[key];
    out[key] = velocity
      ? { ...point, x: point.x + velocity.x * dt, y: point.y + velocity.y * dt }
      : point;
  }
  return out;
}

function drawDebugPoints(face) {
  ctx.save();
  ctx.fillStyle = "rgba(0, 220, 255, 0.9)";
  for (const key of Object.keys(face)) {
    const point = face[key];
    ctx.fillRect(point.x - 1.5, point.y - 1.5, 3, 3);
  }
  ctx.restore();
}

function drawFps() {
  const label = `${debugState.fps} fps · detecção ${Math.round(debugState.detectMs)} ms · ${debugState.faces} rostos`;
  ctx.save();
  ctx.font = "600 16px Outfit, Segoe UI, sans-serif";
  const width = ctx.measureText(label).width + 20;
  ctx.fillStyle = "rgba(12, 6, 8, 0.72)";
  ctx.fillRect(canvas.width - width - 16, 14, width, 32);
  ctx.fillStyle = "#fff6ea";
  ctx.textBaseline = "middle";
  ctx.fillText(label, canvas.width - width - 6, 30);
  ctx.restore();
}

function loop(now) {
  render(now);
  if (running) requestAnimationFrame(loop);
}

let detectQueued = false;
function scheduleDetect() {
  if (!running || detectQueued || framePending || !workerReady || video.readyState < 2) {
    if (running) setTimeout(scheduleDetect, 20);
    return;
  }
  detectQueued = true;
  const scale = Math.min(1, DETECT_MAX_WIDTH / video.videoWidth);
  const width = Math.max(2, Math.round(video.videoWidth * scale));
  const height = Math.max(2, Math.round(video.videoHeight * scale));
  createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: "low" })
    .then((bitmap) => {
      detectQueued = false;
      if (!running || !workerReady) {
        bitmap.close();
        return;
      }
      framePending = true;
      boxTick += 1;
      worker.postMessage({ type: "frame", bitmap, withBoxes: boxTick % 2 === 0 }, [bitmap]);
    })
    .catch((err) => {
      detectQueued = false;
      framePending = false;
      console.warn(err);
      if (running) setTimeout(scheduleDetect, 40);
    });
}

function stopCamera() {
  running = false;
  photoReady = false;
  photoBtn.disabled = true;
  tracks = [];
  lastMediaTime = -1;
  emptySince = 0;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  video.srcObject = null;
  setStatus("");
  live.hidden = true;
  intro.hidden = false;
}

async function startCamera() {
  if (starting || running) return;
  starting = true;
  clearError();
  startBtn.disabled = true;
  const previousLabel = startBtn.textContent;
  startBtn.textContent = "Abrindo a câmera…";
  try {
    stream = await openCamera();
    video.srcObject = stream;
    await video.play();
    intro.hidden = true;
    live.hidden = false;
    if (video.videoWidth) {
      stage.style.setProperty("--ar", String(video.videoWidth / video.videoHeight));
    }
    resizeCanvas();
    setStatus("Aquecendo as renas…");
    running = true;
    lastRender = performance.now();
    requestAnimationFrame(loop);
    scheduleDetect();
    try {
      await loadModels();
    } catch {
      setStatus("Não conseguimos carregar o efeito de Natal. Confira a conexão e atualize a página.");
    }
    if (engine) setStatus("");
  } catch (err) {
    console.warn(err);
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    running = false;
    live.hidden = true;
    intro.hidden = false;
    showError(cameraMessage(err));
  } finally {
    starting = false;
    startBtn.disabled = false;
    startBtn.textContent = previousLabel;
  }
}

function takePhoto() {
  if (!photoReady || live.hidden) return;
  const stamp = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const name = `papai-noel-${stamp.getFullYear()}-${p(stamp.getMonth() + 1)}-${p(stamp.getDate())}-${p(stamp.getHours())}${p(stamp.getMinutes())}${p(stamp.getSeconds())}.png`;
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  flash.classList.remove("go");
  void flash.offsetWidth;
  flash.classList.add("go");
  toast.hidden = false;
  toast.textContent = "Foto baixada.";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

startBtn.addEventListener("click", () => {
  startCamera();
});
photoBtn.addEventListener("click", takePhoto);
stopBtn.addEventListener("click", stopCamera);
video.addEventListener("loadedmetadata", () => {
  if (video.videoWidth) {
    stage.style.setProperty("--ar", String(video.videoWidth / video.videoHeight));
  }
  resizeCanvas();
});
document.addEventListener("keydown", (event) => {
  if (event.code === "Space" && event.target === document.body && !live.hidden) {
    event.preventDefault();
    takePhoto();
  }
});
window.addEventListener("resize", resizeCanvas);
new ResizeObserver(() => resizeCanvas()).observe(stage);

loadModels();
loadLook().catch(() => {
  setModelNote("Não conseguimos carregar as texturas do Papai Noel. Atualize a página.");
});
