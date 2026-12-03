import { el, nodes, slider, toggle } from '../dom';
import {
  canStart, defaultDisplayId, OVERLAY_BUSY, patchLast, shortcutLabel, shortcutStartBlocker, subPickers, type StartRequest, type WindowInfo,
} from '../../../shared/home-model';
import type { CaptureMode, DisplayInfo, RecState, Rect, Settings } from '../../../shared/types';
import { recoveryBanner } from './recovery';

type HomeApi = Window['myloom']['home'];
/** Fenêtre et zone choisies : gardées par le routeur d'une vue à l'autre (elles ne sont pas dans les réglages). */
export interface SetupPick { windowXid: number | null; zone: Rect | null }
export interface SetupCtx {
  api: HomeApi; recState(): RecState; openSettings(): void;
  pick: SetupPick;
  /** Raccourci « démarrer » reçu avant l'affichage de cette vue : démarrer dès que le formulaire est prêt. */
  autoStart?: boolean;
}
export interface SetupView { showError(message: string): void; onState(s: RecState): void; triggerStart(): void }

const MODES: Array<[CaptureMode, string]> = [
  ['fullscreen', 'Plein écran'], ['window', 'Fenêtre'], ['webcam', 'Webcam seule'], ['zone', 'Zone'],
];

interface Camera { deviceId: string; label: string }

/**
 * Liste des caméras. Les libellés ne sont fournis qu'après une permission média : si tous sont vides,
 * on ouvre brièvement la caméra (getUserMedia) puis on arrête toutes les pistes immédiatement.
 */
async function listCameras(): Promise<Camera[]> {
  const read = async (): Promise<MediaDeviceInfo[]> =>
    (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  let cams = await read();
  if (cams.length > 0 && cams.every((c) => !c.label)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      for (const t of stream.getTracks()) t.stop();
      cams = await read();
    } catch { /* permission refusée : on garde les identifiants sans libellé */ }
  }
  return cams.map((c, i) => ({ deviceId: c.deviceId, label: c.label || `Caméra ${i + 1}` }));
}

function select(label: string, options: Array<[string, string]>, value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = el('select', { 'aria-label': label });
  for (const [v, text] of options) s.append(el('option', { value: v, selected: v === value }, text));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

export function mountSetup(root: HTMLElement, ctx: SetupCtx): SetupView {
  const section = el('section', { class: 'view' });
  const errorBox = el('p', { class: 'banner error', role: 'alert', hidden: true });
  const recoveryBox = el('div', {});
  const form = el('div', { class: 'form' }, el('p', { class: 'muted' }, 'Chargement…'));
  section.append(errorBox, recoveryBox, form);
  root.append(section);

  const showError = (message: string): void => {
    errorBox.hidden = false;
    errorBox.textContent = message;
  };
  let refreshStart: () => void = () => undefined;
  // Avant la construction du formulaire, un raccourci « démarrer » est mémorisé puis exécuté une fois prêt.
  let pendingStart = ctx.autoStart === true;
  let triggerStart: () => void = () => { pendingStart = true; };

  const refreshRecovery = (): void => {
    ctx.api.listUnfinished().then((list) => {
      recoveryBox.replaceChildren(...list.map((s) => recoveryBanner(s, { api: ctx.api, refresh: refreshRecovery, showError })));
    }, () => recoveryBox.replaceChildren());
  };

  void load();
  refreshRecovery();

  async function load(): Promise<void> {
    const [settings, displays, cameras, mics, zones] = await Promise.all([
      ctx.api.getSettings(),
      ctx.api.listDisplays(),
      listCameras().catch(() => [] as Camera[]),
      ctx.api.listMics().catch(() => []),           // pactl indisponible : liste vide, « Aucun micro » reste choisissable
      ctx.api.getZones(),
    ]);
    build(settings, displays, cameras, mics, zones);
  }

  function build(initial: Settings, displays: DisplayInfo[], cameras: Camera[], mics: Awaited<ReturnType<HomeApi['listMics']>>, zones0: Rect[]): void {
    let settings = initial;
    let zoneCount = zones0.length;
    let windows: WindowInfo[] = [];
    let windowXid: number | null = ctx.pick.windowXid;
    let zone: Rect | null = ctx.pick.zone;
    let windowGone = false;
    let windowsError = '';
    // Sélection de zone / édition Blur ouvertes : Démarrer est désactivé (leurs zones seraient perdues).
    let overlayOpen = 0;
    const overlayTask = <T>(p: Promise<T>): Promise<T> => {
      overlayOpen++;
      refreshStart();
      return p.finally(() => { overlayOpen--; refreshStart(); });
    };

    // Les choix ne désignant plus rien (caméra débranchée, écran retiré) retombent sur « aucun » / la règle par défaut.
    const cameraId = cameras.some((c) => c.deviceId === settings.last.cameraId) ? settings.last.cameraId : null;
    const micName = mics.some((m) => m.name === settings.last.micName) ? settings.last.micName : null;
    const displayId = defaultDisplayId(displays, settings.last.displayId);
    settings = patchLast(settings, { cameraId, micName, displayId });  // en mémoire seulement : écrit au premier changement

    const update = (patch: Partial<Settings['last']>): void => {
      settings = patchLast(settings, patch);
      ctx.api.saveSettings({ last: patch }).then((r) => { if (!r.ok) showError(r.error); }, (e: unknown) => showError(e instanceof Error ? e.message : String(e)));
      refreshStart();
    };

    void ctx.api.setCamera(cameraId);
    void ctx.api.setBackgroundBlur(settings.last.backgroundBlur);
    void ctx.api.setBlurStrength(settings.last.blurStrength);

    const strength = slider('Intensité du flou', settings.last.blurStrength, ['Léger', 'Fort'],
      (v) => { void ctx.api.setBlurStrength(v); },
      (v) => update({ blurStrength: v }));
    strength.setEnabled(settings.last.backgroundBlur);

    const sub = el('div', { class: 'sub' });
    const blurBtn = el('button', { type: 'button', class: 'secondary blur' });
    const drawBlur = (): void => {
      blurBtn.textContent = zoneCount === 0 ? 'Blur' : `Blur · ${zoneCount} zone${zoneCount > 1 ? 's' : ''}`;
    };
    drawBlur();
    blurBtn.addEventListener('click', () => {
      blurBtn.disabled = true;
      overlayTask(ctx.api.editBlur()).then((z) => { zoneCount = z.length; drawBlur(); }, (e: unknown) => showError(e instanceof Error ? e.message : String(e)))
        .finally(() => { blurBtn.disabled = false; });
    });

    const drawSub = (): void => {
      const vis = subPickers(settings.last.mode);
      sub.replaceChildren();
      if (vis.display) {
        sub.append(select('Écran', displays.map((d): [string, string] => [String(d.id), `${d.label} (${d.bounds.w}×${d.bounds.h})`]),
          String(settings.last.displayId), (v) => update({ displayId: Number(v) })));
      }
      if (vis.windows) {
        const grid = el('div', { class: 'windows' });
        for (const w of windows) {
          grid.append(el('button', {
            type: 'button', class: 'thumb', 'aria-pressed': String(w.xid === windowXid), title: w.title,
            on: { click: () => { windowXid = ctx.pick.windowXid = w.xid; windowGone = false; refreshStart(); drawSub(); } },
          }, el('img', { src: w.thumbnailDataUrl, alt: '' }), el('span', {}, w.title)));
        }
        sub.append(...nodes(
          windowsError ? el('p', { class: 'field-error', role: 'alert' }, windowsError) : null,
          windows.length === 0 && !windowsError ? el('p', { class: 'muted' }, 'Aucune fenêtre trouvée.') : null,
          grid,
          el('button', { type: 'button', class: 'link', on: { click: () => void loadWindows() } }, 'Actualiser')));
      }
      if (vis.zone) {
        const dims = el('span', { class: 'muted', 'data-testid': 'zone-dims' }, zone ? `${zone.w} × ${zone.h} px` : 'Aucune zone choisie');
        const pick = el('button', { type: 'button', class: 'secondary' }, 'Choisir la zone');
        pick.addEventListener('click', () => {
          pick.disabled = true;
          overlayTask(ctx.api.selectZone()).then((r) => { if (r) { zone = ctx.pick.zone = r; } drawSub(); refreshStart(); },
            (e: unknown) => { showError(e instanceof Error ? e.message : String(e)); pick.disabled = false; });
        });
        sub.append(el('div', { class: 'row' }, pick, dims));
      }
    };

    async function loadWindows(): Promise<void> {
      try {
        windows = await ctx.api.listWindows();
        windowsError = '';
        if (windowXid !== null && !windows.some((w) => w.xid === windowXid)) {
          windowXid = ctx.pick.windowXid = null;
          windowGone = true;
        }
      } catch (e) {
        windows = [];
        windowsError = e instanceof Error ? e.message : String(e);
      }
      drawSub();
      refreshStart();
    }

    const modeRow = el('div', { class: 'modes', role: 'radiogroup', 'aria-label': 'Mode' });
    const drawModes = (): void => {
      modeRow.replaceChildren(...MODES.map(([m, text]) => el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(settings.last.mode === m), class: 'mode', 'data-mode': m,
        on: {
          click: () => {
            update({ mode: m });
            drawModes(); drawSub();
            if (m === 'window') void loadWindows();
          },
        },
      }, text)));
    };
    drawModes(); drawSub();

    const start = el('button', { type: 'button', class: 'primary start' },
      'Démarrer', el('small', {}, shortcutLabel(settings.shortcuts.startStop)));
    refreshStart = (): void => {
      start.disabled = ctx.recState() !== 'idle' || overlayOpen > 0
        || !canStart(settings.last.mode, { windowXid, zone, cameraId: settings.last.cameraId });
    };
    refreshStart();
    start.addEventListener('click', () => {
      const l = settings.last;
      const req: StartRequest = {
        mode: l.mode, displayId: l.displayId, windowXid, zone, cameraId: l.cameraId,
        micName: l.micName, systemAudio: l.systemAudio, backgroundBlur: l.backgroundBlur,
      };
      start.disabled = true;
      errorBox.hidden = true;
      ctx.api.startRecording(req).catch((e: unknown) => showError(e instanceof Error ? e.message : String(e))).finally(refreshStart);
    });

    form.replaceChildren(
      el('div', { class: 'group' },
        el('label', { class: 'field' }, el('span', {}, 'Caméra'),
          select('Caméra', [['', 'Aucune caméra'], ...cameras.map((c): [string, string] => [c.deviceId, c.label])], cameraId ?? '', (v) => {
            const id = v === '' ? null : v;
            update({ cameraId: id });
            void ctx.api.setCamera(id);
          })),
        toggle('Flouter l\'arrière-plan', settings.last.backgroundBlur, (on) => {
          update({ backgroundBlur: on });
          void ctx.api.setBackgroundBlur(on);
          strength.setEnabled(on);
        }),
        strength.row),
      el('div', { class: 'group' },
        el('label', { class: 'field' }, el('span', {}, 'Micro'),
          select('Micro', [['', 'Aucun micro'], ...mics.map((m): [string, string] => [m.name, m.isDefault ? `${m.label} (par défaut)` : m.label])], micName ?? '',
            (v) => update({ micName: v === '' ? null : v }))),
        toggle('Son de l\'ordinateur', settings.last.systemAudio, (on) => update({ systemAudio: on }))),
      el('div', { class: 'group' }, el('span', { class: 'label' }, 'Mode'), modeRow, sub),
      el('div', { class: 'group' }, blurBtn),
      el('div', { class: 'footer' }, start,
        el('button', { type: 'button', class: 'link', on: { click: ctx.openSettings } }, 'Réglages')));
    const windowsReady = settings.last.mode === 'window' ? loadWindows() : Promise.resolve();

    // Raccourci « démarrer » : mêmes choix que le bouton ; si un choix manque, on dit lequel au lieu de démarrer.
    triggerStart = (): void => {
      void windowsReady.then(() => {
        if (ctx.recState() !== 'idle') return;
        if (overlayOpen > 0) { showError(OVERLAY_BUSY); return; }
        const blocker = shortcutStartBlocker(settings.last.mode, { windowXid, zone, cameraId: settings.last.cameraId, windowGone });
        if (blocker) showError(blocker);
        else if (!start.disabled) start.click();
      });
    };
    if (pendingStart) triggerStart();
  }

  return { showError, onState: () => refreshStart(), triggerStart: () => triggerStart() };
}
