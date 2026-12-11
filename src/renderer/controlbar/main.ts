import { t } from '../../shared/i18n';
import { formatElapsed, uiForState, type BarButton, type BarView } from '../../shared/recording-ui';
import { initI18n } from '../i18n';

const api = window.myloom.controlbar;
const bar = document.getElementById('bar') as HTMLDivElement;
const time = document.getElementById('time') as HTMLSpanElement;
const pause = document.getElementById('pause') as HTMLButtonElement;
const blur = document.getElementById('blur') as HTMLButtonElement;
const stop = document.getElementById('stop') as HTMLButtonElement;
const camera = document.getElementById('camera') as HTMLButtonElement;
const cancel = document.getElementById('cancel') as HTMLButtonElement;

const bind = (btn: HTMLButtonElement, action: BarButton): void => {
  btn.addEventListener('click', () => { if (!btn.disabled) api.action(action); });
};
bind(pause, 'pauseResume');
bind(blur, 'blur');
bind(stop, 'stop');
bind(camera, 'camera');

// Annuler jette l'enregistrement : un premier clic arme le bouton (« Confirmer ? »), le second annule.
const CANCEL_ARM_MS = 3000;
let armTimer: ReturnType<typeof setTimeout> | null = null;
const disarm = (): void => {
  if (armTimer) clearTimeout(armTimer);
  armTimer = null;
  cancel.classList.remove('armed');
  drawCancel();
};
cancel.addEventListener('click', () => {
  if (cancel.disabled) return;
  if (armTimer) {
    disarm();
    api.action('cancel');
    return;
  }
  cancel.classList.add('armed');
  drawCancel();
  armTimer = setTimeout(disarm, CANCEL_ARM_MS);
});
function drawCancel(): void {
  const armed = armTimer !== null;
  const label = t(armed ? 'bar.cancelConfirm' : 'bar.cancel');
  cancel.title = label;
  cancel.querySelector('.text')!.textContent = armed ? label : '';
}

// Déplacement : glisser par la zone de gauche (poignée, point, durée).
const grip = document.getElementById('grip') as HTMLSpanElement;
grip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  grip.setPointerCapture(e.pointerId);
  grip.classList.add('dragging');
  api.dragStart(e.clientX, e.clientY);
});
const endDrag = (): void => {
  if (!grip.classList.contains('dragging')) return;
  grip.classList.remove('dragging');
  api.dragEnd();
};
grip.addEventListener('pointerup', endDrag);
grip.addEventListener('pointercancel', endDrag);
grip.addEventListener('lostpointercapture', endDrag);

let lastView: BarView = { state: 'idle', elapsedMs: 0, compact: false, bubble: 'none' };

function draw(v: BarView): void {
  if (v.state !== lastView.state) disarm();
  lastView = v;
  const ui = uiForState(v.state);
  bar.dataset['state'] = v.state;
  bar.classList.toggle('compact', v.compact);
  time.textContent = formatElapsed(v.elapsedMs);
  const label = t(ui.pauseAction === 'resume' ? 'bar.resume' : 'bar.pause');
  pause.title = label;
  pause.querySelector('.text')!.textContent = label;
  pause.classList.toggle('resume', ui.pauseAction === 'resume');
  pause.disabled = !ui.canPauseResume;
  blur.disabled = !ui.canBlur;
  stop.disabled = !ui.canStop;
  camera.hidden = v.bubble === 'none';
  camera.classList.toggle('off', v.bubble === 'hidden');
  camera.title = t(v.bubble === 'hidden' ? 'bar.cameraShow' : 'bar.cameraHide');
  camera.disabled = !ui.canToggleCamera;
  cancel.disabled = !ui.canCancel;
  drawCancel();
}

initI18n(() => draw(lastView));
draw(lastView);
api.onView(draw);
