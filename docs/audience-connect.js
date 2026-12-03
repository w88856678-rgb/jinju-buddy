// Starts in the HTML head, before the renderer or any remote media is ready.
(() => {
  if (window.buddyFeed) return;
  const room = new URLSearchParams(location.search).get('room') === 'rehearsal' ? 'rehearsal' : 'public-demo';
  const remote = 'https://jinju-buddy-stage-sync.w88856678.chatgpt.site/v1/' + room;
  const backoff = [300, 700, 1500, 3000, 5000];
  let active, timer, misses = 0, lastClick = -Infinity;
  let current = { status: 'connecting' };

  function announce(value) {
    current = value;
    window.dispatchEvent(new Event('buddy-feed'));
  }

  async function read(replace = false) {
    if (document.hidden || (active && !replace)) return;
    clearTimeout(timer);
    active?.abort();
    const controller = active = new AbortController();
    const start = performance.now();
    const timeout = setTimeout(() => controller.abort(), misses ? 5500 : 3000);
    let next = 700;
    try {
      const response = await fetch(remote + '/state', {
        cache: 'no-store', credentials: 'omit', priority: 'high', signal: controller.signal,
      });
      if (!response.ok) throw Error('连接暂不可用');
      const state = await response.json();
      if (active !== controller || controller.signal.aborted) return;
      if (state.online === false) {
        misses++;
        next = backoff[Math.min(misses - 1, backoff.length - 1)];
        announce({ status:'offline' });
      } else {
        if (state.online !== true || !Number.isFinite(state.serverNow) ||
            !Number.isSafeInteger(state.screen?.version) || !['idle','quote','qr'].includes(state.screen.kind))
          throw Error('画面尚未就绪');
        misses = 0;
        const received = performance.now();
        announce({ status:'live', state, received, elapsed:received-start });
      }
    } catch {
      if (active !== controller) return;
      misses++;
      next = backoff[Math.min(misses - 1, backoff.length - 1)];
      if (misses >= 2 || current.status !== 'live') announce({ status:'reconnecting' });
    } finally {
      clearTimeout(timeout);
      if (active === controller) {
        active = undefined;
        if (!document.hidden) timer = setTimeout(read, next);
      }
    }
  }

  function suspend() {
    clearTimeout(timer);
    const previous = active;
    active = undefined;
    previous?.abort();
  }
  function retry() {
    const now = performance.now();
    if (now - lastClick < 400) return;
    lastClick = now;
    read(true);
  }
  window.buddyFeed = { remote, get current() { return current; }, retry };
  document.addEventListener('click', e => { if (e.target.closest?.('#retry')) retry(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspend();
    else read(true);
  });
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', e => { if (e.persisted) read(true); });
  window.addEventListener('online', () => read(true));
  read();
})();
