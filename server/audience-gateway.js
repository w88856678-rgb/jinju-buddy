import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';

const modules = new Set(['base.css', 'stage.css', 'stage.js', 'ui.js', 'scene.js', 'show-timing.js', 'buddy-frames.js',
  'buddy-motion.js', 'buddy-painter.js', 'led-layout.js', 'led-fit.js', 'qr-ending.js', 'led-qr.js', 'jsqr.js']);

// Expose only what an audience window needs. The operator and microphone stay on the existing Mac service.
export function createAudienceGateway({ port, eventId, pagesOrigin }) {
  const base = '/e/' + eventId;
  const upstream = 'http://127.0.0.1:' + port;
  const instance = randomBytes(12).toString('hex');
  const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 20000 });
  const local = async path => {
    const response = await fetch(upstream + base + path, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('upstream unavailable');
    return response.json();
  };
  function send(res, status, body = '') {
    res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(body);
  }
  function fromViewer(req) {
    try { return !req.headers.origin || new URL(req.headers.origin).host === req.headers.host; }
    catch { return false; }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const read = req.method === 'GET' || req.method === 'HEAD';
      if (read && path === '/audience-health') {
        const state = await local('/api/time');
        if (!Number.isFinite(state.serverNow)) return send(res, 503);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': pagesOrigin });
        return res.end(JSON.stringify({ service: 'jinju-audience', event: eventId, instance }));
      }
      if (read && path === '/') {
        res.writeHead(302, { Location: base + '/stage?look=dark', 'Cache-Control': 'no-store' });
        return res.end();
      }
      const isStage = path === base + '/stage';
      const asset = path.startsWith('/static/') && modules.has(path.slice(8)) ||
        /^\/static\/assets\/(?:buddy-[a-z0-9-]+\.webp|red-flower\.png)$/.test(path) ||
        /^\/fonts\/TencentSans-W[37]\.otf$/.test(path);
      const qr = path.startsWith(base + '/qr/') && path.slice((base + '/qr/').length).match(/^([a-f0-9]{64})\.png$/);
      const receipt = req.method === 'POST' && path === base + '/api/stage/receipt' && fromViewer(req);
      if (!(read && (isStage || asset || qr || path === base + '/api/stage' || path === base + '/api/time')) && !receipt)
        return send(res, 404);
      if (qr) {
        const { screen } = await local('/api/stage');
        if (screen.kind !== 'qr' || screen.image !== qr[1]) return send(res, 404);
      }
      const headers = {};
      if (receipt) headers['Content-Type'] = 'application/json';
      const proxy = http.request(upstream + path + url.search, { method: req.method === 'HEAD' ? 'GET' : req.method, headers }, reply => {
        const outgoing = { ...reply.headers };
        delete outgoing.connection;
        delete outgoing['keep-alive'];
        delete outgoing['set-cookie'];
        if (isStage && outgoing['content-security-policy'])
          outgoing['content-security-policy'] = outgoing['content-security-policy'].replace("frame-ancestors 'self'", "frame-ancestors 'self' " + pagesOrigin);
        res.writeHead(reply.statusCode, outgoing);
        reply.on('error', () => res.destroy());
        res.on('close', () => reply.destroy());
        if (req.method === 'HEAD') { res.end(); reply.destroy(); }
        else reply.pipe(res);
      });
      proxy.setTimeout(12000, () => proxy.destroy(new Error('origin timeout')));
      proxy.on('error', () => { if (!res.headersSent && !res.destroyed) send(res, 502); });
      res.on('close', () => proxy.destroy());
      req.pipe(proxy);
    } catch { if (!res.headersSent && !res.destroyed) send(res, 503); }
  });
  server.on('upgrade', (req, client, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { return client.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); }
    const roles = url.searchParams.getAll('role');
    if (url.pathname !== base + '/live' || roles.length !== 1 || roles[0] !== 'stage' || !fromViewer(req))
      return client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    sockets.handleUpgrade(req, client, head, viewer => {
      const params = new URLSearchParams({ role: 'stage', display: url.searchParams.get('display') || '' });
      const source = new WebSocket(upstream.replace('http:', 'ws:') + base + '/live?' + params, { handshakeTimeout: 4000 });
      viewer.pause();
      source.on('open', () => viewer.resume());
      viewer.on('message', (data, binary) => { if (!binary && source.readyState === WebSocket.OPEN) source.send(data, { binary: false }); });
      source.on('message', (data, binary) => { if (!binary && viewer.readyState === WebSocket.OPEN) viewer.send(data, { binary: false }); });
      viewer.on('error', () => source.terminate());
      source.on('error', () => viewer.terminate());
      viewer.on('close', () => source.terminate());
      source.on('close', () => viewer.terminate());
    });
  });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gateway = createAudienceGateway({ port: Number(process.env.BUDDY_ORIGIN_PORT || 4195),
    eventId: process.env.BUDDY_EVENT_ID || 'public-demo', pagesOrigin: 'https://w88856678-rgb.github.io' });
  gateway.listen(Number(process.env.BUDDY_AUDIENCE_PORT || 4196), '127.0.0.1');
}
