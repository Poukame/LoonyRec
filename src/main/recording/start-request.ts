import { defaultDisplayId, OVERLAY_BUSY, type StartRequest } from '../../shared/home-model';
import { evenRect, intersect, isDrawableZone, unionRect } from '../../shared/geometry';
import type { CaptureMode, DisplayInfo, Rect, RecState } from '../../shared/types';

const MODES: CaptureMode[] = ['fullscreen', 'window', 'zone', 'webcam'];
const MAX_ID_LENGTH = 1024;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (what: string): never => { throw new Error(what); };

function optString(v: unknown, what: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_ID_LENGTH) return fail(`Demande invalide : ${what}.`);
  return v;
}

function bool(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') return fail(`Demande invalide : ${what}.`);
  return v;
}

function intRect(v: unknown): Rect | null {
  if (!isObj(v)) return null;
  const { x, y, w, h } = v;
  const ok = [x, y, w, h].every((n) => typeof n === 'number' && Number.isSafeInteger(n));
  return ok ? { x: x as number, y: y as number, w: w as number, h: h as number } : null;
}

const within = (r: Rect, outer: Rect): boolean =>
  r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h;

/**
 * Valide la demande de démarrage envoyée par l'accueil (donnée du renderer, non fiable) et n'en garde
 * que les champs connus. Seule la cible du mode choisi est conservée (les autres sont mises à null).
 * Lève une Error au message affichable en cas de demande invalide.
 */
export function parseStartRequest(raw: unknown, displays: DisplayInfo[]): StartRequest {
  if (!isObj(raw)) return fail('Demande invalide.');
  const mode = raw['mode'] as CaptureMode;
  if (!MODES.includes(mode)) return fail('Demande invalide : mode.');
  const cameraId = optString(raw['cameraId'], 'caméra');
  const micName = optString(raw['micName'], 'micro');
  const systemAudio = bool(raw['systemAudio'], 'son de l\'ordinateur');
  const backgroundBlur = bool(raw['backgroundBlur'], 'flou d\'arrière-plan');
  const req: StartRequest = { mode, displayId: null, windowXid: null, zone: null, cameraId, micName, systemAudio, backgroundBlur };

  if (mode === 'fullscreen') {
    const id = raw['displayId'];
    if (id !== null && id !== undefined && (typeof id !== 'number' || !Number.isFinite(id))) return fail('Demande invalide : écran.');
    if (typeof id === 'number' && !displays.some((d) => d.id === id)) return fail('L\'écran choisi n\'est plus disponible.');
    req.displayId = typeof id === 'number' ? id : defaultDisplayId(displays, null);
    if (req.displayId === null) return fail('Aucun écran disponible.');
  } else if (mode === 'window') {
    const xid = raw['windowXid'];
    if (typeof xid !== 'number' || !Number.isSafeInteger(xid) || xid <= 0) return fail('Choisissez une fenêtre à enregistrer.');
    req.windowXid = xid;
  } else if (mode === 'zone') {
    const zone = intRect(raw['zone']);
    if (!zone || !isDrawableZone(zone)) return fail('Choisissez une zone à enregistrer.');
    if (displays.length === 0 || !within(zone, unionRect(displays.map((d) => d.bounds)))) return fail('La zone choisie sort des écrans.');
    req.zone = zone;
  } else if (cameraId === null) {
    return fail('Choisissez une caméra pour le mode Webcam seule.');
  }
  return req;
}

/**
 * Rectangle d'écran capturé (dimensions paires : x11grab + H.264). Plein écran : l'écran choisi ;
 * Fenêtre : `windowRect` rogné à l'écran qui en contient la plus grande part ; Zone : la zone ;
 * Webcam seule : null. Le même rectangle est écrit dans le journal (l'assemblage y rapporte les zones).
 */
export function captureRectFor(req: StartRequest, displays: DisplayInfo[], windowRect: Rect | null): Rect | null {
  if (req.mode === 'webcam') return null;
  if (req.mode === 'zone') return evenRect(req.zone!);
  if (req.mode === 'fullscreen') {
    const d = displays.find((x) => x.id === req.displayId);
    if (!d) return fail('L\'écran choisi n\'est plus disponible.');
    return evenRect(d.bounds);
  }
  let best: Rect | null = null;
  for (const d of displays) {
    const part = windowRect && intersect(windowRect, d.bounds);
    if (part && (!best || part.w * part.h > best.w * best.h)) best = part;
  }
  const rect = best && evenRect(best);
  if (!rect || !isDrawableZone(rect)) return fail('La fenêtre choisie n\'est pas visible à l\'écran.');
  return rect;
}

/** Contrainte de la bulle pendant l'enregistrement : le rectangle capturé (écran entier en plein écran). */
export function bubbleConstraintFor(mode: CaptureMode, captureRect: Rect | null): Rect | null {
  return mode === 'webcam' ? null : captureRect;
}

export const ALREADY_BUSY = 'Un enregistrement ou une finalisation est déjà en cours.';

/**
 * Raison de refuser un démarrage (bouton ou raccourci), ou null. Une sélection de zone ou une édition Blur
 * ouverte ne doit pas être préemptée : ses zones seraient perdues et l'enregistrement partirait sans elles.
 */
export function startRefusal(s: { starting: boolean; finalizing: boolean; state: RecState; overlayInteractive: boolean }): string | null {
  if (s.starting || s.finalizing || s.state !== 'idle') return ALREADY_BUSY;
  if (s.overlayInteractive) return OVERLAY_BUSY;
  return null;
}
