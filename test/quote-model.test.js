import assert from 'node:assert/strict';
import test from 'node:test';
import { requestEditorial } from '../server/quote-model.js';
import { extractQuote, extractQuoteBatch } from '../server/quotes.js';
import { testApp, until } from './support.js';

const success = value => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
const row = (id, body, speaker = 'one') => ({ id, body, speaker, mode:'speech', stream:'fixture' });

test('瞬时 500 只补一次，记录恢复原因及请求号，每次真实请求计入额度', async t => {
  let attempts = 0, billed = 0;
  const fake = t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) return new Response(null,{status:500,headers:{'x-request-id':'req-example'}});
    return success({status:'skip'});
  });
  const reply = await requestEditorial('fixture', [], 50, () => billed++, Date.now()+4800);
  assert.deepEqual(reply.data,{status:'skip'});
  assert.match(reply.notice,/HTTP 500.*req-example.*补试成功/);
  assert.equal(billed,2);
  fake.mock.mockImplementation(async () => new Response(null,{status:503}));
  await assert.rejects(requestEditorial('fixture',[],50,()=>billed++,Date.now()+600),/HTTP 503/);
  assert.equal(billed,3);
  fake.mock.mockImplementation(async () => new Response(null,{status:401}));
  await assert.rejects(requestEditorial('fixture',[],50,()=>billed++,Date.now()+4800),/HTTP 401/);
  assert.equal(billed,4);
});

test('用原话救回网关故障时保留故障；格式不完整的混乱发言不造句', async t => {
  const fake=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const result=await extractQuote('fixture',row('a','培训签到不能证明服务有效。'),[],null,Date.now());
  assert.equal(result.status,'ready');
  assert.match(result.quote,/不能证明服务有效/);
  assert.match(result.problem,/HTTP 503.*已采用原话/);
  fake.mock.mockImplementation(async()=>success({}));
  await assert.rejects(extractQuote('fixture',row('b','然后我们到了那个现场。')),/不完整/);
});

test('两行短稿如实关联本次同人稿；无权引用后段或前一辩手', async t => {
  const payloads=[];
  const fake=t.mock.method(globalThis,'fetch',async(_,opts)=>{
    payloads.push(JSON.parse(JSON.parse(opts.body).messages[1].content));
    return success({status:'ready',lines:['每周回访','才能更早发现问题'],from:1});
  });
  const past=row('a','春季多了三场培训。','other');
  const current=row('b','我们观察到，每周回访才能更早发现问题。');
  const result=await extractQuote('fixture',current,[past]);
  assert.deepEqual(result.sources,['b']);
  assert(!JSON.stringify(payloads).includes('培训'));
  fake.mock.mockImplementation(async()=>success({decisions:[
    {at:1,status:'ready',from:2,lines:['每周回访','才能更早发现问题']},
    {at:2,status:'skip'},
  ]}));
  const batch=await extractQuoteBatch('fixture',[current,row('c','具体怎样排班仍有讨论。')]);
  assert.equal(batch[0].status,'error');
  assert.equal(batch[1].status,'skip');
});

test('单段补提保留其他错误和当前屏，旧版本补提拒绝',async t=>{
  let available=false;
  const app=await testApp({generate:async s=>{
    if(!available) throw new Error('网关异常');
    return s.body;
  }});
  t.after(()=>app.cleanup());
  await app.call('paste',{text:'交接记录每天核对。'});
  await app.call('paste',{text:'回访要听本人意见。'});
  await until(()=>app.store.segments().filter(r=>r.status==='error').length===2);
  const [first,second]=app.store.segments();
  available=true;
  assert.equal((await app.call('retry',{id:first.id,rev:first.rev+1})).status,409);
  assert.equal((await app.call('retry',{id:first.id,rev:first.rev})).status,200);
  await until(()=>app.store.segment(first.id).status==='ready');
  assert.equal(app.store.segment(second.id).status,'error');
  assert.equal(app.store.screen().version,0);
});
