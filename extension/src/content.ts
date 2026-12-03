import { chromeSessionKV } from './blur-store';
import { startContent } from './content-core';

try {
  startContent({
    doc: document,
    kv: chromeSessionKV(),
    getLocation: () => location,
    runtime: chrome.runtime,
  }).ready.catch((err) => console.warn('my-loom Blur : chargement impossible', err));
} catch (err) {
  console.warn('my-loom Blur : démarrage impossible', err);
}
