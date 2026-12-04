import test from 'node:test';
import assert from 'node:assert/strict';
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
