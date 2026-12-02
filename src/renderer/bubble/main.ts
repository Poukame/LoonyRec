import { drawFrame } from './compositor';
import { createSegmenter, type Segmenter } from './segmenter';
import { createWebcamRecorder } from './webcam-recorder';

const WHEEL_STEP = 20;
const FPS_LOG_MS = 5000;

const api = window.myloom.bubble;
const disc = document.getElementById('disc') as HTMLDivElement;
const handle = document.getElementById('handle') as HTMLDivElement;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const video = document.getElementById('source') as HTMLVideoElement;
const ctx = canvas.getContext('2d', { alpha: false });
if (!ctx) throw new Error('contexte 2D indisponible');

// --- Caméra -------------------------------------------------------------
let stream: MediaStream | null = null;
let generation = 0; // invalide les ouvertures de caméra devenues obsolètes
let blurOn = false;

function stopCamera(): void {
  generation++;
  stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  stream = null;
  video.srcObject = null;
}

async function startCamera(deviceId: string): Promise<void> {
  stopCamera();
  const gen = generation;
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    if (gen !== generation) { s.getTracks().forEach((t) => t.stop()); return; }
    stream = s;
    const track = s.getVideoTracks()[0];
    track.onended = () => {
      if (gen !== generation) return;
      console.warn('[bubble] piste caméra terminée');
      api.cameraLost();
    };
    video.srcObject = s;
    await video.play();
    console.info('[bubble] caméra ouverte :', track.getSettings().width, '×', track.getSettings().height);
    video.requestVideoFrameCallback(onFrame);
  } catch (e) {
    if (gen !== generation) return;
    console.error('[bubble] getUserMedia :', e);
    api.cameraLost();
  }
}

// --- Segmentation + rendu -----------------------------------------------
let segmenter: Segmenter | null = null;
let segmenterLoading = false;

function ensureSegmenter(): void {
  if (segmenter || segmenterLoading) return;
  segmenterLoading = true;
  const base = new URL('../mediapipe', location.href).href;
  createSegmenter(base, `${base}/selfie_segmenter.tflite`).then(
    (s) => { segmenter = s; console.info('[bubble] segmentation prête'); },
    (e: unknown) => { segmenterLoading = false; console.error('[bubble] segmentation indisponible :', e); }
  );
}

let frames = 0;
let segMs = 0;
let drawMs = 0;
let windowStart = performance.now();

function onFrame(): void {
  if (!stream) return;
  const t0 = performance.now();
  const mask = blurOn && segmenter ? segmenter.segment(video, t0) : null;
  const t1 = performance.now();
  drawFrame(ctx!, video, mask, blurOn);
  frames++;
  segMs += t1 - t0;
  drawMs += performance.now() - t1;
  if (t1 - windowStart >= FPS_LOG_MS) {
    const fps = (frames * 1000) / (t1 - windowStart);
    console.info(`[bubble] ${fps.toFixed(1)} i/s, flou ${blurOn ? 'activé' : 'désactivé'}, segmentation ${(segMs / frames).toFixed(1)} ms + composition ${(drawMs / frames).toFixed(1)} ms par image`);
    frames = 0;
    segMs = 0;
    drawMs = 0;
    windowStart = t1;
  }
  video.requestVideoFrameCallback(onFrame);
}

api.onSetCamera((id) => {
  if (id === null) stopCamera();
  else if (!stream || stream.getVideoTracks()[0]?.getSettings().deviceId !== id) void startCamera(id);
});
api.onSetBlur((on) => {
  blurOn = on;
  if (on) ensureSegmenter();
});

// --- Enregistrement webcam ----------------------------------------------
const recorder = createWebcamRecorder(canvas, (index, data) => api.sendChunk(index, data));
api.onStartSegment(async (index) => {
  if (!stream) throw new Error('caméra inactive');
  return recorder.start(index);
});
api.onStopSegment(() => recorder.stop());

// --- Déplacement / redimensionnement -------------------------------------
disc.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target === handle) return;
  disc.setPointerCapture(e.pointerId);
  disc.classList.add('dragging');
  api.dragStart(e.clientX, e.clientY);
});
const endDrag = (): void => {
  if (!disc.classList.contains('dragging')) return;
  disc.classList.remove('dragging');
  api.dragEnd();
};
disc.addEventListener('pointerup', endDrag);
disc.addEventListener('pointercancel', endDrag);
disc.addEventListener('lostpointercapture', endDrag);
window.addEventListener('blur', endDrag);

let last: { x: number; y: number } | null = null;
handle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.stopPropagation();
  handle.setPointerCapture(e.pointerId);
  handle.classList.add('active');
  last = { x: e.screenX, y: e.screenY };
});
handle.addEventListener('pointermove', (e) => {
  if (!last) return;
  // Le redimensionnement est centré : la poignée suit le curseur si la taille varie du double.
  const delta = e.screenX - last.x + e.screenY - last.y;
  if (delta === 0) return;
  last = { x: e.screenX, y: e.screenY };
  api.resize(delta);
});
const endResize = (): void => { last = null; handle.classList.remove('active'); };
handle.addEventListener('pointerup', endResize);
handle.addEventListener('lostpointercapture', endResize);

window.addEventListener('wheel', (e) => {
  if (e.deltaY === 0) return;
  api.resize(e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP);
}, { passive: true });
