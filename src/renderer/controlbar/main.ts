import { formatElapsed, uiForState, type BarButton } from '../../shared/recording-ui';

const api = window.myloom.controlbar;
const bar = document.getElementById('bar') as HTMLDivElement;
const time = document.getElementById('time') as HTMLSpanElement;
const pause = document.getElementById('pause') as HTMLButtonElement;
const blur = document.getElementById('blur') as HTMLButtonElement;
const stop = document.getElementById('stop') as HTMLButtonElement;

const bind = (btn: HTMLButtonElement, action: BarButton): void => {
  btn.addEventListener('click', () => { if (!btn.disabled) api.action(action); });
};
bind(pause, 'pauseResume');
bind(blur, 'blur');
bind(stop, 'stop');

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

api.onView((v) => {
  const ui = uiForState(v.state);
  bar.dataset['state'] = v.state;
  bar.classList.toggle('compact', v.compact);
  time.textContent = formatElapsed(v.elapsedMs);
  pause.title = ui.pauseLabel;
  pause.querySelector('.text')!.textContent = ui.pauseLabel;
  pause.classList.toggle('resume', ui.pauseLabel === 'Reprendre');
  pause.disabled = !ui.canPauseResume;
  blur.disabled = !ui.canBlur;
  stop.disabled = !ui.canStop;
});
