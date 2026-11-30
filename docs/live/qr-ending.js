import { imageUrl, serverNow } from './ui.js?v=hd-ready-3';
import { ledQr } from './led-qr.js';

// In the approved 25 fps film Buddy starts the downstroke at 2 s
// and the flower reaches its lowest point on frame 54 (zero based).
const frameMs = 40, lastFrame = 124;
const landingFrame = 54, revealStart = 2000, revealFull = landingFrame * frameMs;

export function createQrEnding(host, animate, reduce, painter) {
  const actor = host.querySelector('.led-qr-buddy');
  const summary = host.querySelector('.led-summary');
  const code = host.querySelector('.led-code');
  const context = actor.getContext('2d');
  let active, raf;

  function paint() {
    raf = undefined;
    if (!active) return;
    if (document.hidden) {
      active.landingPending = false;
      return;
    }
    // Joining mid-show, a late image, or a clock adjustment must never replay the landing.
    const elapsed = active.elapsed = Math.max(active.elapsed, serverNow() - active.started);
    const reveal = animate && !reduce.matches;
    const moving = active.motion && reveal;
    let frame = moving ? Math.min(lastFrame, Math.floor(elapsed / frameMs)) : lastFrame;
    if (active.landingPending && elapsed >= revealFull) {
      active.landingPending = false;
      // Present the contact pose for one film frame even if the browser skipped
      // a paint during the downstroke. A late join or a long interruption catches up.
      if (moving && elapsed - revealFull < revealFull - revealStart)
        active.holdLandingUntil = elapsed + frameMs;
    }
    if (moving && elapsed < active.holdLandingUntil) frame = landingFrame;
    if (context) {
      if (active.motion && painter.draw(context, 'summary', frame)) active.frame = frame;
      else if (painter.hold(context, 'summary') && active.frame < 0) active.frame = lastFrame;
      if (active.frame >= 0 && actor.dataset.frame !== String(active.frame)) actor.dataset.frame = String(active.frame);
    }
    if (moving && active.ready && active.frame >= 0 && elapsed < revealFull) active.landingPending = true;
    const progress = reveal ? (elapsed - revealStart) / (revealFull - revealStart) : Number(elapsed >= revealFull);
    const opacity = active.ready ? Math.max(0, Math.min(1, progress)) : 0;
    if (opacity !== active.opacity) {
      summary.style.opacity = String(opacity);
      active.opacity = opacity;
    }
    if (opacity === 1 && active.resolve) {
      active.resolve(true);
      active.resolve = undefined;
    }
    if (elapsed < (moving ? lastFrame * frameMs : revealFull)) raf = requestAnimationFrame(paint);
  }

  function refresh() {
    cancelAnimationFrame(raf);
    paint();
  }
  function stop() {
    cancelAnimationFrame(raf);
    active?.resolve?.(false);
    active = undefined;
  }
  function show(screen) {
    stop();
    summary.style.opacity = '0';
    code.replaceChildren();
    delete actor.dataset.frame;
    if (context) painter.clear(context);
    return new Promise((resolve, reject) => {
      const run = active = { started: screen.publishedAt, elapsed: 0, frame: -1, opacity: 0,
        motion: animate && painter.ready('summary'), landingPending: false, holdLandingUntil: 0, ready: false, resolve };
      refresh();
      ledQr(imageUrl(screen.image)).then(({ tile }) => {
        if (active !== run) return;
        tile.dataset.image = screen.image;
        code.replaceChildren(tile);
        run.ready = true;
        refresh();
      }).catch(error => { if (active === run) reject(error); });
    });
  }
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('buddy-clock', refresh);
  host.closest('.scene').addEventListener('buddy-resolution', refresh);
  host.closest('.scene').addEventListener('buddy-assets', refresh);
  reduce.addEventListener('change', refresh);
  return { show, stop };
}
