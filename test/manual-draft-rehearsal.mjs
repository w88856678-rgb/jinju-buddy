// Run explicitly in either project. Set BUDDY_LIVE_DRAFT_TEST=1 for real, billable model calls.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { testApp } from './support.js';
import { credentials } from '../server/config.js';

const live = process.env.BUDDY_LIVE_DRAFT_TEST === '1';
const label = process.env.BUDDY_TEST_VARIANT || '4195';
const old = label === '4178';
const report = {label, live, performance:{}, suggestions:[], race:{}, publication:{}};
const app = await testApp({credentials: live ? credentials : () => ({token:'fixture',draftToken:'fixture'})});
const chrome = await chromium.launch({
  channel:'chrome', executablePath:process.env.CHROME_PATH || undefined,
  args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],
});
const stageSelector = old ? '.board-text' : '.led-quote';
const reference = [
  '回访从每月一次改为每周一次，问题才更容易提早发现。',
  '只有完成复查的10户家庭，才能领取补贴。',
  '有97%的人愿意推荐伙伴加入，这是对服务的认同。',
  '双方嘉宾都不参与该奖项的评选。',
  '先听服务对象的反馈，再调整服务流程。',
  '台账记录了18户反馈，其中只有8户完成复查。',
  '夜间开放延长了2小时，晚班员工也能来借书。',
  '每班至少保留3名志愿者，轮岗时服务才能继续。',
];
const intro = '开会的时候，大家把当时留在桌上的便签摊开来读。主持人请负责现场的同事先把来龙去脉讲清楚，也请在场的人听完以后再说。会场前面有人拿着笔记本，后面也有人跟着记录。轮到我发言的时候，我翻到夹着便签的那页，请大家把注意力放在今天真正要带走的结论上。';
const middle = '这段背景之所以在这里交代，是因为当时在场的人后来换了岗位，接手的伙伴来问那段发言到底想表达什么。我们重新看了当天留下的纸质笔记，也向原来参与讨论的同事问过。讨论的过程很长，现场有停顿，也有人重复刚才听到的内容。后来写会议纪要的时候，大家希望把这段话整理得简洁明确，让从未到过现场的同事也读得懂。';
const ending = '刚才讲到的这些开会细节都只是铺垫，回头把结论放到会场大屏时，大家最希望记住的是我刚刚说的那句话。主持人也请我再重复给坐在后排的同事听，免得他们只记住会议的经过。';
const deadlines = {timeout:14000};
const wait = (p,fn,arg,timeout=18000) => p.waitForFunction(fn,arg,{timeout});
const clock = () => Math.round(performance.now());
const quantile = (a,p) => [...a].sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];
try {
  for (let i=1;i<=1000;i++) {
    const id='fixture/'+i,text='第'+i+'组每周回访服务对象';
    const r=app.store.upsert({id,startMs:i*3300,endMs:i*3300+900,body:text});
    app.store.settle(id,r.rev,'ready',text,null);
  }
  const desk = await chrome.newPage({viewport:{width:1440,height:940}});
  desk.setDefaultTimeout(13000);
  desk.on('pageerror',e=>console.error('控台脚本',e.message));
  const start=clock();
  await desk.goto(app.url+'/control',{waitUntil:'domcontentloaded'});
  await wait(desk,()=>document.querySelector('#candidate-count')?.textContent==='1000',null,75000);
  report.performance.openMs=clock()-start;
  report.performance.initialCards=await desk.locator('#candidates > article').count();
  const t=clock();
  await desk.locator('#more-quotes').evaluate(b=>b.click());
  await wait(desk,()=>document.querySelectorAll('#candidates > article').length===54);
  report.performance.moreMs=clock()-t;
  report.performance.typing=await desk.evaluate(async()=>{
    const field=document.querySelector('#quote'),samples=[];
    for(let i=0;i<24;i++){
      const t=performance.now();
      field.value += '文';
      field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'文'}));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      samples.push(Math.round(performance.now()-t));
    }
    const chars=field.value.length;field.value='';field.dispatchEvent(new Event('input',{bubbles:true}));
    return {chars,samples};
  });
  report.performance.paintP95=quantile(report.performance.typing.samples,.95);
  report.performance.paintMax=Math.max(...report.performance.typing.samples);
  const screens=await Promise.all([chrome.newPage(),chrome.newPage()]);
  await Promise.all(screens.map(p=>p.goto(app.url+'/stage?look=dark',{waitUntil:'domcontentloaded'})));
  await wait(desk,()=>document.querySelector('#receipt-count')?.textContent.includes('/ 2'));
  const raw=desk.locator('#quote'), suggested=desk.locator('#manual-draft-send');
  const state=()=>app.store.screen();
  const quoteCount=()=>new Set([state(),...app.store.history()].filter(s=>s.kind==='quote').map(s=>s.version)).size;
  let expectedQuotes=quoteCount(),baseline=state().version;
  const startDraft=(value,mode)=>desk.evaluate(({value,mode})=>{
    const field=document.querySelector('#quote');
    window.draftStart=performance.now();window.draftDuration=undefined;
    window.draftWatcher?.disconnect();
    window.draftWatcher=new MutationObserver(()=>{
      const button=document.querySelector('#manual-draft-send');
      if ((!button.hidden && !button.disabled) || !document.querySelector('#manual-draft-retry').hidden){
        window.draftDuration=performance.now()-window.draftStart;
        window.draftWatcher.disconnect();
      }
    });
    window.draftWatcher.observe(document.querySelector('#manual-suggestion'),{subtree:true,childList:true,attributes:true,characterData:true});
    if(mode==='paste')field.dispatchEvent(new Event('paste',{bubbles:true}));
    field.value=value;
    field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:mode==='paste'?'insertFromPaste':'insertText'}));
  },{value,mode});
  const readSuggestion=()=>desk.locator('#manual-draft-lines > span').allTextContents();
  const seen=[];
  desk.on('request',r=>{if(r.url().endsWith('/api/manual-draft'))seen.push(r.postDataJSON().text);});
  if(live) {
    for(let i=0;i<reference.length;i++){
      const mode=i%2===0?'paste':'stop', core=reference[i];
      const value=intro+core+middle+ending+core;
      assert([...value].length>320);
      await startDraft(value,mode);
      await wait(desk,()=>window.draftDuration!==undefined,null,11500);
      const result={mode,chars:[...value].length,core,lines:await readSuggestion(),
        ms:Math.round(await desk.evaluate(()=>window.draftDuration)),
        status:await desk.locator('#manual-draft-status').innerText()};
      report.suggestions.push(result);
      assert.equal(await raw.inputValue(),value);
      assert(await desk.locator('#manual-send').isDisabled());
      assert.equal(quoteCount(),expectedQuotes);
      if (result.lines.length && !report.publication.real) {
        report.publication.real=await sendBoth(suggested,result.lines.join(''));
        expectedQuotes++;
      }
      console.log('长稿',label,i+1,result.ms,JSON.stringify(result.lines),result.status);
    }
  }
  // Inject out-of-order responses, even for a browser request which ignored abort.
  await desk.evaluate(()=>{
    const real=window.fetch;
    window.fetch=(url,init)=>real(url,String(url).endsWith('/manual-draft')?{...init,signal:undefined}:init);
  });
  const hits=[];
  let release; const slow=new Promise(r=>{release=r;});
  const first='先按旧稿发送十户', second='最终只有18户完成复查';
  await desk.route('**/api/manual-draft',async r=>{
    const input=r.request().postDataJSON().text;hits.push(input);
    if(input===first) await slow;
    await r.fulfill({json:{lines:[input===second?'只有18户完成复查':input]}}).catch(()=>{});
  });
  await raw.fill(first);
  await wait(desk,()=>document.querySelector('#manual-draft-status').textContent.includes('整理'));
  for(let n=0;n<100&&!hits.includes(first);n++)await sleep(20);
  assert(hits.includes(first));
  await raw.fill(second);
  assert(await suggested.isHidden());
  await suggested.waitFor({state:'visible',...deadlines});
  release();
  await sleep(220);
  assert.deepEqual(await readSuggestion(),['只有18户完成复查']);
  assert.equal(quoteCount(),expectedQuotes);
  report.race.lateOriginalBlocked=true;
  baseline=state().version;
  async function sendBoth(button,expected){
    const before=state().version;
    const sent=clock();
    await button.evaluate(b=>b.click());
    const start=sent;
    const painted=await Promise.all(screens.map(async p=>{
      await wait(p,({selector,expected})=>{
        const e=document.querySelector(selector);
        return e?.textContent.replaceAll('\n','')===expected && e.getBoundingClientRect().width>0 &&
          pVisible(e);
        function pVisible(el){return getComputedStyle(el).visibility!=='hidden' && el.closest('.scene')?.dataset.kind==='quote';}
      },{selector:stageSelector,expected});
      return clock()-start;
    }));
    await wait(desk,()=>document.querySelector('#receipt-count').textContent.startsWith('2 / 2'));
    assert.equal(state().version,before+1);
    const snapshot=await (await app.call('control')).json();
    assert.equal(snapshot.ackVersion,state().version);assert.equal(snapshot.displayed,2);
    return {text:expected,paintedMs:painted,receiptsMs:clock()-start};
  }
  report.publication.suggestion=await sendBoth(suggested,'只有18户完成复查');
  // Chinese IME pre-edit triggers no new request even across the debounce window.
  const prior=hits.length;
  await raw.dispatchEvent('compositionstart');
  await raw.fill('正在拼音');
  await raw.press('Control+Enter');
  await sleep(620);
  assert.equal(hits.length,prior);assert.equal(state().version,baseline+1);
  await raw.dispatchEvent('compositionend');
  await raw.fill('这句用原稿');
  assert(await suggested.isHidden());
  report.publication.original=await sendBoth(desk.locator('#manual-send'),'这句用原稿');
  report.race.imeBlocked=true;
  // Fail a newer request. A short original must still work; older suggestions stay invalid.
  await desk.unroute('**/api/manual-draft');
  await desk.route('**/api/manual-draft',r=>r.fulfill({status:503,json:{error:'测试超时'}}));
  await startDraft('故障时保留6户','paste');
  await wait(desk,()=>!document.querySelector('#manual-draft-retry').hidden);
  assert(await suggested.isHidden());assert(await desk.locator('#manual-send').isEnabled());
  assert.equal(state().version,baseline+2);
  report.race.failedRequestKeptOriginal=true;
  console.log('彩排通过',label,JSON.stringify({performance:report.performance,publication:report.publication}));
} catch(e) { report.error=e.message; console.error(e);process.exitCode=1; }
finally {
  if(process.env.BUDDY_TEST_REPORT)await writeFile(process.env.BUDDY_TEST_REPORT,JSON.stringify(report,null,2));
  await chrome.close();await app.cleanup();
}
