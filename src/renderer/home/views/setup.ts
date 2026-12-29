import { el, nodes, slider, toggle } from '../dom';
import {
  canStart, defaultDisplayId, overlayBusy, patchLast, shortcutLabel, shortcutStartBlocker, subPickers, type StartRequest, type WindowInfo,
} from '../../../shared/home-model';
import { t, type MessageKey } from '../../../shared/i18n';
import { zoneFitsScreens } from '../../../shared/geometry';
import type { CaptureMode, DisplayInfo, RecState, Rect, Settings } from '../../../shared/types';
import { recoveryBanner } from './recovery';
import { BLUR_QUALITIES, type BlurQuality } from '../../../shared/blur';
import { BORDER_WIDTH_MAX, BORDER_WIDTH_MIN, type BubbleBorder, type BubbleLook, type BubbleShape } from '../../../shared/bubble-look';

type HomeApi = Window['myloom']['home'];
/** Fenêtre et zone choisies : gardées par le routeur d'une vue à l'autre (elles ne sont pas dans les réglages). */
export interface SetupPick { windowXid: number | null; zone: Rect | null }
export interface SetupCtx {
  api: HomeApi; recState(): RecState; openSettings(): void; openAbout(): void;
  /** Opens the editor without a recording. */
  openEditor(): void;
  pick: SetupPick;
  /** Raccourci « démarrer » reçu avant l'affichage de cette vue : démarrer dès que le formulaire est prêt. */
  autoStart?: boolean;
}
export interface SetupView { showError(message: string): void; onState(s: RecState): void; triggerStart(): void }

const QUALITY_KEYS: Record<BlurQuality, MessageKey> = { standard: 'setup.qualityStandard', high: 'setup.qualityHigh' };

const SHAPES: Array<[BubbleShape, MessageKey]> = [
  ['circle', 'setup.shapeCircle'], ['squircle', 'setup.shapeSquircle'],
  ['portrait', 'setup.shapePortrait'], ['landscape', 'setup.shapeLandscape'],
  ['cutout', 'setup.shapeCutout'],
];

const MODES: Array<[CaptureMode, MessageKey]> = [
  ['fullscreen', 'mode.fullscreen'], ['window', 'mode.window'], ['webcam', 'mode.webcam'], ['zone', 'mode.zone'],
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
  return cams.map((c, i) => ({ deviceId: c.deviceId, label: c.label || t('setup.cameraN', { n: i + 1 }) }));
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
  const form = el('div', { class: 'form' }, el('p', { class: 'muted' }, t('common.loading')));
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
    // Zone de cette session, sinon la dernière mémorisée, si elle tient encore dans les écrans branchés.
    const remembered = ctx.pick.zone ?? settings.last.zone;
    let zone: Rect | null = remembered && zoneFitsScreens(remembered, displays.map((d) => d.bounds)) ? remembered : null;
    ctx.pick.zone = zone;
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

    const strength = slider(t('setup.blurStrength'), settings.last.blurStrength, [t('setup.blurLight'), t('setup.blurStrong')],
      (v) => { void ctx.api.setBlurStrength(v); },
      (v) => update({ blurStrength: v }));
    strength.setEnabled(settings.last.backgroundBlur);

    // Qualité du détourage : Standard (léger) ou Haute (modèle multiclass, plus précis, un peu plus gourmand).
    void ctx.api.setBlurQuality(settings.last.blurQuality);
    const qualityRow = el('div', { class: 'qualities', role: 'radiogroup', 'aria-label': t('setup.blurQuality') });
    const drawQualities = (): void => {
      qualityRow.replaceChildren(...BLUR_QUALITIES.map((q) => el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(settings.last.blurQuality === q), class: 'quality', 'data-quality': q,
        // Le détourage sert au flou et à la forme Détouré.
        disabled: !settings.last.backgroundBlur && settings.last.bubbleShape !== 'cutout',
        on: { click: () => { update({ blurQuality: q }); void ctx.api.setBlurQuality(q); drawQualities(); } },
      }, t(QUALITY_KEYS[q]))));
    };
    drawQualities();
    const quality = el('div', { class: 'quality-block' },
      el('span', { class: 'label' }, t('setup.blurQuality')), qualityRow,
      el('span', { class: 'muted hint' }, t('setup.qualityHint')));

    // --- Apparence de la bulle : forme et contour (aperçu en direct, enregistré au relâché) ---
    const look = (): BubbleLook => ({ shape: settings.last.bubbleShape, border: settings.last.bubbleBorder });
    void ctx.api.setBubbleLook(look());
    const shapeRow = el('div', { class: 'shapes', role: 'radiogroup', 'aria-label': t('setup.bubbleShape') });
    const drawShapes = (): void => {
      shapeRow.replaceChildren(...SHAPES.map(([s, key]) => el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(settings.last.bubbleShape === s), class: 'shape', 'data-shape': s,
        on: { click: () => { update({ bubbleShape: s }); void ctx.api.setBubbleLook(look()); drawShapes(); refreshLook(); } },
      }, t(key))));
    };
    drawShapes();
    const borderWith = (patch: Partial<BubbleBorder>): BubbleLook => ({ ...look(), border: { ...settings.last.bubbleBorder, ...patch } });
    const color = el('input', { type: 'color', value: settings.last.bubbleBorder.color, 'aria-label': t('setup.borderColor'), title: t('setup.borderColor') }) as HTMLInputElement;
    color.addEventListener('input', () => { void ctx.api.setBubbleLook(borderWith({ color: color.value })); });
    color.addEventListener('change', () => { update({ bubbleBorder: borderWith({ color: color.value }).border }); });
    const borderWidth = slider(t('setup.borderWidth'), settings.last.bubbleBorder.width, [t('setup.borderNone'), t('setup.borderThick')],
      (v) => { void ctx.api.setBubbleLook(borderWith({ width: v })); },
      (v) => update({ bubbleBorder: borderWith({ width: v }).border }),
      { min: BORDER_WIDTH_MIN, max: BORDER_WIDTH_MAX, step: 1 });
    const cutoutHint = el('span', { class: 'muted hint' }, t('setup.cutoutHint'));

    const blurToggle = toggle(t('setup.blurBackground'), settings.last.backgroundBlur, (on) => {
      update({ backgroundBlur: on });
      void ctx.api.setBackgroundBlur(on);
      refreshLook();
    });
    const blurSwitch = blurToggle.querySelector('button') as HTMLButtonElement;
    /**
     * Forme Détouré : fond transparent, donc ni contour ni flou (valeurs gardées pour les autres formes) ;
     * la qualité du détourage reste réglable.
     */
    const refreshLook = (): void => {
      const cut = settings.last.bubbleShape === 'cutout';
      strength.setEnabled(settings.last.backgroundBlur && !cut);
      blurSwitch.disabled = cut;
      blurToggle.classList.toggle('disabled', cut);
      borderWidth.setEnabled(!cut);
      color.disabled = cut;
      cutoutHint.hidden = !cut;
      drawQualities();
    };
    refreshLook();

    const sub = el('div', { class: 'sub' });
    const blurBtn = el('button', { type: 'button', class: 'secondary blur' });
    const drawBlur = (): void => {
      blurBtn.textContent = zoneCount === 0 ? t('setup.blur') : t(zoneCount > 1 ? 'setup.blurZonesMany' : 'setup.blurZonesOne', { n: zoneCount });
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
        sub.append(select(t('setup.display'), displays.map((d): [string, string] => [String(d.id), `${d.label} (${d.bounds.w}×${d.bounds.h})`]),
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
          windows.length === 0 && !windowsError ? el('p', { class: 'muted' }, t('setup.noWindows')) : null,
          grid,
          el('button', { type: 'button', class: 'link', on: { click: () => void loadWindows() } }, t('setup.refresh'))));
      }
      if (vis.zone) {
        const dims = el('span', { class: 'muted', 'data-testid': 'zone-dims' }, zone ? `${zone.w} × ${zone.h} px` : t('setup.noZone'));
        const pick = el('button', { type: 'button', class: 'secondary' }, t('setup.pickZone'));
        pick.addEventListener('click', () => {
          pick.disabled = true;
          overlayTask(ctx.api.selectZone()).then((r) => { if (r) { zone = ctx.pick.zone = r; update({ zone: r }); } drawSub(); refreshStart(); },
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

    const modeRow = el('div', { class: 'modes', role: 'radiogroup', 'aria-label': t('setup.mode') });
    const drawModes = (): void => {
      modeRow.replaceChildren(...MODES.map(([m, key]) => el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(settings.last.mode === m), class: 'mode', 'data-mode': m,
        on: {
          click: () => {
            update({ mode: m });
            drawModes(); drawSub();
            if (m === 'window') void loadWindows();
          },
        },
      }, t(key))));
    };
    drawModes(); drawSub();

    const start = el('button', { type: 'button', class: 'primary start' },
      t('setup.start'), el('small', {}, shortcutLabel(settings.shortcuts.startStop)));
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
        el('label', { class: 'field' }, el('span', {}, t('setup.camera')),
          select(t('setup.camera'), [['', t('setup.noCamera')], ...cameras.map((c): [string, string] => [c.deviceId, c.label])], cameraId ?? '', (v) => {
            const id = v === '' ? null : v;
            update({ cameraId: id });
            void ctx.api.setCamera(id);
          })),
        blurToggle,
        strength.row, quality),
      el('div', { class: 'group' }, el('span', { class: 'label' }, t('setup.bubbleShape')), shapeRow, cutoutHint,
        el('div', { class: 'border-row' }, borderWidth.row, color)),
      el('div', { class: 'group' },
        el('label', { class: 'field' }, el('span', {}, t('setup.mic')),
          select(t('setup.mic'), [['', t('setup.noMic')], ...mics.map((m): [string, string] => [m.name, m.isDefault ? t('setup.micDefault', { label: m.label }) : m.label])], micName ?? '',
            (v) => update({ micName: v === '' ? null : v }))),
        toggle(t('setup.systemAudio'), settings.last.systemAudio, (on) => update({ systemAudio: on }))),
      el('div', { class: 'group' }, el('span', { class: 'label' }, t('setup.mode')), modeRow, sub),
      el('div', { class: 'group' }, blurBtn),
      el('div', { class: 'footer' }, start,
        el('button', { type: 'button', class: 'secondary', title: t('setup.editorHint'), on: { click: ctx.openEditor } }, t('setup.editor')),
        el('div', { class: 'inline' },
          el('button', { type: 'button', class: 'link', on: { click: ctx.openSettings } }, t('setup.settings')),
          el('button', { type: 'button', class: 'link', on: { click: ctx.openAbout } }, t('setup.about')))));
    const windowsReady = settings.last.mode === 'window' ? loadWindows() : Promise.resolve();

    // Raccourci « démarrer » : mêmes choix que le bouton ; si un choix manque, on dit lequel au lieu de démarrer.
    triggerStart = (): void => {
      void windowsReady.then(() => {
        if (ctx.recState() !== 'idle') return;
        if (overlayOpen > 0) { showError(overlayBusy()); return; }
        const blocker = shortcutStartBlocker(settings.last.mode, { windowXid, zone, cameraId: settings.last.cameraId, windowGone });
        if (blocker) showError(blocker);
        else if (!start.disabled) start.click();
      });
    };
    if (pendingStart) triggerStart();
  }

  return { showError, onState: () => refreshStart(), triggerStart: () => triggerStart() };
}
