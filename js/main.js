import { FACE_IDS, POSE_IDS, drawPerson, loadLook } from "./santa.js";
import { PointSmoother } from "./euro.js";
import { Snow } from "./snow.js";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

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
let sceneLight = 0.62;
let lightTick = 0;
const snow = new Snow(window.matchMedia("(prefers-reduced-motion: reduce)").matches);

let visionApi = null;
let engine = null;
let modelsPromise = null;
let rebuilding = false;
let stream = null;
let running = false;
let starting = false;
let tracks = [];
let nextTrackId = 1;
let faceClock = -1;
let poseClock = -1;
let poseTick = 0;
let lastPoseResult = null;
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

function bump(clock, now) {
  const ts = Math.max(Math.round(now), clock + 1);
  return ts;
}

async function loadVision() {
  if (!visionApi) {
    try {
      visionApi = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm");
    } catch {
      throw new Error("cdn");
    }
  }
  return visionApi;
}

async function buildEngine(delegate) {
  const { FilesetResolver, FaceLandmarker, PoseLandmarker } = await loadVision();
  const vision = await FilesetResolver.forVisionTasks(WASM);
  const face = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: FACE_MODEL, delegate },
    runningMode: "VIDEO",
    numFaces: 3,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
    minFaceDetectionConfidence: 0.35,
    minFacePresenceConfidence: 0.35,
    minTrackingConfidence: 0.35,
  });
  const pose = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: POSE_MODEL, delegate },
    runningMode: "VIDEO",
    numPoses: 3,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  return { face, pose, delegate };
}

function loadModels() {
  if (!modelsPromise) {
    modelsPromise = (async () => {
      setModelNote("Carregando o efeito…");
      try {
        engine = await Promise.race([
          buildEngine("GPU"),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error("GPU demorou demais")), 12000);
          }),
        ]);
      } catch (err) {
        console.warn("GPU indisponível, usando CPU.", err);
        engine = await buildEngine("CPU");
      }
      debugState.delegate = engine.delegate;
      debugState.ready = true;
      setModelNote("Tudo pronto. Pode ligar a câmera.");
      return engine;
    })().catch((err) => {
      modelsPromise = null;
      debugState.ready = false;
      setModelNote("Não conseguimos carregar o efeito. Confira a internet e atualize a página.");
      throw err;
    });
  }
  return modelsPromise;
}

async function fallbackToCpu() {
  if (rebuilding || !engine || engine.delegate === "CPU") return;
  rebuilding = true;
  setStatus("Ajustando o efeito para este aparelho…");
  try {
    engine.face.close?.();
    engine.pose.close?.();
    faceClock = -1;
    poseClock = -1;
    engine = await buildEngine("CPU");
    debugState.delegate = "CPU";
  } finally {
    rebuilding = false;
  }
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

function sampleLight(face) {
  lightTick += 1;
  if (lightTick % 8 !== 0 || !face) return;
  const cheek = face[234] || face[454];
  if (!cheek) return;
  const x = Math.max(0, Math.min(canvas.width - 2, Math.round(cheek.x)));
  const y = Math.max(0, Math.min(canvas.height - 2, Math.round(cheek.y)));
  try {
    const pixel = ctx.getImageData(x, y, 1, 1).data;
    const lum = (pixel[0] + pixel[1] + pixel[2]) / (3 * 255);
    sceneLight = sceneLight * 0.65 + lum * 0.35;
  } catch {
    /* keep the previous exposure */
  }
}

function faceCenter(landmarks) {
  const n = landmarks[1] || landmarks[10];
  return n ? { x: n.x, y: n.y } : null;
}

function matchPose(landmarks, poses, used) {
  const center = faceCenter(landmarks);
  if (!center || !poses?.length) return null;
  const cheekL = landmarks[234];
  const cheekR = landmarks[454];
  const faceW = cheekL && cheekR ? Math.hypot(cheekR.x - cheekL.x, cheekR.y - cheekL.y) : 0.12;
  const limit = Math.max(0.07, faceW * 0.9);
  let best = null;
  let bestD = limit;
  for (const pose of poses) {
    if (!pose || used.has(pose)) continue;
    const nose = pose[0];
    if (!nose) continue;
    const d = Math.hypot(nose.x - center.x, nose.y - center.y);
    if (d < bestD) {
      best = pose;
      bestD = d;
    }
  }
  return best;
}

function updateTracks(faceResult, poseResult, time) {
  const faces = faceResult?.faceLandmarks || [];
  const poses = poseResult?.landmarks || poseResult?.poseLandmarks || [];
  debugState.faces = faces.length;
  debugState.poses = poses.length;

  const detections = faces
    .map((landmarks) => ({ landmarks, center: faceCenter(landmarks) }))
    .filter((d) => d.center);

  const pairs = [];
  for (const det of detections) {
    for (const track of tracks) {
      pairs.push({
        det,
        track,
        d: Math.hypot(track.center.x - det.center.x, track.center.y - det.center.y),
      });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const usedDet = new Set();
  const usedTrack = new Set();
  for (const pair of pairs) {
    if (pair.d > 0.2 || usedDet.has(pair.det) || usedTrack.has(pair.track)) continue;
    usedDet.add(pair.det);
    usedTrack.add(pair.track);
    applyDetection(pair.track, pair.det, poses, time);
  }
  for (const det of detections) {
    if (usedDet.has(det)) continue;
    const track = {
      id: nextTrackId++,
      center: det.center,
      miss: 0,
      poseMiss: 0,
      face: null,
      pose: null,
      faceSmooth: new PointSmoother(FACE_IDS),
      poseSmooth: new PointSmoother(POSE_IDS),
    };
    tracks.push(track);
    usedTrack.add(track);
    applyDetection(track, det, poses, time);
  }
  for (const track of tracks) {
    if (!usedTrack.has(track)) track.miss += 1;
  }
  tracks = tracks.filter((track) => track.miss < 8);
  debugState.tracks = tracks.length;
}

function applyDetection(track, det, poses, time) {
  track.miss = 0;
  track.center = det.center;
  track._det = det;
  track.face = track.faceSmooth.smooth(det.landmarks, time);
  const used = applyDetection.used || (applyDetection.used = new Set());
  const pose = matchPose(det.landmarks, poses, used);
  if (pose) {
    used.add(pose);
    track.pose = track.poseSmooth.smooth(pose, time);
    track.poseMiss = 0;
  } else {
    track.poseMiss += 1;
    if (track.poseMiss > 10) track.pose = null;
  }
}

function beginPoseAssignment() {
  applyDetection.used = new Set();
}

const detectCanvas = document.createElement("canvas");
const detectCtx = detectCanvas.getContext("2d", { alpha: false });

function detectionSource() {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return video;
  const scale = Math.min(1, 640 / vw);
  const dw = Math.max(2, Math.round(vw * scale));
  const dh = Math.max(2, Math.round(vh * scale));
  if (detectCanvas.width !== dw || detectCanvas.height !== dh) {
    detectCanvas.width = dw;
    detectCanvas.height = dh;
  }
  detectCtx.drawImage(video, 0, 0, dw, dh);
  return detectCanvas;
}

function runDetect(now) {
  const media = video.currentTime || 0;
  const mediaMoved = media !== lastMediaTime;
  const stale = now - lastDetectAt > 70;
  if (!mediaMoved && !stale) return;
  lastMediaTime = media;
  lastDetectAt = now;
  const started = performance.now();
  const source = detectionSource();
  faceClock = bump(faceClock, now);
  const faces = engine.face.detectForVideo(source, faceClock);
  poseTick += 1;
  if (poseTick % 3 === 0 || !lastPoseResult) {
    poseClock = bump(poseClock, now);
    lastPoseResult = engine.pose.detectForVideo(source, poseClock);
  }
  beginPoseAssignment();
  updateTracks(faces, lastPoseResult, now / 1000);
  debugState.detectMs = performance.now() - started;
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

  const bounds = { w, h, light: sceneLight };
  const people = [];
  for (const track of tracks) {
    if (!track.face) continue;
    const face = project(track.face);
    const pose = track.pose ? project(track.pose) : null;
    const cheekL = face[234];
    const cheekR = face[454];
    const depth = cheekL && cheekR ? Math.hypot(cheekR.x - cheekL.x, cheekR.y - cheekL.y) : 0;
    people.push({ face, pose, depth });
  }
  if (people.length) sampleLight(people[people.length - 1].face);
  people.sort((a, b) => a.depth - b.depth);
  let primary = null;
  for (const person of people) {
    const info = drawPerson(ctx, person.face, person.pose, bounds);
    if (info && (!primary || person.depth > (primary.depth || 0))) {
      primary = { ...info, depth: person.depth };
    }
    if (showPoints) drawDebugPoints(person.face, person.pose);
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
  debugState.usedPose = Boolean(primary?.usedPose);

  snow.update(dt);
  snow.draw(ctx);

  if (people.length) {
    sawPersonAt = now;
    emptySince = 0;
    if (engine) setStatus("");
  } else if (engine && !rebuilding && video.readyState >= 2) {
    if (!emptySince) emptySince = now;
    if (now - emptySince > 900) {
      setStatus("Ninguém na frente da câmera ainda. Entre no quadro, com o rosto e os ombros à vista.");
    }
  }

  fpsFrames += 1;
  if (now - fpsStamp > 500) {
    debugState.fps = Math.round((fpsFrames * 1000) / (now - fpsStamp));
    fpsFrames = 0;
    fpsStamp = now;
  }
}

function drawDebugPoints(face, pose) {
  ctx.save();
  ctx.fillStyle = "rgba(0, 220, 255, 0.9)";
  for (const key of Object.keys(face)) {
    const p = face[key];
    ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
  }
  if (pose) {
    ctx.fillStyle = "rgba(255, 220, 0, 0.95)";
    for (const key of Object.keys(pose)) {
      const p = pose[key];
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

async function frame(now) {
  if (!running) return;
  if (engine && !rebuilding && video.readyState >= 2) {
    try {
      runDetect(now);
    } catch (err) {
      console.warn(err);
      if (engine.delegate === "GPU") await fallbackToCpu();
    }
  }
  render(now);
}

function loop(now) {
  frame(now).finally(() => {
    if (running) requestAnimationFrame(loop);
  });
}

function stopCamera() {
  running = false;
  photoReady = false;
  photoBtn.disabled = true;
  tracks = [];
  lastPoseResult = null;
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
