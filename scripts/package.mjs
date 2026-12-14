import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const outZip = path.join(distDir, `instantscan-v${manifest.version}.zip`);
if (fs.existsSync(outZip)) fs.unlinkSync(outZip);

const entries = ['manifest.json', 'icons', 'popup', 'src', 'vendor', 'viewer', 'offscreen', 'LICENSE'];

if (process.platform === 'win32') {
  const paths = entries.map((e) => `'${path.join(root, e)}'`).join(',');
  execFileSync(
    'powershell',
    ['-NoProfile', '-Command', `Compress-Archive -Path ${paths} -DestinationPath '${outZip}' -Force`],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-r', '-q', outZip, ...entries], { cwd: root, stdio: 'inherit' });
}

console.log('Packaged:', outZip);
