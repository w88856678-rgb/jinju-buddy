// Keep the shared address in the address bar while the Mac's tunnel can move.
const directory = './connection.json';
const fallbackDirectory = 'https://raw.githubusercontent.com/w88856678-rgb/jinju-buddy/main/docs/connection.json';
const status = document.getElementById('connection');
const message = document.getElementById('message');
const mount = document.getElementById('screen');
const options = new URLSearchParams(location.search);
const looks = ['dark', 'overlay-light', 'blue', 'overlay'];
const look = looks.includes(options.get('look')) ? options.get('look') : 'dark';
let current, failures = 0, running = false, timer;
let fallbackAt = 0;

async function json(url, timeout = 5000) {
  const target = new URL(url, location.href);
  target.searchParams.set('t', Date.now());
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(target, { credentials: 'omit', signal: controller.signal });
    if (!response.ok) throw new Error('unavailable');
    return await response.json();
  } finally { clearTimeout(timeoutId); }
}
function valid(entry) {
  return entry?.audienceOnly === true && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(entry.origin) &&
    /^[a-z0-9-]{1,64}$/.test(entry.event);
}
function saved() {
  try { return JSON.parse(localStorage.getItem('jinju-audience-route')); } catch { return null; }
}
async function live(entry) {
  if (!valid(entry)) return false;
  try {
    const health = await json(entry.origin + '/audience-health');
    return health.service === 'jinju-audience' && health.event === entry.event && !!health.instance;
  } catch { return false; }
}
function show(entry) {
  if (current?.origin !== entry.origin || current.event !== entry.event || !mount.firstChild) {
    const frame = document.createElement('iframe');
    frame.title = '现场金句与 Buddy 动效';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'no-referrer';
    frame.src = entry.origin + '/e/' + entry.event + '/stage?look=' + look;
    mount.replaceChildren(frame);
  }
  current = entry;
  failures = 0;
  status.hidden = true;
  try { localStorage.setItem('jinju-audience-route', JSON.stringify(entry)); } catch {}
}
async function check() {
  if (running) return;
  running = true;
  clearTimeout(timer);
  try {
    // A working origin stays on screen even when GitHub is busy rebuilding Pages.
    const known = current || saved();
    if (await live(known)) return show(known);
    const sources = [directory];
    if (Date.now() >= fallbackAt) {
      sources.push(fallbackDirectory);
      fallbackAt = Date.now() + 15000;
    }
    const entries = await Promise.all(sources.map(url => json(url).catch(() => null)));
    const seen = new Set();
    // If the CDN still serves the previous build, the repository can already have the new entry.
    for (const entry of entries) {
      if (!valid(entry) || seen.has(entry.origin) || entry.origin === known?.origin) continue;
      seen.add(entry.origin);
      if (await live(entry)) return show(entry);
    }
    if (++failures >= 2 || !current) {
      status.hidden = false;
      message.textContent = '正在重连现场，连上后会自动恢复。';
      // Disconnect the obscured display so the desk never counts its paint as a visible screen.
      mount.replaceChildren();
    }
  } finally {
    running = false;
    if (!document.hidden) timer = setTimeout(check, failures ? 5000 : 18000);
  }
}
document.getElementById('retry').onclick = check;
document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else check(); });
window.addEventListener('online', check);
window.addEventListener('pageshow', check);
check();
