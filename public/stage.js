import { base, connect, needsDisplayUpdate, reloadDisplay, serverNow, timedApi } from './ui.js';
import { newScreenId } from './display-assets.js';
import { createScene } from './scene.js';
import { stageLook } from './led-layout.js';
import { quoteRemaining, waveActive } from './show-timing.js';

const options = new URLSearchParams(location.search);
document.body.dataset.look = stageLook(options.get('look'));
document.body.toggleAttribute('data-native', options.get('native') === '1');
const stage = document.getElementById('stage');
const scene = createScene(stage, true);
const viewer = newScreenId();
document.title += ' · ' + viewer.slice(0, 4).toUpperCase();
const status = document.getElementById('stage-status');
let latest = -1, lastScreen, retry;
let checkTimer, checking = false;
let receiptKey, receiptTimer, proof, sequence = 0, confirmed = false;
function notePaint(version) {
  if (proof?.version === version) return;
  proof = { type: 'displayed', version, seq: ++sequence };
  confirmed = false;
  live.send(proof);
  clearTimeout(receiptTimer);
  receiptTimer = setTimeout(() => {
    if (proof?.version === version && receiptKey && !confirmed) checkScreen();
  }, 450);
}
function safeToUpdate(screen) {
  return needsDisplayUpdate() && screen.kind === 'idle' && !waveActive(screen.buddyCue, serverNow()) &&
    !document.fullscreenElement && !document.hidden;
}
async function render(message) {
  const screen = message.screen;
  if (!screen || screen.version < latest) return;
  latest = screen.version;
  lastScreen = message;
  if (proof?.version !== screen.version) proof = undefined;
  clearTimeout(retry);
  try {
    if (!(await scene.show(screen)) || document.hidden) return;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!document.hidden && screen.version === latest && (screen.kind !== 'quote' || quoteRemaining(screen, serverNow()) > 0))
      notePaint(screen.version);
  } catch (error) {
    if (screen.version !== latest) return;
    status.textContent = error.message;
    if (!error.overflow) retry = setTimeout(() => render(lastScreen), 1800);
  }
}
// A socket can look connected for longer than a quote lives. A small snapshot
// recovers a missed publication without replaying a version already on screen.
async function checkScreen() {
  clearTimeout(checkTimer);
  if (checking || document.hidden) return;
  checking = true;
  try {
    // Confirm the paint over HTTP if either direction of the socket missed it.
    const sent = !confirmed && receiptKey && proof;
    const state = sent ? await timedApi('stage/receipt', 3500, 'POST', { ...sent, key: receiptKey }) : await timedApi('stage', 3500);
    if (sent && sent === proof && state.received) confirmed = true;
    if (state.screen.version >= latest && safeToUpdate(state.screen)) reloadDisplay();
    if (!document.hidden && (state.screen.version > latest || scene.missingQuote(state.screen))) render(state);
  } catch {
    // The socket and the next check can independently restore the current state.
  } finally {
    checking = false;
    if (!document.hidden) checkTimer = setTimeout(checkScreen, 1500);
  }
}
const live = connect('stage', (m) => {
    if (m.type === 'prepare-qr' && !document.hidden) {
      const url = m.png ? URL.createObjectURL(new Blob([Uint8Array.from(atob(m.png), c => c.charCodeAt(0))], {type:'image/png'})) : undefined;
      scene.prepareQr(m.image, url).then(() => live.send({type:'qr-prepared',token:m.token}))
        .catch(() => {}).finally(() => { if (url) URL.revokeObjectURL(url); });
    }
    if (m.type === 'receipt' && proof && m.seq === proof.seq && m.version === proof.version) confirmed = true;
    if (m.type === 'screen') {
      if (m.receiptKey) {
        receiptKey = m.receiptKey;
        proof = undefined;
        confirmed = false;
        if (document.hidden) reportHidden();
      }
      render(m);
    }
  },
  (online) => {
    receiptKey = undefined;
    proof = undefined;
    confirmed = false;
    status.textContent = online ? '实时连线' : '正在重连';
    if (online) {
      reportAssets();
      scene.greetingReady.then(() => live.send({ type: 'greeting-ready' }));
    } else checkScreen();
  });
function reportAssets() {
  live.send({ type: 'display-assets', id: viewer, assets: scene.assets, prepare:true });
}
scene.onAssets(reportAssets);
checkScreen();
window.addEventListener('buddy-clock', () => queueMicrotask(() => {
  if (!document.hidden && scene.missingQuote(lastScreen?.screen)) render(lastScreen);
}));
window.addEventListener('online', checkScreen);
window.addEventListener('pageshow', checkScreen);
function reportHidden() {
  proof = undefined;
  confirmed = false;
  const notice = { type: 'hidden', seq: ++sequence };
  live.send(notice);
  if (receiptKey) fetch(base + '/api/stage/receipt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...notice, key: receiptKey }), keepalive: true,
  }).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(checkTimer);
    reportHidden();
  } else {
    checkScreen();
    if (lastScreen) render(lastScreen);
  }
});
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { status.textContent = '可使用浏览器全屏'; }
}
stage.addEventListener('dblclick', fullscreen);
document.addEventListener('keydown', (event) => {
  if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'f')
    fullscreen();
});
