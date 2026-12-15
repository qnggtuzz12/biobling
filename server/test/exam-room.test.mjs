import {parseHTML} from 'linkedom';
import test from 'node:test';
import assert from 'node:assert/strict';
import {html,harness,fixtureExam} from './exam-room-harness.mjs';

test('question navigator is above the answers and removed controls do not exist',()=>{
 const h=harness();h.c.renderLiveExamAnswerSheet();
 const navigator=h.el('examQuestionNavigator'), answers=h.el('examAnswerScroll');
 assert.equal(navigator.parentElement,h.el('liveExamRightPanel'));
 assert.equal(navigator.nextElementSibling,answers);
 assert.equal(h.el('liveAnswerSheetList').parentElement,answers);
 assert.equal(h.el('btnExamDirectDocs'),null);assert.equal(h.el('examQuestionDialog'),null);assert.equal(h.el('btnExamQuestionMap'),null);
 const buttons=[...h.document.querySelectorAll('.question-map-item')];assert.equal(buttons.length,5);assert.deepEqual(buttons.map(b=>b.textContent),['1','2','3','1','1']);
});
test('MCQ selection preserves answer rows, navigator nodes, other input values and scrolling',()=>{
 const h=harness();h.c.renderLiveExamAnswerSheet();
 const row=h.el('exam-question-mcq-1'),other=h.el('exam-question-mcq-2'),circle=h.el('map-exam-question-mcq-1'),input=h.el('exam-question-sa-1').querySelector('input');
 h.el('examAnswerScroll').scrollTop=280;input.value='12';h.c.pickLiveOption('1','A');
 assert.equal(row,h.el('exam-question-mcq-1'));assert.equal(other,h.el('exam-question-mcq-2'));assert.equal(circle,h.el('map-exam-question-mcq-1'));assert.equal(input,h.el('exam-question-sa-1').querySelector('input'));assert.equal(input.value,'12');assert.equal(h.el('examAnswerScroll').scrollTop,280);
 assert.equal(row.querySelector('[data-answer-value="A"]').getAttribute('aria-pressed'),'true');assert.ok(circle.classList.contains('done'));
 h.c.pickLiveOption('1','A');assert.equal(circle.classList.contains('done'),false);assert.equal(h.c.studentLiveAnswers.mcq['1'],null);
});
test('true/false completes after four answers and numeric zero is a completed short answer',()=>{
 const h=harness();h.c.renderLiveExamAnswerSheet();const circle=h.el('map-exam-question-tf-1');
 for(const sub of ['a','b','c'])h.c.pickLiveTfOption('1',sub,'Đ');assert.equal(circle.classList.contains('done'),false);assert.match(circle.getAttribute('aria-label'),/3\/4/);
 h.c.pickLiveTfOption('1','d','S');assert.equal(circle.classList.contains('done'),true);h.c.pickLiveTfOption('1','d','S');assert.equal(circle.classList.contains('done'),false);
 h.c.pickLiveSaAnswer('1','0');assert.equal(h.el('map-exam-question-sa-1').classList.contains('done'),true);h.c.pickLiveSaAnswer('1','  ');assert.equal(h.el('map-exam-question-sa-1').classList.contains('done'),false);
});
test('marks persist with the same attempt, never change answers and can be removed',async()=>{
 const h=harness();h.c.renderLiveExamAnswerSheet();h.c.pickLiveOption('1','A');const answers=JSON.stringify(h.c.studentLiveAnswers);h.c.toggleExamQuestionMark('mcq','1');
 const circle=h.el('map-exam-question-mcq-1');assert.ok(circle.classList.contains('done'));assert.ok(circle.classList.contains('marked'));assert.equal(JSON.stringify(h.c.studentLiveAnswers),answers);
 const saved=JSON.parse([...h.storage.values()][0]);assert.equal(saved.markedQuestions.mcq['1'],true);assert.equal(h.drafts.at(-1)[1].markedQuestions,undefined);
 await h.c.prepareExamRoom(fixtureExam,false,saved);assert.ok(h.el('map-exam-question-mcq-1').classList.contains('marked'));
 h.c.toggleExamQuestionMark('mcq','1');assert.equal(h.el('map-exam-question-mcq-1').classList.contains('marked'),false);
 await h.c.prepareExamRoom(fixtureExam,false,null);assert.deepEqual(JSON.parse(h.run('JSON.stringify(examMarkedQuestions)')),{mcq:{},tf:{},sa:{}});
});
test('legacy drafts without marks restore and review cannot change marks or answers',async()=>{
 const h=harness();await h.c.prepareExamRoom(fixtureExam,false,{attemptId:'attempt-1',answers:{mcq:{1:'B'}}});assert.equal(h.c.studentLiveAnswers.mcq['1'],'B');
 const valid=h.c.normalizeExamMarks({mcq:{1:true,99:true},tf:{1:'true'},sa:{1:true}});assert.deepEqual(JSON.parse(JSON.stringify(valid)),{mcq:{1:true},tf:{},sa:{1:true}});
 h.c.isLiveReviewMode=true;const before=JSON.stringify(h.c.studentLiveAnswers);h.c.toggleExamQuestionMark('mcq','1');h.c.pickLiveOption('1','A');assert.equal(JSON.stringify(h.c.studentLiveAnswers),before);
});
test('normal save notices are hidden while save failures remain visible',()=>{
 const h=harness();h.c.showExamDraftStatus('Đã lưu trên thiết bị và máy chủ');assert.equal(h.el('examDraftSaveStatus').hidden,true);assert.equal(h.el('examDraftSaveStatus').textContent,'');
 h.c.showExamDraftStatus('Không lưu được',true);assert.equal(h.el('examDraftSaveStatus').hidden,false);assert.match(h.el('examDraftSaveStatus').textContent,/Không lưu được/);
});
test('repeated open clicks share a request and restore controls after completion',async()=>{
 const h=harness();let resolve,count=0;h.c.BioBling.call=()=>{count++;return new Promise(r=>resolve=r);};
 const first=h.c.startExamRoom(fixtureExam),second=h.c.startExamRoom(fixtureExam);assert.equal(first,second);assert.equal(count,1);assert.equal(h.el('examOpenProgress').hidden,false);
 resolve({exam:fixtureExam,attemptId:'attempt-1',answers:{},startedAt:1,expiresAt:null});await first;assert.equal(h.el('examOpenProgress').hidden,true);assert.ok(h.el('liveExamModal').classList.contains('open'));
});
test('document starts loading without a blank navigation and retries only when requested',()=>{
 const h=harness(),frame=h.el('liveExamIframe');let srcWrites=0;const original=frame.setAttribute.bind(frame);frame.setAttribute=(key,value)=>{if(key==='src')srcWrites++;return original(key,value);};
 h.c.loadExamDocument('https://example.com/exam');assert.equal(frame.getAttribute('src'),'https://example.com/exam');assert.equal(srcWrites,1);assert.equal(h.el('examDocumentLoading').hidden,false);
 h.c.loadExamDocument('https://example.com/exam');assert.equal(srcWrites,1);frame.onload();assert.equal(h.el('examDocumentLoading').hidden,true);
 h.c.reloadLiveExamDocument();assert.equal(srcWrites,2);const timeout=[...h.timers.values()].find(t=>t.ms===12000);timeout.cb();assert.match(h.el('examDocumentLoading').textContent,/tải chậm/);
 h.c.resetExamDocument();assert.equal(h.el('examDocumentLoading').hidden,true);assert.equal(frame.getAttribute('src'),'about:blank');
});

test('an invalid document clears the previous exam instead of displaying stale questions',()=>{
 const h=harness();h.c.loadExamDocument('https://example.com/previous');h.c.loadExamDocument('');
 assert.equal(h.el('liveExamIframe').getAttribute('src'),'about:blank');assert.equal(h.el('liveExamIframe').getAttribute('data-loaded-url'),null);
 assert.match(h.el('examDocumentLoading').textContent,/chưa có đường dẫn/);assert.equal(h.el('examDocumentLoading').hidden,false);
});

test('the opening screen shows the selected exam immediately and dismisses on connection failure',async()=>{
 const h=harness(),progress=h.el('examOpenProgress');let reject;
 progress.showModal=()=>{progress.open=true;};progress.close=()=>{progress.open=false;};
 h.c.BioBling.call=()=>new Promise((_,fail)=>{reject=fail;});
 const opening=h.c.startExamRoom(fixtureExam);
 assert.equal(progress.open,true);assert.equal(h.el('examOpeningName').textContent,fixtureExam.title);
 reject(new Error('Mất kết nối'));await opening;assert.equal(progress.hidden,true);assert.equal(progress.open,false);
});

test('grading feedback stays open during submission, closes on failure and permits a successful retry', async () => {
  const h = harness();
  const source = parseHTML(html).document;
  for (const id of ['examGradingProgress', 'examResultScoreModal']) {
    h.document.body.insertAdjacentHTML('beforeend', source.getElementById(id).outerHTML);
  }
  const progress = h.el('examGradingProgress');
  progress.showModal = () => { progress.open = true; };
  progress.close = () => { progress.open = false; };
  let finish, submissions = 0;
  h.c.BioBling.submit = () => { submissions++; return new Promise(resolve => { finish = resolve; }); };
  h.c.markStudentLiveExamStatus = () => {};
  h.run(html.slice(html.indexOf('    async function submitLiveExam()'), html.indexOf('    function exitExamToHome()')));
  const first = h.c.submitLiveExam();
  assert.equal(progress.open, true);
  await h.c.submitLiveExam();
  assert.equal(submissions, 1);
  finish(null);
  await first;
  assert.equal(progress.open, false);
  assert.equal(h.el('btnLiveSubmitExam').disabled, false);
  const retry = h.c.submitLiveExam();
  assert.equal(progress.open, true);
  finish({id:'sample',answers:{},score:8,maxScore:10});
  await retry;
  assert.equal(progress.open, false);
  assert.equal(h.el('resultScoreNumber').textContent, '8');
  assert.ok(h.el('examResultScoreModal').classList.contains('open'));
});

test('start requests native fullscreen synchronously and duplicate clicks do not restart it',async()=>{
 const h=harness();let finish;
 h.c.BioBling.call=()=>new Promise(r=>{finish=r;});
 const task=h.c.startExamRoom(fixtureExam);
 assert.equal(h.fullscreen,1);
 assert.equal(h.c.startExamRoom(fixtureExam),task);
 assert.equal(h.fullscreen,1);
 finish({exam:fixtureExam,attemptId:'attempt-1',startedAt:1,expiresAt:null,answers:{}});
 await task;
 assert.ok(h.el('liveExamModal').classList.contains('open'));
});
test('a rejected native fullscreen falls back, and a failed start exits only fullscreen it entered',async()=>{
 const h=harness();let exits=0;
 h.c.enterExamFullscreenIfNeeded=()=>Promise.resolve(false);
 h.c.exitExamFullscreenIfActive=()=>{exits++;};
 await h.c.startExamRoom(fixtureExam);
 assert.ok(h.el('liveExamModal').classList.contains('open'));
 assert.equal(exits,0);
 const fail=harness();
 fail.c.enterExamFullscreenIfNeeded=()=>Promise.resolve(true);
 fail.c.exitExamFullscreenIfActive=()=>{exits++;};
 fail.c.BioBling.call=async()=>{throw new Error('mất kết nối');};
 await fail.c.startExamRoom(fixtureExam);
 assert.equal(exits,1);
 assert.equal(fail.el('liveExamModal').classList.contains('open'),false);
});

test('a resumed timer uses the original server deadline and submits once', () => {
  const h=harness();
  let now=9000, submissions=0, tick;
  // linkedom has a read-only innerText getter. Supply the timer display used in browsers.
  Object.defineProperty(h.el('liveExamTimer'),'innerText',{value:'', writable:true});
  Object.assign(h.c,{
    Date:{now:()=>now}, examServerOffset:5000,
    setInterval(callback){tick=callback;return 7;},
    clearInterval(id){if(id===7)tick=null;},
    submitLiveExam(){submissions++;}
  });
  h.run(html.slice(html.indexOf('    function startExamTimer('),html.indexOf('    function confirmLiveSubmit(')));
  h.c.startExamTimer(16000);
  assert.equal(h.el('liveExamTimer').innerText,'00:02');
  now+=1000;
  h.c.startExamTimer(16000);
  assert.equal(h.el('liveExamTimer').innerText,'00:01');
  now+=1000;
  tick();
  assert.equal(h.el('liveExamTimer').innerText,'00:00');
  assert.equal(tick,null);
  assert.equal(submissions,1);
});

test('section headers show the maximum and per-question points without revealing answers',()=>{
  const h=harness();
  const titles=()=>{
    h.c.renderLiveExamAnswerSheet();
    return Array.from(h.el('liveAnswerSheetList').querySelectorAll('.exam-section-points'),n=>Array.from(n.children,x=>x.textContent));
  };
  const keys=n=>Object.fromEntries(Array.from({length:n},(_,i)=>[i+1,'']));
  const exam=h.c.activeExam;
  exam.mcqKeys=keys(15);
  exam.scoring={mcq:0.25,tfPoints:[0.1,0.25,0.5,1.2],sa:0.4};
  assert.deepEqual(titles(),[
    ['15 câu','3,75 điểm cả phần','0,25 điểm/câu'],
    ['1 câu','1,2 điểm cả phần','Tối đa 1,2 điểm/câu'],
    ['1 câu','0,4 điểm cả phần','0,4 điểm/câu']
  ]);
  exam.scoring.mcq=0;
  assert.equal(titles()[0][2],'0 điểm/câu');
  delete exam.scoring;
  assert.equal(titles()[2][2],'1 điểm/câu');
  exam.mcqKeys=keys(18);exam.tfKeys=keys(4);exam.saKeys=keys(6);
  assert.deepEqual(titles()[2],['6 câu','1,5 điểm cả phần','0,25 điểm/câu']);
  exam.practiceOnly=true;
  assert.deepEqual(titles(),[['18 câu'],['4 câu'],['6 câu']]);
  const essay=h.c.makeExamSectionTitle({essayMax:3},'essay','Tự luận',2);
  assert.match(essay.textContent,/3 điểm cả phần/);
  assert.doesNotMatch(essay.textContent,/điểm\/câu/);
});

test('draft grace period starts on exit, stays valid while reading and cannot remove a replacement',()=>{
  const h=harness(),exam=h.c.activeExam,key=h.c.examDraftKey(exam);
  let now=1000000;
  h.c.Date={now:()=>now};
  h.c.currentExamClassFilter='';
  h.c.persistExamDraft();
  now+=301000;
  assert.ok(h.c.readExamDraft(exam));
  h.c.persistExamDraft(true);
  h.c.activeExam=null;
  now+=299999;
  assert.ok(h.c.readExamDraft(exam));
  const timeout=[...h.timers.values()].find(t=>t.ms===1);
  now++;
  timeout.cb();
  assert.equal(h.storage.has(key),false);
  assert.equal(h.c.readExamDraft(exam),null);
  const replacement={userId:2,examCode:exam.code,attemptId:'second',savedAt:now,answers:{}};
  h.storage.set(key,JSON.stringify(replacement));
  timeout.cb();
  assert.equal(h.c.readExamDraft(exam).attemptId,'second');
  now+=300000;
  assert.equal(h.c.readExamDraft(exam),null);
  assert.equal(h.storage.has(key),false);
});

test('live review redraws only the changed question',()=>{
  const h=harness();
  h.c.isLiveReviewMode=h.c.isLiveSpectatorMode=true;
  h.c.renderLiveExamAnswerSheet();
  const row=h.el('exam-question-mcq-1'),other=h.el('exam-question-mcq-2');
  h.c.studentLiveAnswers.mcq[1]='A';
  h.c.renderLiveExamAnswerSheet(new Set([row.id]));
  assert.notEqual(h.el(row.id),row);
  assert.equal(h.el(other.id),other);
});
test('offline timeout locks the answers and retries the same attempt after two seconds',async()=>{
  const h=harness(),source=parseHTML(html).document;
  for(const id of ['examGradingProgress','examResultScoreModal'])h.document.body.insertAdjacentHTML('beforeend',source.getElementById(id).outerHTML);
  const progress=h.el('examGradingProgress'),ids=[];
  progress.showModal=()=>{progress.open=true;};progress.close=()=>{progress.open=false;};
  h.c.renderLiveExamAnswerSheet();
  h.c.examServerOffset=0;h.c.activeDraftExpiresAt=Date.now()-1;
  h.c.BioBling.submit=async(id,answers,expired)=>{
    ids.push([id,expired]);if(ids.length===1)throw Error('Offline');
    return {id,answers,score:7,maxScore:10};
  };
  h.run(html.slice(html.indexOf('    async function submitLiveExam()'),html.indexOf('    function exitExamToHome()')));
  await h.c.submitLiveExam();
  assert.equal(h.el('exam-question-sa-1').querySelector('input').disabled,true);
  const retry=[...h.timers.values()].find(t=>t.ms===2000);
  assert.ok(retry);retry.cb();await new Promise(r=>setImmediate(r));
  assert.deepEqual(ids,[['attempt-1',true],['attempt-1',true]]);
  assert.equal(h.el('resultScoreNumber').textContent,'7');
});


test('answer changes write one local draft, and repeated short-answer value does not write again',()=>{
  const h=harness(),key=h.c.examDraftKey();
  h.c.pickLiveSaAnswer('1','0,5');
  h.c.pickLiveSaAnswer('1','0,5');
  assert.deepEqual(h.writes,{local:1,session:0});
  assert.equal(h.drafts.length,1);
  assert.equal(JSON.parse(h.storage.get(key)).answers.sa['1'],'0,5');
  h.c.pickLiveOption('1','B');
  assert.deepEqual(h.writes,{local:2,session:0});
  assert.equal(h.c.readExamDraft(h.c.activeExam).answers.mcq['1'],'B');
});

test('a newer session-storage fallback takes precedence over an older local draft',()=>{
  const h=harness(),key=h.c.examDraftKey();
  let now=12345678;h.c.Date={now:()=>now};
  h.c.pickLiveOption('1','A');
  now+=50;h.blocked.local=true;h.c.pickLiveOption('1','B');
  assert.deepEqual(h.writes,{local:2,session:1});
  assert.equal(JSON.parse(h.storage.get(key)).answers.mcq['1'],'A');
  h.run('delete _memoryStore[examDraftKey()]');
  assert.equal(h.c.readExamDraft(h.c.activeExam).answers.mcq['1'],'B');
});

test('blocked browser storage still queues the server save and warns on the exam screen',()=>{
  const h=harness(),key=h.c.examDraftKey();
  h.blocked.local=h.blocked.session=true;
  h.c.pickLiveTfOption('1','a','Đ');
  assert.equal(h.storage.has(key),false);assert.equal(h.sessionStorage.has(key),false);
  assert.equal(h.drafts.length,1);assert.equal(h.drafts[0][1].tf['1'].a,'Đ');
  assert.match(h.el('examDraftSaveStatus').textContent,/không lưu được bản nháp/);
  assert.equal(h.c.readExamDraft(h.c.activeExam).answers.tf['1'].a,'Đ');
});

test('acknowledged idle heartbeats keep local recovery and live supervision without resending unchanged answers',async()=>{
  const h=harness(),callbacks=[],live=[],server=h.c.BioBling;
  h.c.setInterval=(cb,ms)=>{callbacks.push({cb,ms});return callbacks.length;};
  h.c.syncStudentLiveExamStateToRtdb=()=>live.push(h.c.activeDraftAttemptId);
  h.run(html.slice(html.indexOf('      BioBling.onDraftSaved='),html.indexOf("      const sessionLoading=document.getElementById(")));
  await h.c.prepareExamRoom(fixtureExam);
  const pulse=callbacks.find(t=>t.ms===15000).cb;
  assert.equal(h.drafts.length,1);
  server.onDraftSaved('attempt-1');
  for(let i=0;i<20;i++)pulse();
  assert.equal(h.drafts.length,1);
  assert.equal(live.length,21);
  assert.equal(h.writes.local,21);
  h.c.pickLiveOption('1','B');
  server.onDraftSaved('old-attempt');
  server.onDraftError(Error('Offline'),'attempt-1');
  pulse();
  assert.equal(h.drafts.length,3);
  assert.equal(h.drafts.at(-1)[1].mcq[1],'B');
  server.onDraftSaved('attempt-1');pulse();
  assert.equal(h.drafts.length,3);
  h.document.hidden=true;pulse();
  assert.equal(h.drafts.length,3);
  h.c.persistExamDraft(true);
  assert.equal(h.drafts.length,4);
  assert.equal(h.drafts.at(-1)[2],true);
  h.document.hidden=false;
  server.onDraftSaved('attempt-1');h.c.persistExamDraft();
  assert.equal(h.drafts.length,5);
});

test('interrupted manual submit restores the newest draft urgently but never writes past the deadline or on denial',async()=>{
  const source=parseHTML(html).document;
  for(const [status,expired,expected] of [[503,false,1],[0,false,1],[403,false,0],[503,true,0]]){
    const h=harness();
    h.document.body.insertAdjacentHTML('beforeend',source.getElementById('examGradingProgress').outerHTML);
    const progress=h.el('examGradingProgress');
    progress.showModal=()=>{progress.open=true;};progress.close=()=>{progress.open=false;};
    h.c.examServerOffset=0;
    h.c.activeDraftExpiresAt=Date.now()+(expired?-1:5000);
    h.c.studentLiveAnswers.sa[1]='0,25';
    h.c.BioBling.submit=async()=>{throw Object.assign(Error('Không thể nộp'),{status});};
    h.run(html.slice(html.indexOf('    async function submitLiveExam()'),html.indexOf('    function exitExamToHome()')));
    await h.c.submitLiveExam();
    assert.equal(h.drafts.length,expected);
    if(expected){
      const [id,answers,urgent]=h.drafts[0];
      assert.equal(id,'attempt-1');assert.equal(answers.sa[1],'0,25');assert.equal(urgent,true);
    }
    assert.equal(h.el('btnLiveSubmitExam').disabled,false);
    assert.equal(h.c.examDraftCompleted,false);
    assert.equal(h.c.readExamDraft(h.c.activeExam).answers.sa[1],'0,25');
  }
});

test('spectator changes paint only the affected navigation items and keep totals exact',()=>{
  const h=harness();
  h.c.isLiveReviewMode=h.c.isLiveSpectatorMode=true;
  h.c.renderLiveExamAnswerSheet();
  const paint=h.c.paintQuestionItem,calls=[];
  h.c.paintQuestionItem=item=>{calls.push(item.type+item.q);paint(item);};
  h.c.studentLiveAnswers={mcq:{1:'A'},tf:{1:{a:'Đ',b:'S'}},sa:{1:'0'}};
  const ids=parts=>new Set(parts.map(part=>'exam-question-'+part+'-1'));
  h.c.renderLiveExamAnswerSheet(ids(['mcq','tf','sa']));
  assert.deepEqual(calls,['mcq1','tf1','sa1']);
  assert.equal(h.el('liveAnsweredCount').textContent,'2');
  assert.ok(h.el('map-exam-question-tf-1').classList.contains('partial'));
  calls.length=0;
  h.c.studentLiveAnswers={tf:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},sa:{1:'0'}};
  h.c.renderLiveExamAnswerSheet(ids(['mcq','tf']));
  assert.deepEqual(calls,['mcq1','tf1']);
  assert.equal(h.el('liveAnsweredCount').textContent,'2');
  assert.ok(h.el('map-exam-question-tf-1').classList.contains('done'));
  assert.ok(!h.el('map-exam-question-mcq-1').classList.contains('done'));
});

test('rapid navigation keeps a single active highlight until the last jump times out',()=>{
  const h=harness();h.c.renderLiveExamAnswerSheet();
  const a=h.el('exam-question-mcq-1'),b=h.el('exam-question-sa-1');
  a.scrollIntoView=b.scrollIntoView=()=>{};
  h.c.jumpToExamQuestion('mcq',1);
  h.c.jumpToExamQuestion('sa',1);
  h.c.jumpToExamQuestion('sa',1);
  assert.ok(!a.classList.contains('question-map-target'));
  assert.ok(b.classList.contains('question-map-target'));
  const pending=[...h.timers.values()].filter(t=>t.ms===1500);
  assert.equal(pending.length,1);
  pending[0].cb();
  assert.ok(!b.classList.contains('question-map-target'));
});
