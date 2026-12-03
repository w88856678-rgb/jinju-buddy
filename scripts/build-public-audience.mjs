// Package the same scene and frame sheets that the local LED page uses.
import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const src = join(root, 'public'),
  out = join(root, 'docs/live');
await mkdir(join(out, 'assets'), { recursive: true });
const files = [
  'scene.js',
  'led-fit.js',
  'led-layout.js',
  'led-qr.js',
  'show-timing.js',
  'qr-ending.js',
  'buddy-frames.js',
  'display-assets.js',
  'buddy-motion.js',
  'buddy-painter.js',
  'standby-loop.js',
  'stage.css',
  'base.css',
];
for (const file of files) {
  let body = await readFile(join(src, file), 'utf8');
  body = body.replaceAll(
    '/static/assets/',
    file.endsWith('.css') ? './assets/' : '/jinju-buddy/live/assets/',
  );
  body = body
    .replace("url('/fonts/TencentSans-W3.otf') format('opentype')", "local('TencentSans W3')")
    .replace(
      '/fonts/TencentSans-W7.otf',
      'https://jinju-buddy-stage-sync.w88856678.chatgpt.site/font/TencentSans-W7.otf',
    );
  body = body.replace(/(from '\.\/(?:buddy-painter|buddy-motion|standby-loop|qr-ending|show-timing|display-assets|ui)\.js)'/g, "$1?v=motion-cues-5'");
  await writeFile(join(out, file), body);
}
for (const name of await readdir(join(src, 'assets'))) {
  if (
    name === 'buddy-standby-native-v1.webm' ||
    /^buddy-(?:(?:play|hello)(?:-hd)?-\d+|play-hd-poster|film-poster|film-2x|film-hd-\d+|summary(?:-hd-(?:\d+|hold))?)\.webp$/.test(
      name,
    )
  )
    await copyFile(join(src, 'assets', name), join(out, 'assets', name));
}
await copyFile(join(root, 'node_modules/jsqr/dist/jsQR.js'), join(out, 'jsqr.js'));
await import('./build-audience-entry.mjs');
