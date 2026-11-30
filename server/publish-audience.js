// This process makes outgoing requests. Only the display snapshot ever leaves the Mac.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { inlineQr } from './qr.js';
import { assetMask } from '../public/display-assets.js';
import { displayProtocol } from '../public/show-timing.js';

const room = process.env.BUDDY_SHARE_ROOM || 'public-demo';
const port = Number(process.env.BUDDY_SHARE_LOCAL_PORT || 4195);
if (!['public-demo', 'rehearsal'].includes(room) || !Number.isInteger(port)) throw Error('活动配置无效');
const local = 'http://127.0.0.1:' + port + '/e/' + room;
const relay = 'https://jinju-buddy-stage-sync.w88856678.chatgpt.site';
const remote = relay + '/v1/' + room;
const key = (
  await readFile(
    join(homedir(), 'Library/Application Support/JinjuBuddyPublic/private/audience-publish.key'),
    'utf8',
  )
).trim();
const viewers = new Map();
let stopped = false,
  change,
  sentAt = 0,
  clockOffset,
  nextClockProbe = 0,
  qrAsset,
  failure = false;
const replies = { Authorization: 'Bearer ' + key };
async function request(url, options = {}, timeout = 4500) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(String(response.status));
  }
  return response;
}
function displayFields(source) {
  const { kind, version, publishedAt, text, image, layout, compact, quoteRunAt, buddyCue } = source;
  const screen = { kind, version, publishedAt: kind === 'idle' && publishedAt == null ? 0 : publishedAt };
  if (kind === 'quote') Object.assign(screen, { text, layout, compact, quoteRunAt });
  if (kind === 'qr') screen.image = image;
  if (buddyCue) screen.buddyCue = { startsAt: buddyCue.startsAt, playOrigin: buddyCue.playOrigin };
  return screen;
}
async function measureRelayClock() {
  let bestTrip = Infinity;
  for (let sample = 0; sample < 3 && !stopped; sample++) {
    try {
      const wall = Date.now(), start = performance.now();
      const { serverNow } = await (await request(relay + '/health')).json();
      const trip = performance.now() - start;
      if (Number.isFinite(serverNow) && trip < bestTrip) {
        bestTrip = trip;
        clockOffset = wall + trip / 2 - serverNow;
      }
    } catch {
      // A later publication can still use the previous clock sample.
    }
  }
}
async function shareQr(screen) {
  if (!/^[0-9a-f]{64}$/.test(screen.image)) throw Error('画面二维码标识无效');
  if (qrAsset?.id !== screen.image) {
    const bytes = Buffer.from(await (await request(local + '/qr/' + screen.image + '.png')).arrayBuffer());
    qrAsset = { id: screen.image, bytes, inline: await inlineQr(bytes), uploaded: false, retryAt: 0 };
  }
  const asset = qrAsset;
  if (asset.inline) screen.qrPng = asset.inline;
  if (asset.uploaded || (asset.inline && Date.now() < asset.retryAt)) return;
  if (!asset.uploading) {
    asset.uploading = request(remote + '/qr/' + asset.id, { method: 'PUT', headers: replies, body: asset.bytes }, 15000)
      .then(async response => {
        await response.json();
        asset.uploaded = true;
      }).catch(() => { asset.retryAt = Date.now() + 2500; }).finally(() => { asset.uploading = undefined; });
  }
  if (!asset.inline) {
    await asset.uploading;
    if (!asset.uploaded) throw Error('暂时无法同步二维码');
  }
}
async function publish() {
  if (Date.now() >= nextClockProbe) {
    nextClockProbe = Date.now() + 60000;
    void measureRelayClock();
  }
  const started = performance.now();
  const { screen: source, serverNow } = await (await request(local + '/api/stage', {}, 1500)).json();
  const screen = displayFields(source);
  const tag = JSON.stringify(screen);
  if (screen.kind === 'qr') await shareQr(screen);
  if (tag === change && Date.now() - sentAt < 14000) return;
  const clock = serverNow + (performance.now() - started);
  await (
    await request(remote + '/state', {
      method: 'PUT',
      headers: { ...replies, 'Content-Type': 'application/json' },
      body: JSON.stringify({ screen, clock, clockOffset }),
    })
  ).json();
  sentAt = Date.now();
  change = tag;
}
function acknowledge(item) {
  if (item.ws.readyState !== WebSocket.OPEN || item.current === undefined) return;
  const proof = item.reader;
  const assets = assetMask(proof.assets);
  if (item.assets !== assets) {
    item.ws.send(JSON.stringify({ type: 'display-assets', id: proof.id, assets }));
    item.assets = assets;
  }
  if (proof.warm && !item.warm) {
    item.ws.send(JSON.stringify({ type: 'greeting-ready' }));
    item.warm = true;
  }
  if (proof.version !== item.current || item.seq >= proof.seq) return;
  item.ws.send(JSON.stringify({ type: 'displayed', version: proof.version, seq: proof.seq }));
  item.seq = proof.seq;
}
function readerStatus(readers) {
  const active = new Set();
  for (const reader of readers) {
    if (!/^[0-9a-f]{32}$/.test(reader.id)) continue;
    active.add(reader.id);
    let item = viewers.get(reader.id);
    if (!item) {
      const ws = new WebSocket(
        local.replace('http:', 'ws:') + '/live?role=stage&source=public&display=' + displayProtocol,
        { handshakeTimeout: 2500 },
      );
      item = { ws, seq: -1, reader };
      viewers.set(reader.id, item);
      ws.on('message', (raw) => {
        try {
          const m = JSON.parse(raw);
          if (m.type === 'screen') {
            item.current = m.screen.version;
            acknowledge(item);
          }
        } catch {}
      });
      ws.on('close', () => {
        if (viewers.get(reader.id) === item) viewers.delete(reader.id);
      });
      ws.on('error', () => ws.terminate());
    }
    item.reader = reader;
    acknowledge(item);
  }
  for (const [id, item] of viewers)
    if (!active.has(id)) {
      viewers.delete(id);
      item.ws.terminate();
    }
}
async function watchViewers() {
  let lastContact = 0;
  while (!stopped) {
    try {
      const data = await (await request(remote + '/readers', { headers: replies })).json();
      if (!stopped) readerStatus(data.readers);
      lastContact = Date.now();
    } catch {
      if (Date.now() - lastContact > 18000) readerStatus([]);
    }
    await delay(viewers.size ? 950 : 4500);
  }
}
function shutdown() {
  stopped = true;
  readerStatus([]);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
watchViewers();
while (!stopped) {
  try {
    await publish();
    if (failure) console.info('公网画面同步已恢复');
    failure = false;
  } catch (error) {
    if (!failure) console.error('暂时无法同步公网画面，将自动重试', error.message);
    failure = true;
  }
  await delay(failure ? 1400 : 250);
}
