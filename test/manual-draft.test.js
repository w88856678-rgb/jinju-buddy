import test from 'node:test';
import assert from 'node:assert/strict';
import { fitManualDraft } from '../server/manual-draft.js';
import { candidateLayout } from '../server/quote-fit.js';

test('两行手写稿可用等值百分比和汉字数量，拒绝错误数字和相反立场',()=>{
  const source='97%愿意推荐伙伴加入。';
  assert.ok(fitManualDraft(source,{lines:['九成七愿意推荐伙伴加入']}).lines);
  for (const [raw,wrong] of [
    [source,'近九成愿意推荐伙伴加入'],
    ['双方嘉宾不参与该奖项评选。','双方嘉宾参与该奖项评选'],
    ['只有复查过的10户才能领取补贴。','有100户能领取补贴'],
    ['每周回访一次。','每月回访一次'],
    ['本次不收费。','本次收费'],
  ]) {
    const out=fitManualDraft(raw,{lines:[wrong]});
    assert.notEqual(out.lines?.join(''),wrong);
  }
});

test('模型分错三行可以本地重排，超长结果不截尾，疑问保留给操作员',()=>{
  const raw='先听服务对象的反馈，再调整服务流程。';
  const suggested=fitManualDraft(raw,{lines:['先听','服务对象反馈','再调整服务流程']});
  assert(suggested.lines?.length<=2);
  assert(candidateLayout(suggested.lines.join('\n')));
  assert.equal(suggested.lines.join(''),'先听服务对象反馈再调整服务流程');
  assert(!fitManualDraft(raw,{clarify:true}).lines);
  assert(!fitManualDraft('这段话还没说清楚',{lines:['无'.repeat(140)]}).lines);
  const term=fitManualDraft('双方嘉宾不参与该奖项的评选。',{lines:['双方嘉宾不参与该','奖项的评选']});
  assert(term.lines?.length && !term.lines[0].endsWith('该'));
});

test('不让次数落在行首，重新排版时每周1次保持完整',()=>{
  const original='回访从每月一次改为每周一次，问题才更容易提早发现。';
  const layout=fitManualDraft(original,{lines:['回访从每月1次改为每周1','次问题才更容易提早发现']});
  assert.ok(layout.lines);
  assert.match(layout.lines.join('\n'),/每周1次/u);
});

test('保留“才能”的必要条件，避免将其写成结果保证',()=>{
  const raw='每班至少保留3名志愿者，轮岗时服务才能继续。';
  const suggested=fitManualDraft(raw,{lines:['每班至少保留3名志愿者','确保轮岗时服务继续']});
  assert.match(suggested.lines.join(''),/才能/u);
});
