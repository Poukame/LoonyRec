import { BLUR_CSS, BlurState } from './blur-state';
import { chromeSessionKV, pageKey } from './blur-store';
import { createToolbar } from './toolbar';

const DEBOUNCE_MS = 300;

async function main(): Promise<void> {
  const kv = chromeSessionKV();
  const key = pageKey(location);

  const style = document.createElement('style');
  style.textContent = BLUR_CSS;
  (document.head ?? document.documentElement).appendChild(style);

  const saved = (await kv.get(key)) ?? [];
  const state = new BlurState(document, saved);
  state.applyAll();

  state.onChange((selectors) => {
    void (selectors.length ? kv.set(key, selectors) : kv.remove(key));
  });

  // childList + subtree seulement : les changements d'attributs (data-myloom-blur)
  // et la barre (hors de body) ne déclenchent donc jamais de boucle.
  let timer: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => state.applyAll(), DEBOUNCE_MS);
  }).observe(document.body, { childList: true, subtree: true });

  const toolbar = createToolbar(document, state, () => {});
  chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
    if (msg?.type === 'toggle-toolbar') {
      if (toolbar.isOpen) toolbar.close();
      else toolbar.open();
    }
  });
}

void main();
