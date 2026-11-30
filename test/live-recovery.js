// A stale pre-sleep estimate on the desk and two projectors, followed by a lost POST response.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { testApp, until } from './support.js';

const app = await testApp();
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let browser;
try {
  browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
  let resumed = false;
  let releaseProbe;
  const delayedProbe = new Promise(resolve => { releaseProbe = resolve; });
  const errors = [];
  async function openPage(role, skew) {
    const page = await browser.newPage({ viewport: role === 'stage' ? { width: 512, height: 128 } : { width: 1280, height: 900 } });
    page.on('pageerror', e => errors.push(e.message));
    function calibrate(message) {
      if (!resumed && Number.isFinite(message.serverNow)) message.serverNow += skew;
      return message;
    }
    await page.route(/\/api\/(stage|control|time)$/, async route => {
      if (resumed && skew > 0) await delayedProbe;
      const response = await route.fetch();
      await route.fulfill({ response, json: calibrate(await response.json()) });
    });
    await page.routeWebSocket(/\/live\?role=/, client => {
      const upstream = client.connectToServer();
      upstream.onMessage(raw => client.send(JSON.stringify(calibrate(JSON.parse(raw)))));
    });
    await page.goto(app.url + '/' + role);
    await page.waitForFunction(async offset => {
      const { serverNow } = await import('/static/ui.js');
      return Math.abs(serverNow() - Date.now() - offset) < 1000;
    }, skew);
    return page;
  }
  const desk = await openPage('control', -109000);
  await desk.locator('#no-projector').waitFor();
  assert.equal(await desk.locator('#stage-link-label').innerText(), '本机预览');
  assert(await desk.getByRole('button', { name: '复制本机观众屏地址' }).isEnabled());
  const screens = await Promise.all([openPage('stage', -109000), openPage('stage', 50000)]);
  const receipt = async (n, version) => {
    const s = await (await app.call('control')).json();
    return s.online === 2 && s.screen.version === version && s.ackVersion === version && s.displayed === n;
  };
  await until(() => receipt(2, 0));
  assert(await desk.locator('#no-projector').isHidden());
  await desk.evaluate(() => {
    window.badges = [];
    const badge = document.querySelector('#on-air');
    new MutationObserver(() => {
      const n = badge.textContent.match(/(\d+) 秒/);
      if (n) window.badges.push(Number(n[1]));
    }).observe(badge, { childList: true, subtree: true });
  });
  resumed = true;
  const text = '先把问题听清楚';
  await desk.locator('#quote').fill(text);
  await desk.locator('#manual-send').click();
  await until(() => receipt(1, 1));
  assert.equal(await screens[1].locator('.scene').getAttribute('data-kind'), 'idle');
  releaseProbe();
  await until(() => receipt(2, 1));
  for (const page of screens) assert.equal(await page.locator('.led-quote').textContent(), text);
  const maxBadge = await desk.evaluate(() => Math.max(...window.badges));
  assert.equal(maxBadge, 10);
  const published = app.store.screen().publishedAt;
  await until(() => receipt(2, 2), 12500);
  const deadlineMs = app.store.screen().publishedAt - published;
  assert(Math.abs(deadlineMs - 10000) < 250);
  for (const page of screens) assert.equal(await page.locator('.scene').getAttribute('data-kind'), 'idle');

  // The backend commits the first POST, while its HTTP response never reaches the desk.
  let releaseReply;
  const heldReply = new Promise(resolve => { releaseReply = resolve; });
  const requests = [];
  await desk.route('**/api/publish', async route => {
    requests.push(route.request().postDataJSON().op);
    const response = await route.fetch();
    if (requests.length === 1) await heldReply;
    await route.fulfill({ response }).catch(() => {});
  });
  await desk.locator('#quote').fill('每一步都要有回应');
  await desk.locator('#manual-send').click();
  await until(() => receipt(2, 3));
  const firstTime = app.store.screen().publishedAt;
  await desk.getByText(/等待后台确认超时/).waitFor({ timeout: 8500 });
  await desk.locator('#manual-send').click();
  await until(() => requests.length === 2);
  releaseReply();
  await until(() => desk.locator('#manual-send').isEnabled());
  assert.equal(requests[0], requests[1]);
  assert.equal(app.store.screen().publishedAt, firstTime);
  assert(await receipt(2, 3));
  await Promise.all(screens.map(page => page.close()));
  await desk.locator('#no-projector').waitFor();

  // One operator Mac, one audience output. Inspect Chrome's actual window IDs.
  const context = desk.context();
  const opened = context.waitForEvent('page');
  await desk.locator('#open-stage').click();
  const projector = await opened;
  await projector.locator('.scene').waitFor();
  async function windowId(page) {
    const session = await context.newCDPSession(page);
    try { return (await session.send('Browser.getWindowForTarget')).windowId; }
    finally { await session.detach(); }
  }
  const deskWindow = await windowId(desk);
  assert.notEqual(await windowId(projector), deskWindow);
  await desk.bringToFront();
  await desk.locator('#open-stage').click();
  assert.equal(context.pages().length, 2);
  await desk.bringToFront();
  await desk.locator('#quote').fill('把每一次回应送到现场');
  await desk.locator('#manual-send').click();
  const ballotOpened = context.waitForEvent('page');
  await desk.evaluate(() => window.open('about:blank', '_blank'));
  const ballot = await ballotOpened;
  await ballot.bringToFront();
  assert.equal(await windowId(ballot), deskWindow);
  await until(async () => {
    const s = await (await app.call('control')).json();
    return s.screen.text === '把每一次回应送到现场' && s.displayed === 1 && s.online === 1 && s.ackVersion === s.screen.version;
  });
  assert.equal(await projector.locator('.led-quote').textContent(), '把每一次回应送到现场');
  assert(await projector.evaluate(() => !document.hidden));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ maxBadge, deadlineMs, recoveredScreens: 2, reusedOp: true, separateProjectorWindow: true, sameMacReceipt: '1/1' }));
} finally {
  await browser?.close();
  await app.cleanup();
}
