// Set the audience clock from the Mac via the latest cloud response.
// performance.now() also handles a spectator whose wall clock is set minutes ahead.
let origin,
  bestTrip = Infinity,
  calibratedAt = -Infinity;
export const serverNow = () => (origin === undefined ? Date.now() : performance.now() + origin);
export function setClock(value, elapsed, processing = 0) {
  if (!Number.isFinite(value)) return;
  const trip = Math.max(0, elapsed - processing);
  const before = serverNow();
  const now = performance.now();
  if (
    origin !== undefined &&
    trip >= bestTrip &&
    now - calibratedAt < 60000 &&
    before >= value - 50 &&
    before <= value + trip + 75
  )
    return;
  origin = value + Math.min(trip / 2, 1000) - now;
  bestTrip = trip;
  calibratedAt = now;
  if (Math.abs(before - serverNow()) > 75) window.dispatchEvent(new Event('buddy-clock'));
}
let currentQr;
export const imageUrl = () => currentQr;
export function setQr(bytes) {
  if (currentQr) URL.revokeObjectURL(currentQr);
  currentQr = bytes ? URL.createObjectURL(bytes) : undefined;
}
