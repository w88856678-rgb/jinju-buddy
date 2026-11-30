export const motionAssets = { play: 1, hello: 2, film: 4, summary: 8 };
export const allMotionAssets = 15;

export function assetMask(value) {
  return Number.isInteger(value) && value >= 0 && value <= allMotionAssets ? value : null;
}

export function newScreenId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}
