import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('    let liveFeedRequest='),html.indexOf('    function ',html.indexOf('      for(const [key,old] of cards)')));
const row=(id,fields={})=>({sessionKey:'s'+id,attemptId:'attempt'+id,examCode:'EX'+(id%3),examTitle:'Đề '+(id%3),fullName:'Học viên '+id,username:'u'+id,startedAt:id,expiresAt:60_000,status:'active',totalCount:2,answeredCount:0,answers:{mcq:{}},updatedAt:1000,...fields});
function harness(){
 const {document}=parseHTML('<html><body><div id="liveProctorModal" class="open"><select id="proctorExamFilterSelect"></select><div id="proctorMultiWallContainer"></div></div><div id="liveProctorActiveCount"></div></body></html>');
 // Use a fresh fragment per assignment; linkedom keeps a cached template.content.
 const create=document.createElement.bind(document);
 document.createElement=name=>{
  if(name!=='template')return create(name);
  return {set innerHTML(value){this.content=create('div');this.content.innerHTML=value;}};
 };
 const by=id=>document.getElementById(id),select=by('proctorExamFilterSelect'),wall=by('proctorMultiWallContainer'),requests=[],events={},errors=[];
 Object.defineProperty(select,'value',{value:'all',writable:true});
 document.addEventListener=(type,cb)=>events[type]=cb;
 let now=1000,globalScans=0,controls=0,scores=0;
 const real=document.querySelectorAll.bind(document);
 document.querySelectorAll=(...args)=>{globalScans++;return real(...args);};
 const ctx=vm.createContext({
  document,AbortController,setInterval(){},Date:class extends Date{static now(){return now;}},
  currentUser:{id:2,uid:'teacher',role:'admin'},liveExamsDataMap:{},isLiveSpectatorMode:false,spectatingSessionKey:'',
  examsList:Array.from({length:3},(_,i)=>({code:'EX'+i,title:'Đề '+i,mcqKeys:{1:'A',2:'B'}})),
  setElText:(id,v)=>{if(by(id))by(id).textContent=String(v);},escapeHTML:x=>String(x),
  normalizeShortExamAnswer:x=>String(x),computeScoreForAnswersAndKeys:()=>{scores++;return {finalScore:0};},
  updateLiveControls:()=>controls++,cancelLiveOpening(){},liveOpening:null,pendingLiveSignals:new Map(),
  showExamDraftStatus:msg=>errors.push(msg),
  updateSpectatorRoomFromRealtime(){},rtdb:{ref:()=>({on(){}})},
  BioBling:{call:(path,data,{signal})=>new Promise((resolve,reject)=>requests.push({path,data,signal,resolve,reject}))}
 });
 vm.runInContext(source,ctx);
 const feed=rows=>ctx.applyLiveFeed(Object.fromEntries(rows.map(r=>[r.sessionKey,r])));
 const card=(i)=>Array.from(wall.children).find(x=>x.dataset.liveSession==='s'+i);
 return {ctx,feed,card,requests,by,events,errors,select,wall,advance:ms=>now+=ms,
  globalScans:()=>globalScans,controls:()=>controls,scores:()=>scores};
}
test('100-student wall only recalculates the changed card and ticks without global DOM scans',()=>{
 const h=harness(),rows=Array.from({length:100},(_,i)=>row(i+1));
 h.feed(rows);assert.equal(h.scores(),100);assert.equal(h.wall.children.length,100);
 const same=h.card(1),changed=h.card(2),input=changed.querySelector('input'),clock=changed.querySelector('[data-mentor-timer]');
 input.value='Tin nhắn chưa gửi';input.focus();
 h.feed(rows.map(r=>r.sessionKey==='s2'?{...r,status:'submitted',answeredCount:2,answers:{mcq:{1:'A',2:'B'}}}:{...r,updatedAt:r.updatedAt+1}));
 assert.equal(h.scores(),101);assert.equal(h.card(1),same);assert.equal(h.card(2),changed);
 assert.equal(changed.querySelector('input'),input);assert.equal(input.value,'Tin nhắn chưa gửi');
 assert.notEqual(changed.querySelector('[data-mentor-timer]'),clock);
 assert.equal(changed.querySelector('[data-mentor-timer]').textContent,'Đã nộp');
 const before=same.querySelector('[data-mentor-timer]').textContent;
 h.advance(2000);h.ctx.paintMentorClocks();
 assert.notEqual(same.querySelector('[data-mentor-timer]').textContent,before);
 assert.equal(h.globalScans(),0);
 assert.equal(h.controls(),0);
 h.select.value='EX1';h.ctx.renderLiveProctorModalContent();
 assert.ok(Array.from(h.wall.children).every(x=>Number(x.dataset.liveSession.slice(1))%3===1));
 h.feed([]);assert.equal(vm.runInContext('mentorTimers.size',h.ctx),0);
 assert.equal(h.wall.children.length,1);
});
test('closing and reopening the wall can start a fresh read while the old request is still settling',async()=>{
 const h=harness();
 const stale=h.ctx.refreshLiveFeed();
 await h.ctx.refreshLiveFeed();assert.equal(h.requests.length,1);
 h.ctx.closeLiveProctorModal();assert.equal(h.requests[0].signal.aborted,true);
 h.ctx.openLiveProctorModal();assert.equal(h.requests.length,2);
 h.requests[0].resolve({revision:'old',live_exams:{s1:row(1)}});await stale;
 assert.equal(h.card(1),undefined);
 h.requests[1].resolve({revision:'new',live_exams:{s2:row(2)}});await new Promise(setImmediate);
 assert.ok(h.card(2));assert.equal(vm.runInContext('liveFeedRevision',h.ctx),'new');
});
test('closing the wall keeps polling when a mentor is still watching an individual attempt',async()=>{
 const h=harness();h.ctx.isLiveSpectatorMode=true;
 const pending=h.ctx.refreshLiveFeed();
 h.ctx.closeLiveProctorModal();
 assert.equal(h.requests[0].signal.aborted,false);
 h.ctx.document.hidden=true;h.events.visibilitychange();assert.equal(h.requests[0].signal.aborted,true);
 h.requests[0].reject(Error('Canceled'));await pending;assert.deepEqual(h.errors,[]);
});

test('live answers patch only the changed mini cells without losing scroll, clock, input, points or progress',()=>{
 const h=harness();
 vm.runInContext(html.slice(html.indexOf('    function computeScoreForAnswersAndKeys('),html.indexOf('    async function saveInlineEditedKeysToMasterExam(')),h.ctx);
 vm.runInContext(html.slice(html.indexOf('    function normalizeShortExamAnswer('),html.indexOf('    async function submitLiveExam(')),h.ctx);
 const exam=h.ctx.examsList[1];
 Object.assign(exam,{revision:'a',tfKeys:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},saKeys:{1:'0'},scoring:{mcq:1,tfPoints:[0.1,0.25,0.5,1],sa:2}});
 const update=(answers,answeredCount)=>h.feed([row(1,{totalCount:4,answers,answeredCount})]);
 update({},0);
 const card=h.card(1),grid=card.querySelector('.wall-mini-grid'),clock=card.querySelector('[data-mentor-timer]'),input=card.querySelector('input');
 const cells=Array.from(grid.children);
 grid.scrollTop=48;input.value='unsent';
 update({mcq:{1:'A'},tf:{1:{a:'Đ',b:'S'}},sa:{1:0}},2);
 assert.equal(card.querySelector('.wall-mini-grid'),grid);
 assert.equal(grid.scrollTop,48);
 assert.equal(card.querySelector('[data-mentor-timer]'),clock);
 assert.equal(card.querySelector('input'),input);assert.equal(input.value,'unsent');
 cells.forEach((cell,i)=>assert.equal(grid.children[i],cell));
 assert.equal(cells[0].textContent,'1:A');assert.ok(cells[0].classList.contains('c-ok'));
 assert.equal(cells[1].textContent,'2:⚪');
 assert.equal(cells[2].textContent,'ĐS1:2/4');assert.equal(cells[3].textContent,'TL1:0');
 assert.ok(cells[3].classList.contains('c-ok'));
 assert.equal(card.querySelector('[data-wall-answered]').textContent,'2/4');
 assert.equal(card.querySelector('[data-wall-percent]').textContent,'(50%)');
 assert.equal(card.querySelector('[data-wall-progress]').style.width,'50%');
 assert.equal(card.querySelector('[data-wall-score]').textContent,'3.25 đ');
 update({mcq:{1:'B'},tf:{1:{a:'S',b:'Đ'}},sa:{1:'0'}},2);
 assert.equal(cells[0].textContent,'1:B');assert.ok(cells[0].classList.contains('c-err'));
 assert.match(cells[0].title,/Đ\/A: A/);
 assert.equal(card.querySelector('[data-wall-score]').textContent,'2 đ');
 update({},0);assert.equal(cells[0].textContent,'1:⚪');
 assert.equal(cells[2].textContent,'ĐS1:⚪');assert.equal(cells[3].textContent,'TL1:⚪');
 assert.equal(card.querySelector('[data-wall-score]').textContent,'0 đ');
 exam.revision='b';exam.mcqKeys[3]='C';
 h.feed([row(1,{totalCount:5,updatedAt:2222})]);
 assert.equal(card.querySelector('.wall-mini-grid').children.length,5);
 assert.equal(card.querySelector('input'),input);
});
