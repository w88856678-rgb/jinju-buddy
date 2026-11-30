import { film } from './buddy-frames.js';
import { idleFrame, quotePose, waveActive } from './show-timing.js';
import { serverNow } from './ui.js?v=hd-ready-3';

export function createBuddyMotion(host, greetingCanvas, enabled, reducedMotion, painter) {
  function actor(className) {
    const canvas = document.createElement('canvas');
    canvas.className = className;
    canvas.width = canvas.height = film.cell;
    canvas.setAttribute('aria-hidden', 'true');
    host.append(canvas);
    return canvas.getContext('2d');
  }
  const idle = actor('idle-pose'), thought = actor('quote-pose');
  const frame = greetingCanvas.parentElement;
  const greeting = film.greeting;
  const greet = greetingCanvas.getContext('2d');
  greetingCanvas.width = greetingCanvas.height = greeting.cell;
  greetingCanvas.style.width = greetingCanvas.style.height = greeting.cell / greeting.scale + 'px';
  greetingCanvas.style.top = greeting.top / greeting.scale + 'px';
  let screen = { kind: 'idle' }, raf;
  let wave, quote, awaitingWave;

  host.dataset.motion = 'still';

  function wake() {
    if (!raf && !document.hidden && screen.kind !== 'qr' && enabled) raf = requestAnimationFrame(paint);
  }

  function finishWave(displayed) {
    awaitingWave?.(displayed);
    awaitingWave = undefined;
  }

  function showIdleStill() {
    if (!idle || !painter.hold(idle, 'play')) return false;
    host.setAttribute('data-ready', '');
    return true;
  }

  function drawGreeting(cue, now) {
    const elapsed = now - cue.startsAt;
    if (elapsed < -140) return false;
    if (wave?.start !== cue.startsAt) {
      wave = { start: cue.startsAt, animate: Boolean(greet && painter.ready('hello')), index: -1 };
      if (greet) painter.clear(greet);
    }
    if (wave.animate) {
      const index = Math.max(0, Math.floor(elapsed / film.frameMs));
      if (wave.index !== index && painter.draw(greet, 'hello', index)) {
        greetingCanvas.style.transform = 'translateX(' + greeting.x[index] / greeting.scale + 'px)';
        wave.index = index;
        frame.setAttribute('data-greeting-visible', '');
      }
    }
    if (elapsed < 0) return false;
    if (wave.index < 0) {
      if (!showIdleStill()) return false;
      host.removeAttribute('data-performing');
    }
    host.dataset.motion = 'wave';
    finishWave(true);
    return true;
  }

  function paint() {
    raf = undefined;
    if (document.hidden || screen.kind === 'qr') return;
    const now = serverNow(), cue = screen.buddyCue;
    const waving = screen.kind === 'idle' && waveActive(cue, now);
    if (waving && drawGreeting(cue, now)) {
      painter.pauseStandby();
      wake();
      return;
    }
    if (!waving) {
      frame.removeAttribute('data-greeting-visible');
      if (awaitingWave) finishWave(false);
    }
    if (reducedMotion.matches || !idle || !thought) {
      painter.pauseStandby();
      host.removeAttribute('data-ready');
      host.removeAttribute('data-performing');
      host.dataset.motion = 'still';
      if (waving) wake();
      return;
    }
    const pose = quotePose(screen, now);
    let performing = false;
    if (pose) {
      // Fast replacements share one gesture and its chosen assets.
      const start = screen.quoteRunAt ?? screen.publishedAt;
      if (quote?.start !== start) {
        quote = { start, animate: painter.ready('film') };
        painter.clear(thought);
      }
      performing = (quote.animate && painter.draw(thought, 'film', pose.frame)) || painter.hold(thought, 'film');
    }
    const playing = painter.draw(idle, 'play', idleFrame(cue, now));
    if (playing) host.setAttribute('data-ready', '');
    else showIdleStill();
    host.toggleAttribute('data-performing', performing);
    host.dataset.motion = performing ? pose.clip : playing ? 'play' : 'still';
    wake();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      painter.pauseStandby();
      frame.removeAttribute('data-greeting-visible');
      if (host.dataset.motion === 'wave') host.dataset.motion = 'still';
    } else {
      // Position the same source from its synchronized timestamp.
      if (wave) wave.index = -1;
      wake();
    }
  });
  reducedMotion.addEventListener('change', wake);
  window.addEventListener('buddy-clock', wake);
  return {
    playingGreeting: () => host.dataset.motion === 'wave',
    show(next) {
      finishWave(false);
      if (screen.version === undefined || screen.buddyCue?.playOrigin !== next.buddyCue?.playOrigin ||
          screen.buddyCue?.startsAt !== next.buddyCue?.startsAt) painter.pauseStandby();
      screen = next;
      const waving = enabled && screen.kind === 'idle' && waveActive(screen.buddyCue, serverNow());
      if (!waving) frame.removeAttribute('data-greeting-visible');
      if (screen.kind === 'qr') {
        painter.pauseStandby();
        cancelAnimationFrame(raf);
        raf = undefined;
        host.removeAttribute('data-performing');
        host.dataset.motion = 'still';
        return;
      }
      wake();
      if (waving) return new Promise(resolve => { awaitingWave = resolve; });
    },
  };
}
