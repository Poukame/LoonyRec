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
