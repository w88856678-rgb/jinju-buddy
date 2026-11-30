import { film } from './buddy-frames.js';
import { createStandbyLoop } from './standby-loop.js?v=native-playback-2';

export const matteVersion = 'native-matte-1';

// Rectangles are in the original 2x stage coordinates. The detail tiles have
// twice these dimensions and keep exactly the same pose registration.
const poses = {
  play: { width: film.cell, height: film.cell, columns: film.columns, page: film.perPage, count: film.playFrames },
  hello: { width: film.greeting.cell, height: film.greeting.cell, columns: film.greeting.columns,
    page: film.greeting.perPage, count: film.waveFrames },
  film: { width: 204, height: 184, columns: 10, page: 100, count: 100, left: 10, top: 28, surface: film.cell },
  summary: { width: 224, height: 200, columns: 10, page: 125, count: 125 },
};
const detailColumns = 6, detailPage = 24;

export function createBuddyPainter(scene) {
  const tiles = new Map(), painted = new WeakMap();
  const standby = createStandbyLoop(film.playFrames, film.frameMs);
  let density = 2, highResolution = false, cssWidth = 0, touches = 0;
  const changed = () => scene.dispatchEvent(new Event('buddy-resolution'));

  function load(group, page, pin = false) {
    const key = group + '-hd-' + page;
    let entry = tiles.get(key);
    if (entry && !(entry.retry && performance.now() >= entry.retry)) {
      entry.used = ++touches;
      return entry.ready ? entry.image : null;
    }
    const image = new Image();
    entry = { image, used: ++touches, pin: pin || entry?.pin };
    tiles.set(key, entry);
    // Keep only the first cue pages and a short moving window decoded.
    if (tiles.size > 9) {
      let oldest;
      for (const item of tiles) if (!item[1].pin && (!oldest || item[1].used < oldest[1].used)) oldest = item;
      if (oldest) tiles.delete(oldest[0]);
    }
    image.decoding = 'async';
    const version = group === 'hello' ? film.greeting.version : group === 'film' ? '' : matteVersion;
    image.src = '/jinju-buddy/live/assets/buddy-' + key + '.webp' + (version ? '?v=' + version : '');
    image.decode().then(() => {
      entry.ready = true;
      if (tiles.get(key) === entry) changed();
    }).catch(() => { entry.retry = performance.now() + 5000; });
    return null;
  }
  function warm(group, index) {
    if (highResolution) load(group, Math.floor(index / detailPage));
  }
  function resize(width) {
    cssWidth = width;
    const physical = width * (window.devicePixelRatio || 1);
    const next = Math.min(8, Math.max(2, physical / 512));
    const hd = physical > 768;
    if (next === density && hd === highResolution) return;
    const enteringHD = hd && !highResolution;
    density = next;
    highResolution = hd;
    if (enteringHD) {
      load('hello', 0, true);
      load('film', 1, true);
      load('summary', 0, true);
    }
    if (!hd) { standby.pause(); tiles.clear(); }
    changed();
  }
  window.addEventListener('resize', () => resize(cssWidth));

  function draw(context, group, index, fallback) {
    const spec = poses[group];
    const page = Math.floor(index / detailPage);
    const clip = highResolution && group === 'play' && standby.frame(index);
    const hd = !clip && highResolution && load(group, page);
    const last = painted.get(context);
    if (highResolution && !clip) {
      const direction = group === 'film' && last && index < last.index ? -1 : 1;
      const total = Math.ceil(spec.count / detailPage);
      let next = page + direction;
      if (group === 'play') next %= total;
      if (next >= 0 && next < total) load(group, next);
    }
    const image = clip || hd || fallback;
    if (!image) return false;
    const paintedIndex = clip ? Math.floor(clip.currentTime * 1000 / film.frameMs) : index;
    if (last?.image === image && last.index === paintedIndex && last.density === density) return true;
    const canvas = context.canvas;
    const baseWidth = spec.surface || spec.width, baseHeight = spec.surface || spec.height;
    const width = Math.round(baseWidth * density / 2), height = Math.round(baseHeight * density / 2);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.setTransform(width / baseWidth, 0, 0, height / baseHeight, 0, 0);
    context.imageSmoothingQuality = 'high';
    context.clearRect(0, 0, baseWidth, baseHeight);
    if (clip) {
      context.drawImage(clip, 0, 0, spec.width, spec.height);
    } else {
      const slot = index % (hd ? detailPage : spec.page), columns = hd ? detailColumns : spec.columns;
      const sw = spec.width * (hd ? 2 : 1), sh = spec.height * (hd ? 2 : 1);
      context.drawImage(image, slot % columns * sw, Math.floor(slot / columns) * sh, sw, sh,
        spec.left || 0, spec.top || 0, spec.width, spec.height);
    }
    const scale = clip || hd ? '4' : '2';
    if (canvas.dataset.sourceScale !== scale) canvas.dataset.sourceScale = scale;
    painted.set(context, { image, index: paintedIndex, density });
    return true;
  }
  function clear(context) {
    context.resetTransform();
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    painted.delete(context);
  }
  return { draw, clear, resize, warm, pauseStandby: standby.pause,
    get hasStandbyLoop() { return highResolution && standby.drawing; } };
}
