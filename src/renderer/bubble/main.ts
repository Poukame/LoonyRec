import { createCamera } from './camera';
import { drawFrame } from './compositor';
import { createGlCompositor } from './gl-compositor';
import { createFrameLoop } from './frame-loop';
import { loadWithRetry } from './load-retry';
import { createSegmenter, type Segmenter } from './segmenter';
import { createWebcamRecorder } from './webcam-recorder';
import { initI18n } from '../i18n';

initI18n();

const WHEEL_STEP = 20;
const FPS_LOG_MS = 5000;

const api = window.myloom.bubble;
const disc = document.getElementById('disc') as HTMLDivElement;
const handle = document.getElementById('handle') as HTMLDivElement;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const video = document.getElementById('source') as HTMLVideoElement;
// Composition WebGL (flou de qualité « visio ») ; repli sur le rendu 2D si WebGL2 est indisponible.
const glc = createGlCompositor(canvas);
const ctx = glc ? null : canvas.getContext('2d', { alpha: false });
if (!glc && !ctx) throw new Error('aucun contexte de rendu disponible');
console.info(`[bubble] composition ${glc ? 'WebGL2' : '2D (repli)'}`);
const render = (mask: Float32Array | null): void => {
  if (glc) glc.draw(video, mask, blurOn, blurStrength);
  else drawFrame(ctx!, video, mask, blurOn, blurStrength);
};
const blank = (): void => {
  if (glc) { glc.clear(); return; }
  ctx!.fillStyle = '#000';
  ctx!.fillRect(0, 0, canvas.width, canvas.height);
};

// --- Caméra -------------------------------------------------------------
let blurOn = false;
let blurStrength = 50;

// Caméra perdue : libérée (boucle arrêtée, image effacée) et signalée au main, qui masque la bulle ;
// un nouveau choix de la même caméra la rouvre. La bulle n'est réaffichée qu'une fois la caméra prête.
const camera = createCamera({
  open: (deviceId) => navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  }),
  async attach(s) {
    video.srcObject = s as MediaStream;
    await video.play();
    const st = s.getVideoTracks()[0]?.getSettings() as MediaTrackSettings | undefined;
    console.info('[bubble] caméra ouverte :', st?.width, '×', st?.height);
    loop.start();
  },
  detach() {
    loop.stop();
    video.srcObject = null;
    blank();
  },
  ready: (deviceId) => api.cameraReady(deviceId),
  lost: () => api.cameraLost(),
});

// --- Segmentation + rendu -----------------------------------------------
const SEGMENTER_ATTEMPTS = 3;
const SEGMENTER_RETRY_MS = 5000;
const ERROR_LOG_EVERY = 300; // ≈ 10 s à 30 i/s : pas de déluge de journaux

let segmenter: Segmenter | null = null;
let segmenterLoading = false;

function ensureSegmenter(): void {
  if (segmenter || segmenterLoading) return;
  segmenterLoading = true;
  const base = new URL('../mediapipe', location.href).href;
  loadWithRetry(
    () => createSegmenter(base, `${base}/selfie_segmenter.tflite`),
    { attempts: SEGMENTER_ATTEMPTS, delayMs: SEGMENTER_RETRY_MS },
    (e, attempt, willRetry) => console.error(
      `[bubble] chargement de la segmentation, tentative ${attempt}/${SEGMENTER_ATTEMPTS} échouée${willRetry ? `, nouvel essai dans ${SEGMENTER_RETRY_MS / 1000} s` : ', flou de toute l\'image'} :`, e
    )
  ).then(
    (s) => { segmenter = s; segmenterLoading = false; console.info('[bubble] segmentation prête'); },
    () => { segmenterLoading = false; } // une prochaine activation du flou retentera
  );
}

let frames = 0;
let segMs = 0;
let drawMs = 0;
let windowStart = performance.now();
let segErrors = 0;
let frameErrors = 0;

function segment(ts: number): Float32Array | null {
  if (!blurOn || !segmenter) return null;
  try {
    return segmenter.segment(video, ts);
  } catch (e) {
    // Repli : sans masque, drawFrame floute toute l'image.
    if (segErrors++ % ERROR_LOG_EVERY === 0) console.error(`[bubble] segmentation en échec (${segErrors}×), flou de toute l'image :`, e);
    return null;
  }
}

function renderFrame(): void {
  const t0 = performance.now();
  const mask = segment(t0);
  const t1 = performance.now();
  render(mask);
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
}

const loop = createFrameLoop(video, renderFrame, (e) => {
  if (frameErrors++ % ERROR_LOG_EVERY === 0) console.error(`[bubble] erreur de rendu (${frameErrors}×) :`, e);
});

api.onSetCamera((id) => camera.set(id));
api.onSetBlurStrength((s) => {
  if (typeof s === 'number' && Number.isFinite(s)) blurStrength = Math.min(100, Math.max(0, s));
});
api.onSetConcealed((on) => {
  disc.classList.toggle('concealed', on);
  if (on) endDrag();
});
api.onSetBlur((on) => {
  blurOn = on;
  if (on) ensureSegmenter();
});

// --- Enregistrement webcam ----------------------------------------------
const recorder = createWebcamRecorder(canvas, (index, data) => api.sendChunk(index, data));
api.onStartSegment(async (index) => {
  if (!camera.isLive()) throw new Error('caméra inactive');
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
