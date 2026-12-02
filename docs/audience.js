import { createScene } from './live/scene.js?v=motion-cues-4';
import { motionAssets, newScreenId } from './live/display-assets.js?v=motion-cues-4';
import { stageLook, fontReady } from './live/led-layout.js';
import { setClock, serverNow, setQr } from './live/ui.js?v=motion-cues-4';
import { quoteRemaining } from './live/show-timing.js?v=motion-cues-4';

const query = new URLSearchParams(location.search);
const room = query.get('room') === 'rehearsal' ? 'rehearsal' : 'public-demo';
const remote = 'https://jinju-buddy-stage-sync.w88856678.chatgpt.site/v1/' + room;
const stage = document.getElementById('stage'),
  overlay = document.getElementById('connection'),
  message = document.getElementById('message');
document.body.dataset.look = stageLook(query.get('look'));
const scene = createScene(stage, true);
const viewer = newScreenId();
document.title += ' · ' + viewer.slice(0, 4).toUpperCase();
let latest = -1,
  drawn = -1,
  imageId,
  seq = 0,
  lastReceipt = 0,
  connected = false;
let checking = false,
  timer,
  failures = 0,
  pending;
async function get(suffix) {
  const res = await fetch(remote + suffix, {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error('服务暂时不可用');
  return res;
}
function receipt(visible = !document.hidden && connected) {
  lastReceipt = Date.now();
  fetch(remote + '/view/' + viewer, {
    method: 'POST',
    credentials: 'omit',
    keepalive: true,
    body: JSON.stringify({ seq: ++seq, version: drawn, visible, warm: Boolean(scene.assets & motionAssets.hello),
      assets: scene.assets }),
  }).catch(() => {});
}
scene.onAssets(() => {
  if (connected && !document.hidden) receipt();
});
function inlineQr(value) {
  if (typeof value !== 'string' || !value || value.length > 16000) return null;
  try {
    return new Blob([Uint8Array.from(atob(value), character => character.charCodeAt(0))], { type: 'image/png' });
  } catch {
    return null;
  }
}
async function paint(screen) {
  const version = screen.version;
  if (screen.kind === 'qr' && imageId !== screen.image) {
    const file = inlineQr(screen.qrPng) || await (await get('/qr/' + screen.image)).blob();
    if (version !== latest) return;
    setQr(file);
    imageId = screen.image;
  }
  if (screen.kind === 'quote') await fontReady;
  if (version !== latest || !(await scene.show(screen))) return;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (
    version !== latest ||
    document.hidden ||
    (screen.kind === 'quote' && quoteRemaining(screen, serverNow()) === 0)
  )
    return;
  drawn = version;
  receipt();
}
function offline(label) {
  if (connected) {
    connected = false;
    drawn = -1;
    receipt(false);
  }
  overlay.hidden = false;
  message.textContent = label;
}
async function update() {
  clearTimeout(timer);
  if (checking || document.hidden) return;
  checking = true;
  try {
    const start = performance.now();
    const state = await (await get('/state')).json();
    if (!state.online) {
      offline('现场信号暂时中断，恢复后会自动显示。');
      return;
    }
    setClock(state.serverNow, performance.now() - start, state.processingMs);
    failures = 0;
    connected = true;
    overlay.hidden = true;
    const screen = state.screen;
    // A restored Mac database can start a new sequence of screen versions.
    if (screen.version < latest) {
      location.reload();
      return;
    }
    if (screen.version !== latest) {
      latest = screen.version;
      drawn = -1;
    }
    if ((drawn !== latest || scene.missingQuote(screen)) && pending !== latest) {
      pending = latest;
      paint(screen)
        .catch(() => {})
        .finally(() => {
          if (pending === screen.version) pending = undefined;
        });
    }
    if (Date.now() - lastReceipt > 5000) receipt();
  } catch {
    if (++failures >= 2 || !connected) offline('正在重连现场，连上后会自动恢复。');
  } finally {
    checking = false;
    if (!document.hidden) timer = setTimeout(update, connected ? 700 : 2000);
  }
}
document.getElementById('retry').onclick = update;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(timer);
    drawn = -1;
    receipt(false);
  } else update();
});
window.addEventListener('pagehide', () => receipt(false));
window.addEventListener('pageshow', update);
window.addEventListener('online', update);
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {}
}
stage.ondblclick = fullscreen;
document.addEventListener('keydown', (e) => {
  if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') fullscreen();
});
update();
