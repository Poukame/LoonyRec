import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, 'src/content.ts'), join(root, 'src/background.ts')],
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  // Sortie 100 % ASCII : Chromium refuse un script de contenu contenant des non-caractères Unicode
  // (ex. U+FFFF écrit tel quel), avec l'erreur « isn't UTF-8 encoded ».
  charset: 'ascii',
  logLevel: 'info',
});

copyFileSync(join(root, 'manifest.json'), join(dist, 'manifest.json'));
// Icônes : le même disque rouge que l'icône de l'application (resources/tray-rec.png).
cpSync(join(root, 'icons'), join(dist, 'icons'), { recursive: true });

// Garde-fou : Chromium refuse un script contenant de l'UTF-8 invalide ou des non-caractères Unicode
// (U+FDD0–U+FDEF, U+xFFFE/U+xFFFF). charset: 'ascii' échappe chaînes et regex ; seuls des
// commentaires accentués peuvent rester, ce qui est valide.
for (const f of ['content.js', 'background.js']) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(dist, f)));
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe) {
      throw new Error(`${f} contient le non-caractère U+${cp.toString(16).toUpperCase()}`);
    }
  }
}
