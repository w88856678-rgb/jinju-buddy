// Two foreground projectors. Delay a screen message and the other screen's QR decoder.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { readQr } from '../server/qr.js';
import { motionLead } from '../public/show-timing.js';
import { testApp, until } from './support.js';

const app = await testApp();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],
});
try {
  const desk = await browser.newPage({viewport:{width:1500,height:960}});
  const screens = await Promise.all([1,2].map(() => browser.newPage({viewport:{width:1024,height:256}})));
  for (const s of screens) await s.addInitScript(() => {
    const trace = window.cues = { hello:[], qr:[], full:[], delays:0 };
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function() {
      if (window.slowCode && this.src.startsWith('blob:')) {
        trace.delays++;
        await new Promise(r=>setTimeout(r,850));
      }
      return decode.call(this);
    };
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(image,...args) {
      const result = draw.call(this,image,...args);
      const sheet = /buddy-(hello|summary)-hd-(\d+)\.webp/.exec(image.currentSrc || '');
      if (sheet && /^(led-greeting|led-qr-buddy)$/.test(this.canvas.className)) {
        const frame = Number(sheet[2])*24 + Math.round(args[0]/args[2]) + 6*Math.round(args[1]/args[3]);
        const list = sheet[1] === 'hello' ? trace.hello : trace.qr;
        if (frame !== list.at(-1)?.frame) list.push({frame,at:Date.now()});
      }
      return result;
    };
    let wasFull = false;
    function sample() {
      const summary = document.querySelector('.led-summary');
      const full = summary?.closest('.scene')?.dataset.kind === 'qr' && getComputedStyle(summary).opacity === '1';
      if (full && !wasFull) trace.full.push({at:Date.now(),frame:+document.querySelector('.led-qr-buddy').dataset.frame,
        title:summary.querySelector('.led-qr-title').textContent});
      wasFull=full; requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  let lateMessages=0;
  await screens[1].routeWebSocket(u=>u.searchParams.get('role')==='stage',client=>{
    const server=client.connectToServer();
    server.onMessage(raw=>{
      const m=JSON.parse(raw);
      const wait=m.type==='screen' && m.screen.version>0 && (m.screen.kind==='qr' || m.screen.buddyCue?.startsAt);
      if (wait) {lateMessages++;setTimeout(()=>{try{client.send(raw);}catch{}},850);}
      else client.send(raw);
    });
  });
  await Promise.all([desk.goto(app.url+'/control'),...screens.map(s=>s.goto(app.url+'/stage'))]);
  await desk.getByText('2 / 2 屏就绪',{exact:true}).waitFor({timeout:45000});
  await desk.locator('#greet').click();
  await Promise.all(screens.map(s=>s.waitForFunction(()=>window.cues.hello.some(f=>f.frame>=25))));
  const firstGreeting=await Promise.all(screens.map(s=>s.evaluate(()=>window.cues.hello[0])));
  assert(firstGreeting.every(f=>f.frame===0));
  const wave=await (await app.call('control')).json();
  await desk.locator('#qr-file').setInputFiles('test/fixtures/qr-a.png');
  await screens[0].evaluate(()=>{window.slowCode=true;});
  await desk.locator('#upload').click();
  await Promise.all(screens.map(s=>s.waitForFunction(()=>window.cues.full.length>0)));
  const first=await Promise.all(screens.map(s=>s.evaluate(()=>({start:window.cues.qr[0],full:window.cues.full[0],delays:window.cues.delays}))));
  const qr=app.store.screen();
  const expected=(await readQr(await readFile('test/fixtures/qr-a.png'))).target;
  for (const [index,s] of screens.entries()) {
    assert.equal((await readQr(await s.locator('.led-code canvas').screenshot())).target,expected);
    assert.equal(first[index].start.frame,0);
    assert.equal(first[index].full.frame,54);
    assert.equal(first[index].full.title,'精彩时刻总结');
    assert(Math.abs(first[index].full.at-qr.publishedAt-motionLead-2160)<180);
  }
  assert(first[0].delays>=1 && lateMessages>=2);
  await desk.locator('#show-saved').click();
  await delay(300);
  assert.equal(app.store.screen().version,qr.version);
  for (const s of screens) assert.equal(await s.locator('.led-summary').evaluate(n=>getComputedStyle(n).opacity),'1');
  await desk.locator('#replay-ending').click();
  await until(()=>app.store.screen().version>qr.version);
  await desk.locator('#quote').fill('先听反馈再改流程');
  await desk.locator('#manual-send').click();
  await Promise.all(screens.map(s=>s.locator('.led-quote').getByText('先听反馈再改流程',{exact:true}).waitFor()));
  await delay(motionLead+500);
  for (const s of screens) assert.equal(await s.locator('.scene').getAttribute('data-kind'),'quote');
  console.log(JSON.stringify({firstGreeting:firstGreeting.map(f=>f.frame),greetingSkewMs:Math.abs(firstGreeting[0].at-firstGreeting[1].at),
    plannedGreeting:wave.screen.buddyCue.startsAt,delayedMessages:lateMessages,decoderDelayMs:850,
    qrFirst:first.map(r=>r.start.frame),contactFrames:first.map(r=>r.full.frame),
    fullAfterCueMs:first.map(r=>r.full.at-qr.publishedAt-motionLead),
    qrSkewMs:Math.abs(first[0].full.at-first[1].full.at),decoded:2,sameQrStayedVisible:true,newerQuoteWon:true}));
} finally {await browser.close();await app.cleanup();}
