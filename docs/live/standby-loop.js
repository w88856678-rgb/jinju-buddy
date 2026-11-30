// Some browsers decode VP9 without preserving its transparency. Verify the
// actual frame before reporting the native idle loop ready.
export function createStandbyLoop(frameCount, frameMs) {
  const duration = frameCount * frameMs / 1000;
  let video, align = true, lastTime = -1, lastProgress = 0;

  async function preload() {
    const candidate = document.createElement('video');
    if (!candidate.canPlayType('video/webm; codecs="vp9"')) return false;
    const response = await fetch('/jinju-buddy/live/assets/buddy-standby-native-v1.webm', { signal: AbortSignal.timeout(90000) });
    if (!response.ok) throw new Error('standby download');
    const source = URL.createObjectURL(await response.blob());
    candidate.muted = true;
    candidate.playsInline = true;
    candidate.loop = true;
    try {
      const loaded = new Promise((resolve, reject) => {
        candidate.onloadeddata = resolve;
        candidate.onerror = reject;
      });
      candidate.src = source;
      await loaded;
      const probe = document.createElement('canvas');
      probe.width = 2;
      probe.height = 1;
      const context = probe.getContext('2d', { willReadFrequently: true });
      context.drawImage(candidate, 0, 0, 1, 1, 0, 0, 1, 1);
      context.drawImage(candidate, 160, 180, 1, 1, 1, 0, 1, 1);
      const pixels = context.getImageData(0, 0, 2, 1).data;
      if (pixels[3] > 2 || pixels[7] < 250 ||
          candidate.videoWidth !== 432 || Math.abs(candidate.duration - duration) > .05) return false;
      video = candidate;
      return true;
    } catch {
      return false;
    } finally {
      candidate.onloadeddata = candidate.onerror = null;
      if (video !== candidate) URL.revokeObjectURL(source);
    }
  }

  function frame(index) {
    if (!video || video.error) return null;
    const now = performance.now();
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      lastProgress = now;
    } else if (!video.seeking && now - lastProgress > 600) {
      align = true;
    }
    // Keep the clip on its own 25 fps clock between cue changes.
    if (align && !video.seeking) {
      const target = index * frameMs / 1000;
      const delta = Math.abs(target - video.currentTime);
      if (Math.min(delta, duration - delta) > frameMs / 1000) video.currentTime = target;
      lastProgress = now;
      align = false;
    }
    if (video.paused) video.play().catch(() => {});
    return !video.seeking && video.readyState >= 2 ? video : null;
  }

  function pause() {
    align = true;
    video?.pause();
  }

  return { preload, frame, pause };
}
