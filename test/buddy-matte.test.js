import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

// Across these frames the flower closes the gap under Buddy's visor. This
// background point must stay transparent while neighboring dark details stay solid.
test('待场收花时，两档动作图都保留透明空隙和原版面罩', async () => {
  for (const [scale, cells, columns, prefix] of [[4, 24, 6, 'play-hd'], [2, 80, 10, 'play']]) {
    const size = 108 * scale;
    const path = new URL(`../public/assets/buddy-${prefix}-${Math.floor(354 / cells)}.webp`, import.meta.url);
    const { data, info } = await sharp(fileURLToPath(path)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    function alpha(frame, x, y) {
      const slot = frame % cells;
      const px = slot % columns * size + Math.floor(x * scale / 4);
      const py = Math.floor(slot / columns) * size + Math.floor(y * scale / 4);
      return data[(py * info.width + px) * 4 + 3];
    }
    for (const frame of [349, 351, 353, 354, 355, 358, 359]) {
      // Lanczos downsampling can leave one alpha level at the edge of the opening.
      assert(alpha(frame, 230, 255) <= 1, '花与手臂之间应透出舞台底色');
      for (const [x, y] of [[120, 180], [140, 262], [290, 212]])
        assert.equal(alpha(frame, x, y), 255, '面罩、毛衣和红花属于主体');
    }
  }
});
