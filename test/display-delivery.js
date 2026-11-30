// Real browser windows, an isolated activity and a simulated Tencent microphone.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { displayProtocol } from '../public/show-timing.js';
import { mockCloud, testApp, until, wire } from './support.js';

const cloud = await mockCloud();
const app = await testApp({ dialAsr: cloud.dial.bind(cloud) });
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let browser;
try {
  browser = await chromium.launch({ ...(existsSync(chrome) ? { executablePath: chrome } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const desk = await browser.newPage({ permissions: ['microphone'] });
  const screens = await Promise.all([0, 1].map(() => browser.newPage({ viewport: { width: 512, height: 128 } })));
  const errors = [];
  for (const page of [desk, ...screens]) page.on('pageerror', e => errors.push(e.message));
  // Drop only this quote's WS receipts on the desk. Its HTTP status read must recover them.
  await desk.routeWebSocket(url => url.searchParams.get('role') === 'control', route => {
    const upstream = route.connectToServer();
    upstream.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'presence' && (msg.ackVersion === 1 || msg.ackVersion === 2)) return;
      if (msg.type === 'screen' && msg.screen.version === 2) return;
      route.send(raw);
    });
  });
  let droppedFrame = false, droppedReceipt = false, fallback = false;
  await screens[1].routeWebSocket(url => url.searchParams.get('role') === 'stage', route => {
    const upstream = route.connectToServer();
    upstream.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'screen' && msg.screen.version === 1) droppedFrame = true;
      else route.send(raw);
    });
    route.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'displayed' && msg.version === 1) droppedReceipt = true;
      else upstream.send(raw);
    });
  });
  screens[1].on('request', req => {
    if (req.url().endsWith('/stage/receipt') && req.postDataJSON().version === 1) fallback = true;
  });
  await Promise.all([desk.goto(app.url + '/control'), ...screens.map(p => p.goto(app.url + '/stage?native=1'))]);
  const receipt = (n, version) => until(async () => {
    const s = await (await app.call('display-status')).json();
    return s.screen.version === version && s.displayed === n;
  }, 5500);
  await receipt(2, 0);
  const oldStage = wire(app, 'stage');
  await oldStage.wait(msg => msg.type === 'screen');
  await desk.getByText('1 块观众屏仍在用旧版。', { exact: false }).waitFor();
  oldStage.ws.close();
  await desk.locator('#no-projector').waitFor({ state: 'hidden' });
  const quote = '把每一次回应送到现场';
  await desk.locator('#quote').fill(quote);
  await desk.locator('#manual-send').click();
  await receipt(2, 1);
  await desk.waitForFunction(() => document.querySelector('#receipt-count').textContent === '2 / 2 屏回执');
  const published = app.store.screen().publishedAt, recoveredMs = Date.now() - published;
  assert(droppedFrame && droppedReceipt && fallback && recoveredMs < 8000);
  for (const screen of screens) {
    assert.equal(await screen.locator('.led-quote').textContent(), quote);
    assert(await screen.locator('.led-quote span').first().evaluate(el => {
      const line = el.getBoundingClientRect(), panel = el.closest('.scene').getBoundingClientRect();
      return line.top >= panel.top && line.bottom <= panel.bottom;
    }));
  }
  await until(() => app.store.screen().kind === 'idle', 11000);
  const lifetimeMs = app.store.screen().publishedAt - published;
  await receipt(2, 2);
  await desk.waitForFunction(() => document.querySelector('#screen-status').textContent === '大屏正在待场');
  assert(Math.abs(lifetimeMs - 10000) < 250);
  assert.equal(app.store.history().filter(s => s.kind === 'quote').length, 1);

  // Upgrade becomes available while the operator is actually recording.
  let upgrade = false;
  const next = displayProtocol + 1;
  await desk.route('**/api/time', async route => {
    const response = await route.fetch();
    const clock = await response.json();
    await route.fulfill({ response, json: { ...clock, displayProtocol: upgrade ? next : displayProtocol } });
  });
  await desk.route('**/static/show-timing.js', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('export const displayProtocol = ' + displayProtocol,
      'export const displayProtocol = ' + next);
    await route.fulfill({ response, body });
  });
  await desk.locator('#quote').fill('');
  await desk.locator('#record').click();
  await until(() => cloud.connections[0]?.packets.length >= 3);
  cloud.connections[0].onEnd = () => cloud.connections[0].send({ final: 1 });
  const doc = await desk.evaluate(() => performance.timeOrigin);
  upgrade = true;
  await desk.evaluate(() => window.dispatchEvent(new Event('online')));
  await desk.locator('#display-update').waitFor();
  const packets = cloud.connections[0].packets.length;
  await until(() => cloud.connections[0].packets.length > packets + 50);
  assert.equal(await desk.evaluate(() => performance.timeOrigin), doc);
  await desk.locator('#record').click();
  await desk.waitForFunction(old => performance.timeOrigin !== old, doc);
  await desk.locator('#workspace').waitFor();
  assert(await desk.locator('#display-update').isHidden());
  assert.equal(cloud.connections.length, 1);
  assert(cloud.connections[0].ended);

  // A standby paint after the deadline cannot retroactively acknowledge the missed quote.
  await Promise.all(screens.map(p => p.close()));
  await desk.getByText(/当前 0 块大屏在线/).waitFor();
  await desk.locator('#quote').fill('留给工作人员决定');
  await desk.locator('#manual-send').click();
  await until(() => app.store.screen().version === 4, 12000);
  const returned = await browser.newPage();
  await returned.goto(app.url + '/stage');
  await receipt(1, 4);
  await desk.getByText(/上句到点时未收到金句回执/).waitFor();
  assert.equal(await returned.locator('.led-quote').textContent(), '');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ recoveredMs, lifetimeMs, droppedFrame, droppedReceipt, twoScreensPainted: true,
    oldScreenFlagged: true, uninterruptedRecording: true, updatedAfterPause: true, missedQuoteFlagged: true }));
} finally {
  await browser?.close();
  await app.cleanup();
  await cloud.stop();
}
