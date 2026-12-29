import { createCamera } from './camera';
import { applyFormat, videoConstraints, type FormatTrack } from './camera-format';
import { drawFrame } from './compositor';
import { createGlCompositor } from './gl-compositor';
import { createFrameLoop } from './frame-loop';
import { loadWithRetry } from './load-retry';
import { createSegmenter, type Segmenter, type SegmenterKind } from './segmenter';
import { isBlurQuality, type BlurQuality } from '../../shared/blur';
import { createWebcamRecorder } from './webcam-recorder';
import { shapePath } from './shape';
import { parseBubbleLook, type BubbleLook } from '../../shared/bubble-look';
import { initI18n } from '../i18n';

initI18n();

const WHEEL_STEP = 20;
const FPS_LOG_MS = 5000;

const api = window.myloom.bubble;
const disc = document.getElementById('disc') as HTMLDivElement;
const handle = document.getElementById('handle') as HTMLDivElement;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const video = document.getElementById('source') as HTMLVideoElement;
const recordCanvas = document.getElementById('record') as HTMLCanvasElement;
const recordCtx = recordCanvas.getContext('2d', { alpha: false });
const ring = document.getElementById('ring') as unknown as SVGSVGElement;
const ringPath = ring.querySelector('path') as SVGPathElement;
// Composition WebGL (flou de qualité « visio ») ; repli sur le rendu 2D si WebGL2 est indisponible.
const glc = createGlCompositor(canvas);
const ctx = glc ? null : canvas.getContext('2d', { alpha: false });
if (!glc && !ctx) throw new Error('aucun contexte de rendu disponible');
console.info(`[bubble] composition ${glc ? 'WebGL2' : '2D (repli)'}`);
if (!glc) console.warn('[bubble] sans WebGL2, la forme Détouré affiche l\'image complète');
/** Forme détourée active (et possible : il faut WebGL2). */
const cutoutOn = (): boolean => look.shape === 'cutout' && glc !== null;
const render = (mask: Float32Array | null): void => {
  if (!glc) { drawFrame(ctx!, video, mask, blurOn, blurStrength); return; }
  glc.draw(video, mask, blurOn, blurStrength);
  if (!cutoutOn()) return;
  // Le fichier webcam reçoit l'image complète (un MP4 n'a pas de transparence), copiée avant
  // que le canvas visible ne soit redessiné en détouré dans la même image.
  recordCtx?.drawImage(canvas, 0, 0, recordCanvas.width, recordCanvas.height);
  glc.cutout(); // sans masque encore (modèle en chargement) : l'image complète reste affichée
};
const blank = (): void => {
  if (glc) { glc.clear(); return; }
  ctx!.fillStyle = '#000';
  ctx!.fillRect(0, 0, canvas.width, canvas.height);
};

// --- Caméra -------------------------------------------------------------
let blurOn = false;
let blurStrength = 50;

// 1080p en mode Webcam seule, si la caméra le peut ; 720p sinon. Le canvas (donc le fichier) suit.
let fullHd = false;
let track: FormatTrack | null = null;
let formatting: Promise<void> = Promise.resolve();
/** Une seule bascule à la fois ; la dernière demande l'emporte. */
function updateFormat(): Promise<void> {
  formatting = formatting.then(async () => {
    const t = track;
    if (!t) return;
    const size = await applyFormat(t, fullHd);
    if (t !== track) return;
    for (const c of [canvas, recordCanvas]) {
      if (c.width === size.width && c.height === size.height) continue;
      c.width = size.width;
      c.height = size.height;
    }
    const st = t.getSettings();
    console.info(`[bubble] caméra ${st.width} × ${st.height} à ${Math.round(st.frameRate ?? 0)} i/s, image ${size.width} × ${size.height}`);
  }).catch((e: unknown) => console.error('[bubble] changement de résolution impossible, format gardé :', e));
  return formatting;
}

// Caméra perdue : libérée (boucle arrêtée, image effacée) et signalée au main, qui masque la bulle ;
// un nouveau choix de la même caméra la rouvre. La bulle n'est réaffichée qu'une fois la caméra prête.
const camera = createCamera({
  open: (deviceId) => navigator.mediaDevices.getUserMedia({
    audio: false,
    video: videoConstraints(deviceId, fullHd),
  }),
  async attach(s) {
    video.srcObject = s as MediaStream;
    await video.play();
    track = (s as MediaStream).getVideoTracks()[0] ?? null;
    await updateFormat();
    if (video.srcObject !== (s as MediaStream)) return; // caméra changée entre-temps
    loop.start();
  },
  detach() {
    loop.stop();
    track = null;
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

const MODELS: Record<BlurQuality, { file: string; kind: SegmenterKind }> = {
  standard: { file: 'selfie_segmenter.tflite', kind: 'binary' },
  high: { file: 'selfie_multiclass_256x256.tflite', kind: 'multiclass' },
};

let quality: BlurQuality = 'standard';      // qualité demandée par l'accueil
let segmenter: Segmenter | null = null;
let segmenterQuality: BlurQuality | null = null;
let loading: BlurQuality | null = null;      // modèle en cours de chargement
let highFailed = false;                      // « Haute » n'a pas pu se charger : repli sur « Standard »

/** Qualité réellement visée : la demandée, sauf repli après un échec de « Haute ». */
const targetQuality = (): BlurQuality => (quality === 'high' && highFailed ? 'standard' : quality);

function ensureSegmenter(): void {
  const want = targetQuality();
  if (loading || segmenterQuality === want) return;
  loading = want;
  const base = new URL('../mediapipe', location.href).href;
  const model = MODELS[want];
  loadWithRetry(
    () => createSegmenter(base, `${base}/${model.file}`, model.kind),
    { attempts: SEGMENTER_ATTEMPTS, delayMs: SEGMENTER_RETRY_MS },
    (e, attempt, willRetry) => console.error(
      `[bubble] chargement de la segmentation (${want}), tentative ${attempt}/${SEGMENTER_ATTEMPTS} échouée${willRetry ? `, nouvel essai dans ${SEGMENTER_RETRY_MS / 1000} s` : ''} :`, e
    )
  ).then(
    (s) => {
      loading = null;
      segmenter?.close();
      segmenter = s;
      segmenterQuality = want;
      console.info(`[bubble] segmentation prête (qualité ${want})`);
      if (needMask()) ensureSegmenter(); // la qualité a pu changer pendant le chargement
    },
    () => {
      loading = null;
      if (want === 'high') {
        highFailed = true;
        console.error('[bubble] qualité Haute indisponible, repli sur Standard');
        if (needMask()) ensureSegmenter();
      } else if (!segmenter) {
        console.error('[bubble] segmentation indisponible, flou de toute l\'image');
      } // une prochaine activation du flou retentera
    }
  );
}

let frames = 0;
let segMs = 0;
let drawMs = 0;
let windowStart = performance.now();
let segErrors = 0;
let frameErrors = 0;

/** La segmentation sert au flou et au détourage. */
const needMask = (): boolean => blurOn || cutoutOn();

function segment(ts: number): Float32Array | null {
  if (!needMask() || !segmenter) return null;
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
    console.info(`[bubble] ${fps.toFixed(1)} i/s, flou ${blurOn ? 'activé' : 'désactivé'}${cutoutOn() ? ', détouré' : ''}, détourage ${needMask() ? `qualité ${segmenterQuality ?? 'en chargement'}` : 'inactif'}, segmentation ${(segMs / frames).toFixed(1)} ms + composition ${(drawMs / frames).toFixed(1)} ms par image`);
    frames = 0;
    segMs = 0;
    drawMs = 0;
    windowStart = t1;
  }
}

const loop = createFrameLoop(video, renderFrame, (e) => {
  if (frameErrors++ % ERROR_LOG_EVERY === 0) console.error(`[bubble] erreur de rendu (${frameErrors}×) :`, e);
});

api.onSetFullHd((on) => {
  if (on === fullHd) return;
  fullHd = on;
  void updateFormat();
});
api.onSetCamera((id) => camera.set(id));
api.onSetBlurStrength((s) => {
  if (typeof s === 'number' && Number.isFinite(s)) blurStrength = Math.min(100, Math.max(0, s));
});
api.onSetConcealed((on) => {
  disc.classList.toggle('concealed', on);
  if (on) endDrag();
});
// --- Forme et contour ----------------------------------------------------
// Le même chemin découpe la bulle et trace le contour : le trait (2 × épaisseur) est à moitié
// coupé par la découpe, il reste un contour intérieur de l'épaisseur voulue pour toutes les formes.
let look: BubbleLook = parseBubbleLook(null);
function applyLook(): void {
  const w = disc.clientWidth;
  const h = disc.clientHeight;
  if (w === 0 || h === 0) return;
  const cut = look.shape === 'cutout';
  disc.classList.toggle('cutout', cut);
  const d = shapePath(look.shape, w, h);
  disc.style.borderRadius = '0';
  disc.style.clipPath = cut ? 'none' : `path("${d}")`;
  ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
  ringPath.setAttribute('d', d);
  ringPath.setAttribute('stroke', look.border.color);
  ringPath.setAttribute('stroke-width', String(look.border.width * 2));
  ring.toggleAttribute('hidden', cut || look.border.width === 0); // pas de contour en détouré
}
new ResizeObserver(applyLook).observe(disc);
api.onSetLook((l) => {
  look = parseBubbleLook(l);
  applyLook();
  if (needMask()) ensureSegmenter();
});

api.onSetBlurQuality((q) => {
  if (!isBlurQuality(q) || q === quality) return;
  quality = q;
  if (q === 'high') highFailed = false; // nouveau choix explicite : on retente
  if (needMask()) ensureSegmenter();
});
api.onSetBlur((on) => {
  blurOn = on;
  if (on) ensureSegmenter();
});

// --- Enregistrement webcam ----------------------------------------------
// Canvas enregistré choisi à chaque segment : en détouré, la copie complète (sans transparence).
const recorder = createWebcamRecorder(() => (cutoutOn() && recordCtx ? recordCanvas : canvas), (index, data) => api.sendChunk(index, data));
api.onStartSegment(async (index) => {
  await formatting; // la taille du canvas ne doit pas changer pendant un segment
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
