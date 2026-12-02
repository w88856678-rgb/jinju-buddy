import { film } from './buddy-frames.js';
import { motionAssets, allMotionAssets } from './display-assets.js?v=motion-cues-5';
import { createStandbyLoop } from './standby-loop.js?v=motion-cues-5';

const matteVersion = 'native-matte-1';
// Keep the original stage registration. Every source uses the native, 4× tile.
const poses = {
  play: { width: film.cell, height: film.cell, count: film.playFrames, still: 'play-hd-poster', version: matteVersion },
  hello: { width: film.greeting.cell, height: film.greeting.cell, count: film.waveFrames, version: film.greeting.version },
  film: { width: 204, height: 184, count: 100, left: 10, top: 28, surface: film.cell, still: 'film-poster' },
  summary: { width: 224, height: 200, count: 125, still: 'summary-hd-hold', version: matteVersion },
};
const columns = 6, pageSize = 24;

export function createBuddyPainter(scene, motionEnabled) {
  const images = new Map(), painted = new WeakMap();
  const standby = createStandbyLoop(film.playFrames, film.frameMs);
  let density = 2, width = 0, assets = 0, standbyVideo = false, standbySheets = false;
  let preparing = false, retry;

  function load(key, version) {
    if (images.has(key)) return images.get(key).decoded;
    const image = new Image();
    image.decoding = 'async';
    image.src = '/jinju-buddy/live/assets/buddy-' + key + '.webp' + (version ? '?v=' + version : '');
    const entry = { decoded: image.decode().then(() => {
      entry.image = image;
      return true;
    }, () => {
      images.delete(key);
      return false;
    }) };
    images.set(key, entry);
    return entry.decoded;
  }

  function ready(group) {
    return Boolean(assets & motionAssets[group]);
  }

  async function preloadGroup(group) {
    if (ready(group)) return;
    if (group === 'play' && !standbySheets) {
      standbyVideo = await standby.preload();
      standbySheets = !standbyVideo;
    }
    const spec = poses[group];
    // One decode at a time per animation. Decoded images stay referenced so a
    // later cue never has to choose a different resolution to keep playing.
    let complete = !spec.still || await load(spec.still, spec.version);
    if (group !== 'play' || standbySheets) {
      for (let page = 0; page < Math.ceil(spec.count / pageSize); page++)
        if (!await load(group + '-hd-' + page, spec.version)) complete = false;
    }
    if (!complete) return;
    assets |= motionAssets[group];
    scene.dispatchEvent(new Event('buddy-assets'));
  }

  async function preload() {
    if (!motionEnabled || preparing || document.hidden || assets === allMotionAssets) return;
    preparing = true;
    clearTimeout(retry);
    // Also preload the small, full-resolution stills for immediate use when a
    // cue arrives before the full animation has finished downloading.
    for (const spec of Object.values(poses)) if (spec.still) void load(spec.still, spec.version);
    await Promise.allSettled(Object.keys(poses).map(preloadGroup));
    preparing = false;
    if (assets !== allMotionAssets) retry = setTimeout(preload, 4500);
  }

  function resize(cssWidth) {
    width = cssWidth;
    const next = Math.min(8, Math.max(2, width * (window.devicePixelRatio || 1) / 512));
    if (density === next) return;
    density = next;
    scene.dispatchEvent(new Event('buddy-resolution'));
  }

  function paint(context, group, image, frame, sx, sy, sw, sh) {
    if (!image) return false;
    const spec = poses[group], last = painted.get(context);
    if (last?.image === image && last.frame === frame && last.density === density) return true;
    const canvas = context.canvas;
    const baseWidth = spec.surface || spec.width, baseHeight = spec.surface || spec.height;
    const w = Math.round(baseWidth * density / 2), h = Math.round(baseHeight * density / 2);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    context.setTransform(w / baseWidth, 0, 0, h / baseHeight, 0, 0);
    context.imageSmoothingQuality = 'high';
    // Replace the pixels only when there is a source to paint. In particular,
    // a video seek must not clear the last sharp frame from the projector.
    context.globalCompositeOperation = 'copy';
    try {
      context.drawImage(image, sx, sy, sw, sh, spec.left || 0, spec.top || 0, spec.width, spec.height);
    } catch {
      return false;
    }
    canvas.dataset.sourceScale = '4';
    painted.set(context, { image, frame, density });
    return true;
  }

  function draw(context, group, index) {
    const spec = poses[group];
    if (!ready(group) || index < 0 || index >= spec.count) return false;
    if (group === 'play' && standbyVideo) {
      const clip = standby.frame(index);
      return clip ? paint(context, group, clip, Math.floor(clip.currentTime * 1000 / film.frameMs),
        0, 0, clip.videoWidth, clip.videoHeight) : false;
    }
    const page = Math.floor(index / pageSize), slot = index % pageSize;
    const sw = spec.width * 2, sh = spec.height * 2;
    return paint(context, group, images.get(group + '-hd-' + page)?.image, index,
      slot % columns * sw, Math.floor(slot / columns) * sh, sw, sh);
  }

  function hold(context, group) {
    if (painted.has(context)) return true;
    const spec = poses[group];
    return paint(context, group, images.get(spec.still)?.image, -1, 0, 0, spec.width * 2, spec.height * 2);
  }

  function clear(context) {
    context.resetTransform();
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    painted.delete(context);
    delete context.canvas.dataset.sourceScale;
  }

  window.addEventListener('resize', () => resize(width));
  window.addEventListener('online', preload);
  document.addEventListener('visibilitychange', preload);
  requestAnimationFrame(preload);
  return { draw, hold, clear, resize, ready, pauseStandby: standby.pause, get assets() { return assets; } };
}
