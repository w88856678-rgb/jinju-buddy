// The full native idle performance fits in one file. Verify decoded alpha before
// using it: some browsers advertise VP9 support but discard its transparency.
export function createStandbyLoop(frameCount, frameMs) {
  const duration = frameCount * frameMs / 1000;
  let video, loading = false, ready = false, drawing = false, unsupported = false, retryAt = 0;
  let align = true, lastTime = -1, lastProgress = 0;
  function discard() {
    ready = drawing = false;
    align = true;
    if (video) {
      video.pause();
      URL.revokeObjectURL(video.src);
      video.removeAttribute('src');
      video.load();
      video = undefined;
    }
  }
  async function prepare() {
    if (loading || ready || unsupported || performance.now() < retryAt) return;
    const candidate = document.createElement('video');
    if (!candidate.canPlayType('video/webm; codecs="vp9"')) { unsupported = true; return; }
    loading = true;
    try {
      const response = await fetch('/jinju-buddy/live/assets/buddy-standby-native-v1.webm');
      if (!response.ok) throw new Error('standby download');
      const file = await response.blob();
      video = candidate;
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      const loaded = new Promise((resolve, reject) => {
        candidate.onloadeddata = resolve;
        candidate.onerror = reject;
      });
      candidate.src = URL.createObjectURL(file);
      await loaded;
      candidate.onloadeddata = candidate.onerror = null;
      const probe = document.createElement('canvas');
      probe.width = probe.height = 1;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, 1, 1, 0, 0, 1, 1);
      if (ctx.getImageData(0, 0, 1, 1).data[3] > 2 ||
          video.videoWidth !== 432 || Math.abs(video.duration - duration) > .05) {
        unsupported = true;
        discard();
      } else {
        ready = true;
      }
    } catch {
      discard();
      retryAt = performance.now() + 15000;
    } finally {
      loading = false;
    }
  }
  function frame(index) {
    if (!ready) { void prepare(); return null; }
    const now = performance.now();
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      lastProgress = now;
    } else if (!video.seeking && now - lastProgress > 600) {
      align = true; // Recover a decoder that stopped advancing.
    }
    // Align on joins, cue changes, and resume. Once rolling, the movie's own
    // 25 fps clock keeps the idle performance smooth through network clock updates.
    if (align && !video.seeking) {
      const target = index * frameMs / 1000;
      const delta = Math.abs(target - video.currentTime);
      if (Math.min(delta, duration - delta) > frameMs / 1000) video.currentTime = target;
      lastProgress = now;
      align = false;
    }
    if (video.paused) {
      const playing = video;
      playing.play().catch(error => {
        if (video === playing && error.name !== 'AbortError') { unsupported = true; discard(); }
      });
    }
    drawing = !video.seeking && video.readyState >= 2;
    return drawing ? video : null;
  }
  function pause() {
    drawing = false;
    align = true;
    video?.pause();
  }
  return { frame, pause, get drawing() { return drawing; } };
}
