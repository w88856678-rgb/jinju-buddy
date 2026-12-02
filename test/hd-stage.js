// Real slow-network browser rehearsal. BUDDY_PUBLISHED=1 uses the published
// GitHub page and the rehearsal room in the production display relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { allMotionAssets } from '../public/display-assets.js';
import { motionLead, waveDuration } from '../public/show-timing.js';
import { readQr } from '../server/qr.js';
import { testApp, until } from './support.js';

const published = process.env.BUDDY_PUBLISHED === '1';
const stageUrl = 'https://w88856678-rgb.github.io/jinju-buddy/audience.html?room=rehearsal';
const app = await testApp();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
});
let publisher;
const errors = [], gates = new Set();
const widths = { 'idle-pose': 432, 'led-greeting': 384, 'quote-pose': 408, 'led-qr-buddy': 448 };
const watched = ['led-greeting', 'quote-pose', 'led-qr-buddy'];
try {
  if (published) {
    publisher = spawn(process.execPath, ['server/publish-audience.js'], {
      env: { ...process.env, BUDDY_SHARE_ROOM: 'rehearsal', BUDDY_SHARE_LOCAL_PORT: String(app.server.address().port) },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const stages = await Promise.all([1920, 3840].map(width => browser.newPage({ viewport: { width, height: width / 4 } })));
  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  await stages[1].route(/\/buddy-(?:hello-hd-13|film-hd-4|summary-hd-5)\.webp/, async route => {
    gates.add(new URL(route.request().url()).pathname.split('/').pop());
    await blocked;
    await route.continue().catch(() => {});
  });
  for (const [index, page] of stages.entries()) {
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {
      offline: false, latency: index ? 110 : 70, downloadThroughput: 12e6 / 8, uploadThroughput: 6e6 / 8,
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const trace = window.hdProof = { sources: {}, counts: {}, scenes: [], rolls: [], qr: [], held: 0 };
      const watched = ['idle-pose', 'quote-pose', 'led-greeting', 'led-qr-buddy'];
      const paint = CanvasRenderingContext2D.prototype.drawImage;
      const count = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        const name = this.canvas.className;
        if (watched.includes(name)) {
          if (trace.holdQuote && name === 'quote-pose' && image.naturalWidth > 408) {
            trace.held++;
            throw new DOMException('彩排模拟当前高清帧暂时缺失', 'InvalidStateError');
          }
          const width = image instanceof HTMLVideoElement ? image.videoWidth : args[2];
          (trace.sources[name] ||= new Set()).add(width);
          count(trace.counts, name);
        }
        return paint.call(this, image, ...args);
      };
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        if (this.classList.contains('led-quote-track'))
          trace.rolls.push({ duration: timing.duration, start: frames[0].transform, end: frames[1].transform });
        return animate.call(this, frames, timing);
      };
      let previous, full = false;
      function sample() {
        const scene = document.querySelector('.scene');
        if (scene && !document.hidden) {
          const buddy = scene.querySelector('.led-buddy');
          const words = scene.querySelector('.led-quote').textContent;
          const kind = buddy.dataset.motion === 'wave' ? 'wave' : scene.dataset.kind;
          const state = kind + '/' + words;
          if (previous !== state) {
            trace.scenes.push({ kind, words, at: Date.now() });
            previous = state;
          }
          const summary = scene.querySelector('.led-summary');
          const isFull = kind === 'qr' && getComputedStyle(summary).opacity === '1';
          if (isFull && !full) trace.qr.push({ at: Date.now(),
            frame: +scene.querySelector('.led-qr-buddy').dataset.frame,
            title: summary.querySelector('.led-qr-title').textContent,
            code: Boolean(summary.querySelector('.led-code canvas')) });
          full = isFull;
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
  }
  await Promise.all([desk.goto(app.url + '/control'), ...stages.map(page =>
    page.goto(published ? stageUrl : app.url + '/stage?look=dark', { waitUntil: 'domcontentloaded' }))]);
  const codes = await Promise.all(stages.map(async page => {
    await page.waitForFunction(() => / · [A-F0-9]{4}$/.test(document.title), null, { timeout: 30000 });
    return (await page.title()).slice(-4);
  }));
  const card = desk.locator('#display-assets');
  const extraQrFetches = [];
  if (published) for (const stage of stages) stage.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/v1/rehearsal/qr/')) extraQrFetches.push(request.url());
  });
  await card.waitFor({ timeout: 35000 });
  const firstRow = card.locator('li').filter({ hasText: codes[0] });
  const secondRow = card.locator('li').filter({ hasText: codes[1] });
  await firstRow.getByText('高清就绪', { exact: true }).waitFor({ timeout: 100000 });
  await secondRow.getByText(/加载中/).waitFor();
  await until(() => gates.size === 3, 30000);
  const labels = await card.locator('.display-assets-id span').allTextContents();
  assert.equal(labels.length, 2);
  assert(labels.every(label => label.startsWith(published ? '公网' : '本地')));
  await desk.getByText('2 / 2 屏回执', { exact: true }).waitFor({ timeout: 18000 });
  async function send(text) {
    await desk.locator('#quote').fill(text);
    await desk.locator('#manual-send').click();
    await Promise.all(stages.map(stage => stage.locator('.led-quote').getByText(text, { exact: true }).waitFor()));
    await desk.getByText('2 / 2 屏回执', { exact: true }).waitFor();
    return app.store.screen();
  }
  async function qr(index) {
    if (index === 0) {
      await desk.locator('#qr-file').setInputFiles('test/fixtures/qr-a.png');
      await desk.getByRole('button', { name: '上传并展示' }).click();
    } else await desk.getByRole('button', { name: '展示已存二维码', exact: true }).click();
    const results = await Promise.all(stages.map(async stage => {
      await stage.waitForFunction(n => window.hdProof.qr.length > n, index, { timeout: 15000 });
      return stage.evaluate(n => window.hdProof.qr[n], index);
    }));
    assert(results.every(item => item.code && item.title === '精彩时刻总结'));
    const timed = results.map(item => ({ ...item, sincePublish: item.at - app.store.screen().publishedAt }));
    console.log('QR', index, timed.map(q => ({ frame: q.frame, milliseconds: q.sincePublish })));
    return timed;
  }
  await send('先听反馈再改流程');
  const still = stages[1].locator('.quote-pose');
  await still.evaluate(canvas => {
    if (canvas.dataset.sourceScale !== '4') throw Error('冷屏未采用高清定帧');
  });
  const coldQuoteFrames = await stages[1].evaluate(() => window.hdProof.counts['quote-pose']);
  assert.equal(coldQuoteFrames, 1, '未加载完成的一屏用同一张高清定帧承接这次上屏');
  const fallbackQr = await qr(0);
  assert.equal(fallbackQr[1].frame, 124);
  assert.equal(fallbackQr[0].frame, 54);
  unblock();
  await desk.getByText('2 / 2 屏就绪', { exact: true }).waitFor({ timeout: 35000 });
  assert.equal(await stages[1].locator('.led-qr-buddy').getAttribute('data-frame'), '124', '这次二维码不重播递花动作');
  if (process.env.BUDDY_HD_SCREENSHOT) {
    await card.screenshot({ path: process.env.BUDDY_HD_SCREENSHOT });
  }
  await desk.locator('#clear').click();
  await stages[0].locator('.scene[data-kind="idle"]').waitFor();
  await desk.getByRole('button', { name: 'Buddy 打招呼' }).click();
  await Promise.all(stages.map(s => s.locator('.led-buddy[data-motion="wave"]').waitFor()));
  const wave = (await (await app.call('control')).json()).screen;
  await sleep(Math.max(0, wave.buddyCue.startsAt + waveDuration - Date.now() + 200));
  const first = await send('问题发现得更早');
  // Simulate a short missing frame after both screens had selected HD assets.
  const pixels = () => still.evaluate(c => c.toDataURL());
  await stages[1].waitForFunction(() => window.hdProof.counts['quote-pose'] > 6);
  await stages[1].evaluate(() => { window.hdProof.holdQuote = true; });
  const heldBefore = await pixels();
  await sleep(230);
  assert((await pixels()) === heldBefore, '高清帧暂缺时继续显示上一帧');
  assert((await stages[1].evaluate(() => window.hdProof.held)) > 0);
  await stages[1].evaluate(() => { window.hdProof.holdQuote = false; });
  const second = await send('把回访改成每周一次');
  assert(first.version < second.version);
  await Promise.all(stages.map(stage => stage.waitForFunction(() => window.hdProof.counts['quote-pose'] >= 25)));
  const readyQr = await qr(1);
  assert(readyQr.every(q => q.frame === 54));
  const expected = await readQr(await readFile('test/fixtures/qr-a.png'));
  await Promise.all(stages.map(async page => {
    const code = await page.locator('.led-code canvas').screenshot();
    assert.equal((await readQr(code)).target, expected.target);
  }));
  assert.deepEqual(extraQrFetches, [], '公网已在画面状态里收到可扫描的二维码');
  await desk.getByText('2 / 2 屏回执', { exact: true }).waitFor();
  const state = await (await app.call('control')).json();
  assert.equal(state.projectors.length, 2);
  assert(state.projectors.every(s => s.assets === allMotionAssets));
  const report = await Promise.all(stages.map(p => p.evaluate(() => ({
    ...window.hdProof, sources: Object.fromEntries(Object.entries(window.hdProof.sources).map(([k,v]) => [k, [...v]])),
  }))));
  for (const [i, proof] of report.entries()) {
    for (const [name, width] of Object.entries(widths)) assert.deepEqual(proof.sources[name], [width]);
    for (const name of watched) assert(proof.counts[name] >= 20, name + '应完整播放动态帧');
    assert(proof.rolls.some(r => r.duration === 180 && r.start === 'translateY(100%)' && r.end === 'translateY(0%)'));
    assert(Math.abs(readyQr[i].sincePublish - motionLead - 2160) < 180);
    assert(Math.abs(fallbackQr[i].sincePublish - motionLead - 2160) < 180);
  }
  const skew = (a, b) => Math.abs(a - b);
  const qrSkew = skew(readyQr[0].at, readyQr[1].at);
  const quoteSkew = skew(...report.map(p => p.scenes.find(v => v.words === second.text).at));
  const greetSkew = skew(...report.map(p => p.scenes.find(v => v.kind === 'wave').at));
  assert(qrSkew < 220 && quoteSkew < 1200 && greetSkew < 1200);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ published, hdReady: '2/2', receipts: '2/2', codeTimesMs: readyQr.map(q => q.sincePublish),
    fallbackCodeTimesMs: fallbackQr.map(q => q.sincePublish), qrSkew, quoteSkew, greetSkew,
    resolutionDrops: 0, sourceWidths: report.map(r => r.sources), frames: report.map(r => r.counts) }));
} finally {
  await browser.close();
  publisher?.kill('SIGTERM');
  await app.cleanup();
}
