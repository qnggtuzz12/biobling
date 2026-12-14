import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import vm from 'node:vm';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('    function compareExamSubmissions('),html.indexOf('    function findExamByCodeSafe('));
function row(n,opts={}){
 return {id:'submit-'+n,userId:n%40,examCode:'EX',fullName:'Student '+n,username:'user'+(n%40),
  submittedAt:new Date(1700000000000+n*1000).toISOString(),score:6,mcqCorrect:1,mcqTotal:2,mcqAnswered:1,
  tfTotalSubCount:0,saTotal:0,...opts};
}
function fixture(records){
 const {document}=parseHTML('<html><body><select id="selAdminScoreboardExam"></select><select id="v8ScoreAttemptFilter"></select><div id="adminScoreboardModal"></div><div id="adminScoreboardSummary"></div><div id="adminScoreboardTableWrapper"></div><div id="examAttemptHistoryModal"></div><p id="examAttemptHistoryTitle"></p><p id="examAttemptHistorySubtitle"></p><div id="examAttemptHistoryBody"></div></body></html>');
 const by=id=>document.getElementById(id);const captures=[];
 Object.defineProperty(by('selAdminScoreboardExam'),'value',{value:'EX',writable:true});
 Object.defineProperty(by('v8ScoreAttemptFilter'),'value',{value:'all',writable:true});
 const c={document,studentSubmissions:records,currentUser:{id:2,uid:'teacher',role:'admin'},
  examsList:[{code:'EX',title:'Test exam',mcqKeys:{1:'A',2:'B'}}],scoreboardV8Tab:'students',
  console,Blob,URL:{createObjectURL:blob=>{captures.push(blob);return 'blob:fake';},revokeObjectURL(){}},setTimeout(){},
  escapeHTML:s=>String(s).replace(/[&<>"]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[x])),
  setElText:(id,value)=>{by(id).textContent=String(value);}};
 vm.runInNewContext(source,c);
 return {c,by,captures,board:by('adminScoreboardTableWrapper'),history:by('examAttemptHistoryBody')};
}
test('1200 attempt numbers reuse a single grouping and stay correct after new results arrive',()=>{
 let reads=0;
 const rows=Array.from({length:1200},(_,n)=>{
  const s=row(n);Object.defineProperty(s,'examCode',{get(){reads++;return 'EX';}});return s;
 }).reverse();
 const {c}=fixture(rows);
 const ordered=c.examSubmissionsFor('EX');
 assert.equal(ordered[0].id,'submit-0');
 for(let k=0;k<ordered.length;k++)assert.equal(c.attemptNumberFor(ordered[k]),Math.floor(k/40)+1);
 assert.ok(reads<=2400,'no repeated scan per row');
 const fresh=row(1202);c.studentSubmissions=c.studentSubmissions.concat(fresh);
 assert.equal(c.attemptNumberFor(fresh),31);
 assert.equal(c.examSubmissionsFor('EX','2').at(-1),fresh);
 c.studentSubmissions=[];c.resetExamSubmissionIndex();
 assert.equal(c.examSubmissionsFor('EX').length,0);
});

test('table pagination bounds rendered rows and CSV still includes every selected submission',async()=>{
 const f=fixture(Array.from({length:122},(_,i)=>row(i)));
 f.c.renderAdminScoreboardContent();
 assert.equal(f.board.querySelectorAll('tbody tr').length,50);
 assert.equal(f.board.querySelector('[role=status]').textContent,'Lượt 1–50 / 122');
 f.board.querySelector('[data-score-page="1"]').click();
 assert.equal(f.board.querySelector('[role=status]').textContent,'Lượt 51–100 / 122');
 assert.match(f.board.querySelector('tbody tr').textContent,/Student 50/);
 f.board.querySelector('[data-score-page="1"]').click();
 assert.equal(f.board.querySelectorAll('tbody tr').length,22);
 assert.equal(f.board.querySelector('[data-score-page="1"]').disabled,true);
 f.c.exportAdminScoreboardCSV();
 const csv=await f.captures[0].text();
 assert.equal(csv.split('\r\n').length,123);
 assert.match(csv,/Student 0/);assert.match(csv,/Student 121/);
 f.by('v8ScoreAttemptFilter').value='latest';f.c.renderAdminScoreboardContent();
 assert.equal(f.board.querySelectorAll('tbody tr').length,40);
 assert.equal(f.board.querySelector('[data-score-page]'),null);
});

test('history pages keep original attempt numbers and open the exact selected submission',()=>{
 const f=fixture(Array.from({length:61},(_,i)=>row(i,{userId:2})));
 f.c.openExamAttemptHistory('EX');
 assert.equal(f.history.querySelectorAll('tbody tr').length,25);
 f.history.querySelector('[data-score-page="1"]').click();
 const first=f.history.querySelector('tbody tr');
 assert.match(first.textContent,/Lần 26/);
 assert.match(first.querySelector('button').getAttribute('onclick'),/submit-25/);
 f.c.closeExamAttemptHistory();f.c.openExamAttemptHistory('EX');
 assert.match(f.history.querySelector('tbody tr').textContent,/Lần 1/);
});

test('missing scores do not beat real zero points in the best-attempt view',()=>{
 const {c}=fixture([row(1,{score:0}),row(41,{score:null}),row(81,{score:7,essayPending:true})]);
 assert.equal(c.selectedExamSubmissions('EX','best')[0].id,'submit-1');
 assert.equal(c.selectedExamSubmissions('EX','latest')[0].id,'submit-81');
});
