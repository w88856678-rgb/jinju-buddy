import { displayProtocol } from './show-timing.js';

export const base = location.pathname.replace(/\/(control|stage)\/?$/, '');
let requiredProtocol = 0;
export const needsDisplayUpdate = () => requiredProtocol > displayProtocol;
function checkProtocol(value) {
  if (!Number.isSafeInteger(value) || value <= Math.max(requiredProtocol, displayProtocol)) return;
  requiredProtocol = value;
  window.dispatchEvent(new Event('buddy-update'));
}
export function reloadDisplay() {
  // A proxy can briefly serve mixed releases. Keep the page usable between attempts.
  const key = base + '/update/' + location.pathname.split('/').pop();
  try {
    const last = JSON.parse(sessionStorage.getItem(key));
    if (last?.protocol === requiredProtocol && Math.abs(Date.now() - last.at) < 60000) return;
    sessionStorage.setItem(key, JSON.stringify({ protocol: requiredProtocol, at: Date.now() }));
  } catch {}
  location.reload();
}
let clockOffset, bestTrip = Infinity, calibratedAt = -Infinity;
export const serverNow = () => clockOffset === undefined ? Date.now() : performance.now() + clockOffset;
function syncClock(timestamp, sent) {
  if (!Number.isFinite(timestamp)) return;
  const received = performance.now();
  const elapsed = sent && received - sent.monotonic;
  // A long-delayed response or a request spanning sleep supplies only a lower bound.
  const measured = sent && elapsed >= 0 && elapsed <= 3500 && Math.abs(Date.now() - sent.wall - elapsed) < 1000;
  const trip = measured ? elapsed : Infinity;
  const before = serverNow();
  if (clockOffset !== undefined) {
    // A pushed timestamp is a lower bound even without a round trip. After
    // sleep performance.now() can be many seconds behind a fresh publication.
    if (!measured && timestamp <= before + 50) return;
    // Keep the better sample while it still agrees with the server's interval.
    if (measured && trip > bestTrip && received - calibratedAt < 60000 &&
      before >= timestamp - 50 && before <= timestamp + trip + 50) return;
  }
  clockOffset = timestamp - received + (Number.isFinite(trip) ? trip / 2 : 0);
  bestTrip = trip;
  calibratedAt = received;
  if (Math.abs(before - serverNow()) > 15) window.dispatchEvent(new Event('buddy-clock'));
}
const paths = {
  hand: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v5c0 4.5-2.7 7-6.4 7-2.2 0-3.7-.9-5-2.6l-4-5.5a1.6 1.6 0 0 1 2.5-2zM3 5l1 2m15-5 1 2"/>',
  standby: '<path d="M4 12a8 8 0 1 0 2-5.3L3 9m0-5v5h5"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke-width="1"/>',
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  external: '<path d="M7 17 18 6M9 6h9v9"/>',
  pen: '<path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4"/>',
  send: '<path d="m21 3-7 18-3-8-8-3 18-7ZM11 13 21 3"/>',
  wave: '<path d="M2 10v4m4-7v10m4-14v18m4-16v14m4-11v8m4-6v4"/>',
  play: '<path d="M7 4.5 19 12 7 19.5Z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<path d="M8 5.5v13m8-13v13" stroke-width="4.5" stroke-linecap="round"/>',
  paste:
    '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M8.5 12h7m-7 4h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  users:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  copy: '<rect x="8" y="8" width="11" height="13" rx="2"/><path d="M15 8V4H4v12h4"/>',
  qr: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h2v3h-2zm5 0h2v3m-3 2h3v2h-7v-2"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  undo: '<path d="m9 5-5 5 5 5m-5-5h10a6 6 0 0 1 0 12" transform="translate(0 -1)"/>',
  notes: '<path d="M5 3h11l3 3v15H5zM8 9h7m-7 4h8m-8 4h5"/>',
  sort: '<path d="M4 6h16M4 12h11M4 18h6"/>',
};
export function decorate(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      (paths[el.dataset.icon] || '') +
      '</svg>';
  });
}
export async function api(path, method = 'GET', data, signal) {
  const options = { method, cache: 'no-store' };
  if (signal) options.signal = signal;
  if (data !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    if (path === 'publish') options.headers['X-Buddy-Display'] = String(displayProtocol);
    options.body = JSON.stringify(data);
  }
  const sent = { monotonic: performance.now(), wall: Date.now() };
  const r = await fetch(base + '/api/' + path, options);
  let result;
  try {
    result = await r.json();
  } catch (error) {
    if (signal?.aborted) throw signal.reason || error;
    throw new Error('后台连接中断，请稍后重试');
  }
  checkProtocol(result.displayProtocol);
  if (!r.ok) throw Object.assign(new Error(result.error), { status: r.status });
  if (Number.isFinite(result.serverNow)) syncClock(result.serverNow, sent);
  else if (path === 'publish' && r.headers.has('X-Buddy-Server-Time')) syncClock(Number(r.headers.get('X-Buddy-Server-Time')), sent);
  // Older servers omit serverNow from publish responses. Never use an old
  // history item's timestamp to initialize the clock or wind it back.
  else if (clockOffset !== undefined) syncClock(result.screen?.publishedAt);
  return result;
}
export async function timedApi(path, timeoutMs, method = 'GET', data) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await api(path, method, data, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new DOMException('后台响应超时', 'TimeoutError');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
export function socketUrl(role) {
  const url = new URL(base + '/live', location.origin);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('role', role);
  if (role === 'stage' || role === 'control') url.searchParams.set('display', String(displayProtocol));
  return url.href;
}
export function connect(role, onMessage, onStatus) {
  let ws,
    delay = 400,
    timer,
    stopped = false;
  let clockProbe;
  function refreshClock() {
    if (!clockProbe) clockProbe = timedApi('time', 3500)
      .catch(() => {}).finally(() => { clockProbe = undefined; });
  }
  function open() {
    if (stopped || ws?.readyState === WebSocket.CONNECTING || ws?.readyState === WebSocket.OPEN) return;
    clearTimeout(timer);
    const socket = ws = new WebSocket(socketUrl(role));
    socket.onopen = () => {
      delay = 400;
      onStatus(true);
      refreshClock();
    };
    socket.onmessage = (e) => {
      if (socket !== ws || stopped) return;
      try {
        const message = JSON.parse(e.data);
        checkProtocol(message.displayProtocol);
        syncClock(message.serverNow);
        if (serverNow() - message.serverNow > 1500) refreshClock();
        onMessage(message);
      } catch (error) {
        console.error('无法更新显示', error.name);
      }
    };
    socket.onclose = () => {
      if (socket !== ws || stopped) return;
      onStatus(false);
      timer = setTimeout(open, delay);
      delay = Math.min(delay * 1.6, 5000);
    };
    socket.onerror = () => socket.close();
  }
  function resume() {
    if (stopped || document.hidden) return;
    if (ws?.readyState === WebSocket.OPEN) refreshClock();
    else open();
  }
  document.addEventListener('visibilitychange', resume);
  document.addEventListener('resume', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', resume);
  window.addEventListener('online', resume);
  open();
  return {
    send: (data) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
    },
    stop: () => {
      stopped = true;
      document.removeEventListener('visibilitychange', resume);
      document.removeEventListener('resume', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('online', resume);
      clearTimeout(timer);
      ws?.close();
    },
  };
}
export const imageUrl = (id) => base + '/qr/' + id + '.png';
export function op() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (v) => v.toString(16).padStart(2, '0')).join('');
}
