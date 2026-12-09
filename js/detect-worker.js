const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const DETECTOR_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

let face = null;
let boxes = null;
let ready = false;
const scratch = new OffscreenCanvas(32, 32);
const scratchCtx = scratch.getContext("2d", { alpha: false });
const small = new OffscreenCanvas(32, 32);
const smallCtx = small.getContext("2d", { alpha: false });
const crop = new OffscreenCanvas(224, 224);
const cropCtx = crop.getContext("2d", { alpha: false });

async function boot(delegate, skipDetector) {
  const { FilesetResolver, FaceLandmarker, FaceDetector } = await import(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm"
  );
  const vision = await FilesetResolver.forVisionTasks(WASM, true);
  face = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: FACE_MODEL, delegate },
    runningMode: "IMAGE",
    numFaces: 6,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
    minFaceDetectionConfidence: 0.2,
    minFacePresenceConfidence: 0.2,
    minTrackingConfidence: 0.2,
  });
  try {
    if (skipDetector) throw new Error("skip");
    const loader = await fetch(`${WASM}/vision_wasm_module_internal.js`);
    const blob = new Blob([await loader.text()], { type: "text/javascript" });
    const href = URL.createObjectURL(blob);
    await import(href);
    URL.revokeObjectURL(href);
    boxes = await FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: DETECTOR_MODEL, delegate },
      runningMode: "IMAGE",
      minDetectionConfidence: 0.15,
    });
  } catch (err) {
    boxes = null;
    console.warn(err);
  }
  ready = true;
  self.postMessage({ type: "ready", delegate });
}

function suppressOverlaps(boxes, imageW, imageH) {
  const sorted = [...boxes].sort(
    (a, b) => a.boundingBox.width * a.boundingBox.height - b.boundingBox.width * b.boundingBox.height,
  );
  const kept = [];
  for (const box of sorted) {
    const area = box.boundingBox.width * box.boundingBox.height;
    const cx = box.boundingBox.originX + box.boundingBox.width / 2;
    const cy = box.boundingBox.originY + box.boundingBox.height / 2;
    const duplicate = kept.some((other) => {
      const overlap = boxIou(box.boundingBox, other.boundingBox);
      const otherArea = other.boundingBox.width * other.boundingBox.height;
      const smaller = Math.min(area, otherArea);
      const inter = (overlap * (area + otherArea)) / (1 + overlap);
      const ox = other.boundingBox.originX + other.boundingBox.width / 2;
      const oy = other.boundingBox.originY + other.boundingBox.height / 2;
      const near = Math.hypot((cx - ox) / imageW, (cy - oy) / imageH) < 0.1;
      return near || (smaller > 0 && (overlap > 0.3 || inter / smaller > 0.55));
    });
    if (!duplicate) kept.push(box);
  }
  return kept;
}

function boxIou(a, b) {
  const x1 = Math.max(a.originX, b.originX);
  const y1 = Math.max(a.originY, b.originY);
  const x2 = Math.min(a.originX + a.width, b.originX + b.width);
  const y2 = Math.min(a.originY + a.height, b.originY + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function clampRegion(x, y, w, h, imgW, imgH) {
  const x0 = Math.max(0, Math.min(imgW - 2, x));
  const y0 = Math.max(0, Math.min(imgH - 2, y));
  const x1 = Math.max(x0 + 2, Math.min(imgW, x + w));
  const y1 = Math.max(y0 + 2, Math.min(imgH, y + h));
  return [x0, y0, x1 - x0, y1 - y0];
}

function landmarksInRegion(region) {
  const [x, y, w, h] = region;
  cropCtx.drawImage(scratch, x, y, w, h, 0, 0, crop.width, crop.height);
  const result = face.detect(crop);
  const points = result.faceLandmarks && result.faceLandmarks[0];
  if (!points || points.length < 100) return null;
  return points.map((point) => ({
    x: (x + point.x * w) / scratch.width,
    y: (y + point.y * h) / scratch.height,
    z: point.z || 0,
  }));
}

self.onmessage = async (event) => {
  const data = event.data;
  if (data.type === "init") {
    try {
      await boot(data.delegate || "GPU", data.skipDetector);
    } catch (err) {
      self.postMessage({
        type: "error",
        message: String(err && err.message ? err.message : err),
        stack: String(err && err.stack ? err.stack : ""),
      });
    }
    return;
  }
  if (data.type !== "frame" || !ready) {
    data.bitmap?.close?.();
    return;
  }
  const bitmap = data.bitmap;
  try {
    if (scratch.width !== bitmap.width || scratch.height !== bitmap.height) {
      scratch.width = bitmap.width;
      scratch.height = bitmap.height;
    }
    scratchCtx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const started = performance.now();
    const detectScale = Math.min(1, 960 / scratch.width);
    const detectW = Math.max(2, Math.round(scratch.width * detectScale));
    const detectH = Math.max(2, Math.round(scratch.height * detectScale));
    if (small.width !== detectW || small.height !== detectH) {
      small.width = detectW;
      small.height = detectH;
    }
    smallCtx.drawImage(scratch, 0, 0, detectW, detectH);
    const scaleX = scratch.width / detectW;
    const scaleY = scratch.height / detectH;
    const plainBoxes = [];
    if (boxes) {
      const found = boxes.detect(small);
      for (const detection of found.detections || []) {
        const box = detection.boundingBox || {};
        plainBoxes.push({
          boundingBox: {
            originX: (box.originX || 0) * scaleX,
            originY: (box.originY || 0) * scaleY,
            width: (box.width || 0) * scaleX,
            height: (box.height || 0) * scaleY,
          },
          keypoints: (detection.keypoints || []).map((point) => ({
            x: point.x > 1.5 ? (point.x * scaleX) / scratch.width : point.x,
            y: point.y > 1.5 ? (point.y * scaleY) / scratch.height : point.y,
          })),
        });
      }
    }
    const faces = [];
    const uniqueBoxes = suppressOverlaps(plainBoxes, scratch.width, scratch.height).slice(0, 6);
    if (uniqueBoxes.length) {
      const chosen = uniqueBoxes;
      const found = [];
      for (const detection of chosen) {
        const box = detection.boundingBox;
        const padX = box.width * 0.28;
        const padTop = box.height * 0.35;
        const region = clampRegion(
          box.originX - padX,
          box.originY - padTop,
          box.width + padX * 2,
          box.height + padTop * 0.15,
          scratch.width,
          scratch.height,
        );
        let landmarks = landmarksInRegion(region);
        if (!landmarks) {
          const upper = clampRegion(
            box.originX - padX,
            box.originY - box.height * 0.15,
            box.width + padX * 2,
            box.height * 0.72,
            scratch.width,
            scratch.height,
          );
          landmarks = landmarksInRegion(upper);
        }
        if (landmarks) found.push(landmarks);
      }
      for (const points of found) {
        const nose = points[1] || points[10];
        if (!nose) continue;
        const samePerson = faces.some((other) => {
          const otherNose = other[1] || other[10];
          return otherNose && Math.hypot(otherNose.x - nose.x, otherNose.y - nose.y) < 0.08;
        });
        if (!samePerson) faces.push(points);
      }
    } else {
      const result = face.detect(small);
      for (const points of result.faceLandmarks || []) {
        faces.push(points.map((point) => ({ x: point.x, y: point.y, z: point.z || 0 })));
      }
    }
    self.postMessage({
      type: "faces",
      faces,
      boxes: [],
      meshCount: faces.length,
      boxCount: plainBoxes.length,
      boxDebug: plainBoxes.map((detection) => {
        const box = detection.boundingBox;
        return {
          x: Math.round((box.originX / scratch.width) * 100),
          y: Math.round((box.originY / scratch.height) * 100),
          w: Math.round((box.width / scratch.width) * 100),
          h: Math.round((box.height / scratch.height) * 100),
        };
      }),
      faceDebug: faces.map((points) => {
        const nose = points[1] || points[10];
        return nose ? { x: Math.round(nose.x * 100), y: Math.round(nose.y * 100) } : null;
      }),
      ms: performance.now() - started,
      width: scratch.width,
      height: scratch.height,
    });
  } catch (err) {
    bitmap.close?.();
    self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
  }
};
