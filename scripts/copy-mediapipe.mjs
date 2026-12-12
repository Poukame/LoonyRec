// Copie le runtime wasm de MediaPipe et le modèle de segmentation dans le dossier public
// du renderer (servi à /mediapipe/ par `npm run dev`, copié dans out/renderer/mediapipe/ au build).
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmDir = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
// Standard (léger) et Haute qualité (multiclass, Apache-2.0) : choisis dans l'accueil.
const models = ['selfie_segmenter.tflite', 'selfie_multiclass_256x256.tflite'];
const dest = join(root, 'src/renderer/public/mediapipe');

if (!existsSync(wasmDir)) {
  console.error(`copy-mediapipe : ${wasmDir} introuvable (npm install ?)`);
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(wasmDir)) copyFileSync(join(wasmDir, f), join(dest, f));
for (const m of models) {
  const model = join(root, 'resources/models', m);
  if (existsSync(model)) copyFileSync(model, join(dest, m));
  else console.warn(`copy-mediapipe : modèle absent (${model})`);
}
console.log(`copy-mediapipe : fichiers copiés dans ${dest}`);
