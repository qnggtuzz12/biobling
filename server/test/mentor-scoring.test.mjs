import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {grade} from '../src/domain.mjs';
import {html,harness} from './exam-room-harness.mjs';

test('mentor timer uses the server deadline and never submits',()=>{
  const source=html.slice(html.indexOf('    function mentorCountdown('),html.indexOf('    function paintMentorClocks('));
  const count=vm.runInNewContext(source+';mentorCountdown');
  const row={expiresAt:61001,status:'active'};
  assert.equal(count(row,1000),'Còn 01:01');
  assert.equal(count(row,1001),'Còn 01:00');
  assert.equal(count(row,61001),'Hết giờ');
  assert.equal(count({...row,status:'submitted'},0),'Đã nộp');
  assert.equal(count({...row,status:'cancelled'},0),'Đã hủy');
  assert.equal(count({expiresAt:null},0),'Vô hạn');
});

test('mentor and server agree for legacy, THPT and custom partial credit',()=>{
  const source=html.slice(html.indexOf('    function computeScoreForAnswersAndKeys('),html.indexOf('    async function saveInlineEditedKeysToMasterExam('));
  const compute=vm.runInNewContext(source+';computeScoreForAnswersAndKeys',{normalizeShortExamAnswer:v=>v});
  const mcqKeys={1:'B'},saKeys={1:'test'},tfKeys={1:{a:'Đ',b:'Đ',c:'S',d:'S'}};
  for(const scoring of [undefined,{mcq:0.25,sa:0.25,tfPoints:[0.1,0.25,0.5,1]},{mcq:0.35,sa:0.85,tfPoints:[0,0.3,0.55,1.1]}]){
    for(let i=0;i<=4;i++){
      const answers={mcq:mcqKeys,sa:saKeys,tf:{1:Object.fromEntries(Object.entries(tfKeys[1]).slice(0,i))}};
      assert.equal(compute(answers,mcqKeys,tfKeys,saKeys,false,scoring).finalScore,grade(answers,{mcqKeys,tfKeys,saKeys,scoring}).score);
      assert.equal(compute(answers,mcqKeys,tfKeys,saKeys,true,scoring).finalScore,null);
    }
  }
});

test('Word preview shows and clears the loading screen without a fullscreen attempt',async()=>{
  const h=harness();
  let finish;
  h.c.prepareExamRoom=()=>new Promise(resolve=>{finish=resolve;});
  const pending=h.c.startExamRoom({title:'Bio',format:'word'},true);
  assert.equal(h.el('examOpenProgress').hidden,false);
  assert.equal(h.el('examOpeningTitle').textContent,'Đang tải đề thi');
  finish();
  await pending;
  assert.equal(h.el('examOpenProgress').hidden,true);
  assert.equal(h.fullscreen,0);
});
