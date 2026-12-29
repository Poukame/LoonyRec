// Writes <AppImage>.sha256 next to the AppImage just built: in-app updates check the download against it.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `LoonyRec-${version}-x86_64.AppImage`;
const file = join(root, 'dist', name);
writeFileSync(`${file}.sha256`, `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${name}\n`);
console.log(`dist/${name}.sha256`);
