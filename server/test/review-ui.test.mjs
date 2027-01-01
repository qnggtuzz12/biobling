import test from 'node:test';
import assert from 'node:assert/strict';
import {studentSubmission} from '../src/domain.mjs';
import {harness} from './exam-room-harness.mjs';
test('student review renders server verdicts for every section without showing empty answer keys',()=>{
 const h=harness(),c=h.c;c.isLiveReviewMode=true;
 c.activeExam={answersHidden:true,mcqKeys:{1:'',2:'',3:''},tfKeys:{1:{a:'',b:'',c:'',d:''}},saKeys:{1:'',2:''},feedback:{mcq:{1:'correct',2:'wrong',3:'blank'},tf:{1:{a:'correct',b:'wrong',c:'blank',d:'blank'}},sa:{1:'correct',2:'blank'}}};
 c.studentLiveAnswers={mcq:{1:'A',2:'B'},tf:{1:{a:'Đ',b:'S'}},sa:{1:'0'}};c.renderLiveExamAnswerSheet();
 const text=h.el('liveReviewStatsBanner').textContent;assert.match(text,/Đúng: 3/);assert.match(text,/Sai: 2/);assert.match(text,/Bỏ trống\): 4/);
 for(const sparse of [{},{mcq:{1:'A'}},{tf:{1:{a:'Đ'}}},{mcq:null,tf:null,sa:null}]){c.studentLiveAnswers=sparse;assert.doesNotThrow(()=>c.renderLiveExamAnswerSheet());}
 assert.doesNotMatch(h.el('liveAnswerSheetList').textContent,/Đ\/A:/);assert.equal(h.document.querySelectorAll('.exam-flag-button').length,0);
});
test('opening and reopening a student review displays the room and loads the right document immediately',async()=>{
 const h=harness();h.c.currentUser.role='admin';
 for(const code of ['ONE','TWO','ONE']){h.c.studentLiveAnswers={};await h.c.prepareExamRoom({code,mcqKeys:{1:'A'},tfKeys:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},saKeys:{1:'0'},rawDocsUrl:'https://example.com/'+code},true);assert.ok(h.el('liveExamModal').classList.contains('open'));assert.equal(h.c.activeExam.code,code);assert.equal(h.el('liveExamIframe').getAttribute('data-loaded-url'),'https://example.com/'+code);assert.equal(h.el('liveExamIframe').getAttribute('src'),'https://example.com/'+code);}
 assert.equal(h.fullscreen,0);
});

test('submitted questions use receipt verdicts and corrections, counting each TF question once',()=>{
  const h=harness(),c=h.c;
  const paper={mcqKeys:{1:'A',2:'B',3:'D'},tfKeys:{1:{a:'Đ',b:'S',c:'Đ',d:'S'},2:{a:'S',b:'S',c:'Đ',d:'Đ'}},saKeys:{1:'0',2:'2,50',3:'<b>gen</b>'}};
  const answers={mcq:{1:'A',2:'D'},tf:{1:{a:'S',b:'Đ',d:'S'},2:{a:'S'}},sa:{1:'7',2:'2.5',3:'gen'}};
  const receipt=studentSubmission({answers},paper);
  c.activeExam={...receipt.questionStructure,feedback:receipt.feedback,corrections:receipt.corrections};
  c.studentLiveAnswers=answers;
  c.renderLiveExamAnswerSheet();
  assert.equal(h.document.querySelector('[data-review],.review-correction'),null);
  assert.equal(h.el('examQuestionRemaining').textContent,'5/8');
  c.isLiveReviewMode=true;
  c.renderLiveExamAnswerSheet();
  const cell=name=>h.el('map-exam-question-'+name);
  assert.equal(h.el('examQuestionRemaining').textContent,'4 câu sai');
  for(const [id,status] of Object.entries({'mcq-1':'correct','mcq-2':'wrong','mcq-3':'blank','tf-1':'wrong','tf-2':'blank','sa-1':'wrong','sa-2':'correct','sa-3':'wrong'})){
    assert.equal(cell(id).dataset.review,status);
    assert.equal(h.el('exam-question-'+id).dataset.review,status);
    assert.ok(!cell(id).classList.contains('done'));
  }
  assert.match(cell('tf-1').getAttribute('aria-label'),/Sai ý a, b.*Bỏ trống ý c/);
  assert.match(cell('tf-2').title,/Bỏ trống ý b, c, d/);
  const keys=[...h.document.querySelectorAll('.review-correction strong')].map(node=>node.textContent);
  assert.deepEqual(keys,['B','Đúng','Sai','0','<b>gen</b>']);
  assert.equal(h.document.querySelector('.review-correction b'),null);
  assert.equal(h.el('exam-question-mcq-2').querySelector('[aria-pressed=true]').dataset.answerValue,'D');
  assert.equal(h.el('exam-question-mcq-2').querySelector('[data-answer-value=B]').disabled,true);
  const target=h.el('exam-question-tf-1');
  target.scrollIntoView=()=>{};
  c.setExamWrongOnly(true);
  cell('tf-1').click();
  assert.ok(target.classList.contains('question-map-target'));
  assert.ok(h.el('liveExamRightPanel').classList.contains('wrong-only'));
  assert.equal(h.el('examWrongOnly').getAttribute('aria-pressed'),'true');
  c.isLiveReviewMode=false;
  c.renderLiveExamAnswerSheet();
  assert.equal(h.document.querySelector('.wrong-only,.graded-review,[data-review],.review-correction'),null);
  assert.equal(h.el('examQuestionRemaining').textContent,'5/8');
  assert.ok(cell('mcq-2').classList.contains('done'));
});

test('a perfect review, old receipt and spectator view do not inherit a wrong-answer filter',()=>{
  const h=harness(),c=h.c;
  c.isLiveReviewMode=true;
  c.activeExam={answersHidden:true,mcqKeys:{1:''},feedback:{mcq:{1:'wrong'}},corrections:{mcq:{1:'D'}}};
  c.studentLiveAnswers={mcq:{1:'B'}};
  c.renderLiveExamAnswerSheet();
  c.setExamWrongOnly(true);
  c.activeExam.feedback={mcq:{1:'correct'}};
  c.activeExam.corrections=null;
  c.renderLiveExamAnswerSheet();
  assert.equal(h.el('examQuestionRemaining').textContent,'0 câu sai');
  assert.ok(h.el('examWrongOnly').hidden);
  assert.equal(h.document.querySelector('.wrong-only,.review-correction'),null);
  c.activeExam.feedback=null;
  c.renderLiveExamAnswerSheet();
  assert.equal(h.document.querySelector('.graded-review,[data-review],.wrong-pill'),null);
  c.isLiveSpectatorMode=true;
  c.activeExam={mcqKeys:{1:'D'}};
  c.renderLiveExamAnswerSheet();
  assert.ok(h.el('map-exam-question-mcq-1').classList.contains('done'));
  assert.equal(h.document.querySelector('.graded-review,[data-review]'),null);
});
