import { createScene } from './live/scene.js?v=motion-cues-5';
import { motionAssets, newScreenId } from './live/display-assets.js?v=motion-cues-5';
import { stageLook } from './live/led-layout.js';
import { setClock, serverNow, setQr } from './live/ui.js?v=motion-cues-5';
import { quoteRemaining } from './live/show-timing.js?v=motion-cues-5';

const query = new URLSearchParams(location.search);
// Older cached shells may still load this module separately.
if (!window.buddyFeed) await import('./audience-connect.js');
const feed = window.buddyFeed;
const remote = feed.remote;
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
let pending;
// Presence is independent of a display acknowledgement. Only paint() assigns a nonnegative version.
function receipt(visible = !document.hidden && connected) {
  lastReceipt = Date.now();
  fetch(remote + '/view/' + viewer, {
    method: 'POST', credentials: 'omit', keepalive: true,
    body: JSON.stringify({ seq: ++seq, version: drawn, visible,
      warm: Boolean(scene.assets & motionAssets.hello), assets: scene.assets }),
  }).catch(() => {});
}
scene.onAssets(() => { if (connected && !document.hidden) receipt(); });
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
    let file = inlineQr(screen.qrPng);
    if (!file) {
      const response = await fetch(remote + '/qr/' + screen.image, {
        credentials:'omit', signal:AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error('二维码暂未加载');
      file = await response.blob();
    }
    if (version !== latest || !connected) return;
    setQr(file);
    imageId = screen.image;
  }
  if (version !== latest || !(await scene.show(screen))) return;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (
    version !== latest ||
    !connected || document.hidden ||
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
function update() {
  const packet = feed.current;
  if (document.hidden) return;
  if (packet.status !== 'live') {
    const label = packet.status === 'offline' ? '现场信号暂时中断，恢复后自动显示。' :
      packet.status === 'reconnecting' ? '正在重连现场…' : '正在连接现场…';
    offline(label);
    return;
  }
  const { state, received, elapsed } = packet;
  setClock(state.serverNow + performance.now() - received, elapsed, state.processingMs);
  const screen = state.screen;
  if (screen.version < latest) { location.reload(); return; }
  connected = true;
  overlay.hidden = true;
  if (screen.version !== latest) { latest = screen.version; drawn = -1; }
  if ((drawn !== latest || scene.missingQuote(screen)) && pending !== latest) {
    pending = latest;
    paint(screen).catch(() => {}).finally(() => {
      if (pending === screen.version) pending = undefined;
    });
  }
  if (Date.now() - lastReceipt > 5000) receipt();
}
function hide() {
  drawn = -1;
  connected = false;
  receipt(false);
}
window.addEventListener('buddy-feed', update);
document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });
window.addEventListener('pagehide', hide);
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
// Start the original standby animation while waiting for the first live snapshot.
if (feed.current.status !== 'live') void scene.show({ kind:'idle', version:0, publishedAt:0 });
update();
