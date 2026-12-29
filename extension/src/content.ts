import { chromeSessionKV } from './blur-store';
import { startContent } from './content-core';

try {
  startContent({
    doc: document,
    kv: chromeSessionKV(),
    getLocation: () => location,
    runtime: chrome.runtime,
  }).ready.catch((err) => console.warn('LoonyRec Blur: could not load the blurs', err));
} catch (err) {
  console.warn('LoonyRec Blur: could not start', err);
}
