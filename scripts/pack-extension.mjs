// Packs extension/dist into dist/LoonyRec-Blur-Browser-Extension-<version>.zip (one LoonyRec-Blur folder, ready for "Load unpacked").
// Run it through `npm run dist:extension`, which builds the extension first.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `LoonyRec-Blur-Browser-Extension-${version}.zip`;
const tmp = mkdtempSync(join(tmpdir(), 'loonyrec-blur-'));
try {
  const folder = join(tmp, 'LoonyRec-Blur');
  cpSync(join(root, 'extension/dist'), folder, { recursive: true });
  // The extension carries the version of the app it is released with.
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
  cpSync(join(root, 'LICENSE'), join(folder, 'LICENSE'));
  mkdirSync(join(root, 'dist'), { recursive: true });
  rmSync(join(root, 'dist', name), { force: true });
  execFileSync('zip', ['-qrX', join(root, 'dist', name), 'LoonyRec-Blur'], { cwd: tmp, stdio: 'inherit' });
  console.log(`dist/${name}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
