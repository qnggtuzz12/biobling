import test from 'node:test';
import assert from 'node:assert/strict';
import {grade,publicExam,canAccess,deadlineMs,validateKeys,studentSubmission} from '../src/domain.mjs';
import {dispatch,createHandler} from '../src/worker.mjs';
import {verifyIdentity,normalizeFirebase} from '../src/firebase.mjs';
const copy=x=>structuredClone(x);
const teacher={id:1,uid:'teacher',username:'admin1',fullName:'Teacher',role:'admin',status:'approved',classIds:[]};
const alice={id:2,uid:'alice',username:'alice',fullName:'Alice',role:'student',status:'approved',classId:'a',classIds:['a']};
const bob={id:3,uid:'bob',username:'bob',fullName:'Bob',role:'student',status:'approved',classId:'b',classIds:['b']};
const exam={code:'BIO_1',title:'Biology',targetClassIds:['a'],targetClassId:'a',timeLimit:50,isUnlimited:false,practiceOnly:false,deadline:'',rawDocsUrl:'https://docs.google.com/document/d/test/preview',embedUrl:'https://docs.google.com/document/d/test/preview',mcqKeys:{1:'B',2:'C'},tfKeys:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},saKeys:{1:'0',2:'1,5'},rawMcq:'SECRET',rawTf:'SECRET',rawSa:'SECRET',revision:'r1'};
class MemoryStore {
  constructor(){this.data={accounts:{1:copy(teacher),2:copy(alice),3:copy(bob)},exams:{BIO_1:copy(exam)},catalog:{classes:[{id:'a',name:'A'},{id:'b',name:'B'}],media:[{id:'ma',classIds:['a'],title:'A',url:'https://example.com/a'},{id:'mb',classIds:['b'],title:'B',url:'https://example.com/b'}],sessions:[{id:'sa',classId:'a'},{id:'sb',classId:'b'}]},legacySubmissions:{s1:{id:'s1',userId:2,gradingKeys:{secret:'KEY'},score:5},s2:{id:'s2',userId:3,score:7}}};}
  async get(path){if(!path)return copy(this.data);return copy(path.split('/').reduce((v,k)=>v?.[k],this.data)??null);}
  async put(path,value){if(!path){this.data=copy(value);return copy(value);}const keys=path.split('/');let p=this.data;for(const k of keys.slice(0,-1))p=p[k]??={};p[keys.at(-1)]=copy(value);return copy(value);}
  async patch(path,value){return this.put(path,{...await this.get(path),...value});}
  async transaction(path,fn){return this.put(path,await fn(await this.get(path)));}
  async request(path){return {value:await this.get(path),etag:'etag'};}
}
const env={OWNER_UID:'teacher',FIREBASE_PROJECT:'biobling',RELEASE_ENABLED:'true',ALLOWED_ORIGINS:'https://qnggtuzz12.github.io'};
const as=uid=>({uid,email:uid+'@example.com',name:uid});
const answers={mcq:{1:'B',2:'C'},tf:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},sa:{1:'0',2:'1.50'}};

test('snapshot delta omits unchanged data, sends deletions, rechecks access and reads accounts once',async()=>{
 const s=new MemoryStore(),get=s.get.bind(s);let accountReads=0;
 s.get=async path=>{if(path==='accounts')accountReads++;return get(path);};
 const first=await dispatch('/bootstrap',{delta:true,active:true},as('alice'),env,s);
 assert.equal(first.delta,true);assert.equal(first.exams.length,1);assert.equal(accountReads,1);
 const next=await dispatch('/snapshot',{delta:true,revisions:first.revisions},as('alice'),env,s);
 assert.equal(next.exams,undefined);assert.equal(next.users,undefined);assert.equal(accountReads,2);
 assert.deepEqual(next.revisions,first.revisions);
 s.data.exams={};s.data.accounts[2].classIds=['b'];s.data.accounts[2].classId='b';
 const changed=await dispatch('/snapshot',{delta:true,revisions:next.revisions},as('alice'),env,s);
 assert.deepEqual(changed.exams,[]);assert.equal(changed.classes[0].id,'b');assert.equal(changed.media[0].id,'mb');
 s.data.accounts[2].status='suspended';
 await assert.rejects(dispatch('/snapshot',{delta:true,revisions:changed.revisions},as('alice'),env,s),e=>e.status===403);
});

test('unchanged chat response is small, includes avatar changes and never bypasses membership checks',async()=>{
 const s=new MemoryStore();s.data.accounts[2].avatar='data:image/png;base64,'+'A'.repeat(5000);
 s.data.rooms={chat:{id:'chat',classId:'a',members:['1','2'],group:true}};
 s.data.messages={chat:Object.fromEntries(Array.from({length:100},(_,i)=>['m'+i,{id:'m'+i,author:'2',name:'Alice',content:'x'.repeat(1000),time:i}]))};
 const body={roomId:'chat',compact:true,conditional:true};
 const first=await dispatch('/social/messages',body,as('alice'),env,s);
 const next=await dispatch('/social/messages',{...body,revision:first.revision},as('alice'),env,s);
 assert.equal(next.unchanged,true);assert.equal(next.messages,undefined);
 assert.ok(JSON.stringify(next).length<150);assert.ok(JSON.stringify(first).length>100000);
 s.data.accounts[2].avatar='data:image/png;base64,BBBB';
 const avatar=await dispatch('/social/messages',{...body,revision:first.revision},as('alice'),env,s);
 assert.equal(avatar.unchanged,undefined);assert.equal(avatar.avatars['2'],s.data.accounts[2].avatar);
 s.data.messages.chat.new={id:'new',author:'1',content:'new',time:200};
 const incoming=await dispatch('/social/messages',{...body,revision:avatar.revision},as('alice'),env,s);assert.equal(incoming.messages.at(-1).id,'new');
 s.data.rooms.chat.members=['1'];
 await assert.rejects(dispatch('/social/messages',{...body,revision:incoming.revision},as('alice'),env,s),e=>e.status===403);
});

test('conditional live feed reports submission and signal acknowledgement changes',async()=>{
 const s=new MemoryStore();s.data.live={2:{BIO_1:{sessionKey:'2_BIO_1',status:'active',answers:{},signals:{one:{time:1}}}}};
 const first=await dispatch('/live/feed',{conditional:true},as('teacher'),env,s);
 const same=await dispatch('/live/feed',{conditional:true,revision:first.revision},as('teacher'),env,s);assert.equal(same.unchanged,true);
 s.data.live[2].BIO_1.status='submitted';s.data.live[2].BIO_1.signals.one.receivedAt=2;
 const changed=await dispatch('/live/feed',{conditional:true,revision:first.revision},as('teacher'),env,s);assert.equal(changed.live_exams['2_BIO_1'].status,'submitted');assert.equal(changed.live_exams['2_BIO_1'].signals.one.receivedAt,2);
 await assert.rejects(dispatch('/live/feed',{conditional:true,revision:changed.revision},as('alice'),env,s),e=>e.status===403);
});

test('preflight can be reused for ten minutes but unauthorized origins remain blocked',async()=>{
 const handler=createHandler();
 const allowed=await handler(new Request('https://api.example/social/messages',{method:'OPTIONS',headers:{Origin:env.ALLOWED_ORIGINS}}),env);
 assert.equal(allowed.status,204);assert.equal(allowed.headers.get('Access-Control-Max-Age'),'600');
 const blocked=await handler(new Request('https://api.example/social/messages',{method:'OPTIONS',headers:{Origin:'https://untrusted.example'}}),env);
 assert.equal(blocked.status,403);assert.equal(blocked.headers.get('Access-Control-Allow-Origin'),null);
});
test('compact chat deduplicates avatars, preserves legacy clients, and retains access checks',async()=>{
 const s=new MemoryStore();s.data.accounts[2].avatar='data:image/png;base64,'+'A'.repeat(2000);
 s.data.rooms={chat:{id:'chat',classId:'a',members:['1','2'],group:true}};
 s.data.messages={chat:Object.fromEntries(Array.from({length:100},(_,i)=>['m'+i,{id:'m'+i,author:'2',name:'Alice',content:'hello',time:i}]))};
 const compact=await dispatch('/social/messages',{roomId:'chat',compact:true},as('alice'),env,s);
 const legacy=await dispatch('/social/messages',{roomId:'chat'},as('alice'),env,s);
 assert.equal(compact.messages.length,100);assert.equal(Object.keys(compact.avatars).length,1);assert.equal(compact.messages[0].avatar,undefined);
 assert.equal(legacy.messages[0].avatar,s.data.accounts[2].avatar);
 assert.ok(JSON.stringify(compact).length<JSON.stringify(legacy).length/5);
 await assert.rejects(dispatch('/social/messages',{roomId:'chat',compact:true},as('bob'),env,s));
});
test('chat send returns committed messages without rereading history; retries remain idempotent',async()=>{
 const s=new MemoryStore();s.data.rooms={chat:{id:'chat',classId:'a',members:['1','2'],group:true}};
 const original=s.get.bind(s);let historyReads=0;s.get=async path=>{if(path==='messages/chat')historyReads++;return original(path);};
 const body={roomId:'chat',messageId:'same',content:'hello',compact:true};
 const first=await dispatch('/social/send',body,as('alice'),env,s);assert.equal(first.messages.length,1);assert.equal(historyReads,1);
 const again=await dispatch('/social/send',body,as('alice'),env,s);assert.equal(again.messages.length,1);assert.equal(historyReads,2);
 assert.equal(first.messages[0].id,again.messages[0].id);
 await assert.rejects(dispatch('/social/send',{...body,messageId:'different'},as('alice'),env,s),e=>e.status===429);
});
test('unread badges only include member rooms and read markers cannot hide newer incoming messages',async()=>{
 const s=new MemoryStore();s.data.rooms={chat:{id:'chat',classId:'a',members:['1','2'],group:true},other:{id:'other',classId:'b',members:['3'],group:true}};
 const sent=await dispatch('/social/send',{roomId:'chat',messageId:'m1',content:'hello'},as('teacher'),env,s);
 assert.deepEqual((await dispatch('/social/unread',{},as('alice'),env,s)).roomIds,['chat']);
 assert.deepEqual((await dispatch('/social/unread',{},as('teacher'),env,s)).roomIds,[]);
 assert.deepEqual((await dispatch('/social/unread',{},as('bob'),env,s)).roomIds,[]);
 const m=sent.messages[0];await dispatch('/social/read',{roomId:'chat',seen:[m]},as('alice'),env,s);
 assert.deepEqual((await dispatch('/social/unread',{},as('alice'),env,s)).roomIds,[]);
 s.data.messageHeads.chat['1']={id:'new',time:m.time+2000};
 await dispatch('/social/read',{roomId:'chat',seen:[m]},as('alice'),env,s);
 assert.deepEqual((await dispatch('/social/unread',{},as('alice'),env,s)).roomIds,['chat']);
 await assert.rejects(dispatch('/social/read',{roomId:'chat',seen:[m]},as('bob'),env,s));
 s.data.accounts[2].classIds=['b'];s.data.accounts[2].classId='b';assert.deepEqual((await dispatch('/social/unread',{},as('alice'),env,s)).roomIds,[]);
});
test('member profile colors persist, reject arbitrary CSS, and remain class scoped',async()=>{
 const s=new MemoryStore();
 await dispatch('/profile',{bio:'Mục tiêu Y khoa',vipTheme:'royal'},as('alice'),env,s);
 const own=await dispatch('/snapshot',{},as('alice'),env,s);
 assert.equal(own.profile.vipTheme,'royal');assert.equal(own.profile.bio,'Mục tiêu Y khoa');
 const other=await dispatch('/snapshot',{},as('bob'),env,s);
 assert.equal(other.users.some(u=>u.id===alice.id),false);
 const staff=await dispatch('/snapshot',{},as('teacher'),env,s);
 assert.equal(staff.users.find(u=>u.id===alice.id).vipTheme,'royal');
 await assert.rejects(dispatch('/profile',{vipTheme:'url(https://example.com)'},as('alice'),env,s));
 assert.equal((await s.get('accounts/'+alice.id)).vipTheme,'royal');
 for(const vipTheme of ['rose','teal','midnight','sunset'])await dispatch('/profile',{vipTheme},as('alice'),env,s);
 await dispatch('/profile',{studyLevel:3},as('alice'),env,s);
 await dispatch('/profile',{studyLevel:1},as('alice'),env,s);
 assert.equal((await s.get('accounts/'+alice.id)).studyLevel,3);
 await assert.rejects(dispatch('/profile',{studyLevel:99},as('alice'),env,s));
 assert.equal((await dispatch('/snapshot',{},as('teacher'),env,s)).users.find(u=>u.id===alice.id).studyLevel,3);
});
test('admin folding preferences persist, restore and never hide exams from students',async()=>{
 const s=new MemoryStore();await dispatch('/exam/visibility',{code:'BIO_1',hidden:true},as('teacher'),env,s);
 assert.deepEqual((await dispatch('/snapshot',{},as('teacher'),env,s)).hiddenExamCodes,['BIO_1']);
 const student=await dispatch('/snapshot',{},as('alice'),env,s);assert.deepEqual(student.hiddenExamCodes,[]);assert.ok(student.exams.some(e=>e.code==='BIO_1'));assert.ok(student.submissions.some(x=>x.id==='s1'));
 await assert.rejects(dispatch('/exam/visibility',{code:'BIO_1',hidden:true},as('alice'),env,s));
 await dispatch('/exam/visibility',{code:'BIO_1',hidden:false},as('teacher'),env,s);assert.deepEqual((await dispatch('/snapshot',{},as('teacher'),env,s)).hiddenExamCodes,[]);
});
test('live feed reports server-accepted submission without a client status call and denies students',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'feed'},as('alice'),env,s);
 await dispatch('/attempt/submit',{attemptId:'feed',answers},as('alice'),env,s);
 const feed=await dispatch('/live/feed',{},as('teacher'),env,s),row=feed.live_exams['2_BIO_1'];
 assert.equal(row.status,'submitted');assert.equal(row.attemptId,'feed');assert.deepEqual(row.answers,answers);assert.equal(row.totalCount,5);assert.equal(row.answeredCount,5);
 await assert.rejects(dispatch('/live/feed',{},as('alice'),env,s));
});
test('five-minute absence cancels an attempt permanently; shorter absences resume and submitted work is preserved',async()=>{
 const s=new MemoryStore();const start=id=>dispatch('/attempt/start',{code:'BIO_1',attemptId:id},as('alice'),env,s);
 await start('away');await dispatch('/attempt/presence',{attemptId:'away',visible:false},as('alice'),env,s);
 s.data.attempts.alice.away.absentSince=Date.now()-290000;
 assert.equal((await dispatch('/attempt/presence',{attemptId:'away',visible:true},as('alice'),env,s)).cancelled,false);
 s.data.attempts.alice.away.absentSince=Date.now()-301000;
 assert.equal((await dispatch('/attempt/presence',{attemptId:'away',visible:true},as('alice'),env,s)).cancelled,true);
 await assert.rejects(start('away'));await assert.rejects(dispatch('/attempt/submit',{attemptId:'away',answers},as('alice'),env,s));
 await start('new');await dispatch('/attempt/submit',{attemptId:'new',answers},as('alice'),env,s);
 s.data.attempts.alice.new.absentSince=Date.now()-900000;assert.equal((await dispatch('/attempt/presence',{attemptId:'new',visible:true},as('alice'),env,s)).cancelled,false);
 await start('closed');s.data.attempts.alice.closed.lastSeenAt=Date.now()-321000;await assert.rejects(start('closed'));
});
test('signal acknowledgements are restricted to the recipient and retries deduplicate',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'sig'},as('alice'),env,s);await dispatch('/live',{examCode:'BIO_1',attemptId:'sig',data:{}},as('alice'),env,s);
 const body={userId:'2',examCode:'BIO_1',signalId:'retry-1',kind:'banner',content:'Kiểm tra bài'};
 await dispatch('/signal',body,as('teacher'),env,s);await dispatch('/signal',body,as('teacher'),env,s);
 await dispatch('/signals/ack',{examCode:'BIO_1',ids:['retry-1'],userId:'2'},as('bob'),env,s);assert.equal(s.data.live[2].BIO_1.signals['retry-1'].receivedAt,undefined);
 await dispatch('/signals/ack',{examCode:'BIO_1',ids:['retry-1']},as('alice'),env,s);assert.ok(s.data.live[2].BIO_1.signals['retry-1'].receivedAt);assert.equal(Object.keys(s.data.live[2].BIO_1.signals).length,1);
});
test('expired deadline permits resuming an existing attempt but never creating a new one',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'resume'},as('alice'),env,s);
 await dispatch('/attempt/draft',{attemptId:'resume',answers},as('alice'),env,s);
 s.data.exams.BIO_1.deadline=new Date(Date.now()-1000).toISOString();s.data.attempts.alice.resume.expiresAt=Date.now()-1000;
 const resumed=await dispatch('/attempt/start',{code:'BIO_1',attemptId:'resume'},as('alice'),env,s);assert.deepEqual(resumed.answers,answers);
 await assert.rejects(dispatch('/attempt/start',{code:'BIO_1',attemptId:'new'},as('alice'),env,s));
 const submitted=await dispatch('/attempt/submit',{attemptId:'resume',answers:{mcq:{},tf:{},sa:{}}},as('alice'),env,s);assert.deepEqual(submitted.result.answers,answers);assert.equal(submitted.result.lateSubmission,true);
});
test('mentor emotes and banners reach only the intended student and survive draft updates',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'signals'},as('alice'),env,s);
 await dispatch('/live',{examCode:'BIO_1',attemptId:'signals',data:{}},as('alice'),env,s);
 for(const [kind,content] of [['emote','🔥'],['banner','Kiểm tra lại câu 2 nhé']])await dispatch('/signal',{userId:'2',examCode:'BIO_1',kind,content},as('teacher'),env,s);
 await dispatch('/live',{examCode:'BIO_1',attemptId:'signals',data:{}},as('alice'),env,s);
 const received=Object.values((await dispatch('/signals',{examCode:'BIO_1'},as('alice'),env,s)).signals);
 assert.equal(received.length,2);assert.ok(received.some(x=>x.kind==='emote'&&x.content==='🔥'));assert.ok(received.some(x=>x.kind==='banner'));
 assert.deepEqual((await dispatch('/signals',{examCode:'BIO_1',userId:'2'},as('bob'),env,s)).signals,{});
 await assert.rejects(dispatch('/signal',{userId:'2',examCode:'BIO_1',kind:'emote',content:'🔥'},as('alice'),env,s));
});
test('admin key correction atomically regrades submitted work and active attempts, preserves answers, and rejects stale edits',async()=>{
 const s=new MemoryStore();
 await dispatch('/attempt/start',{code:'BIO_1',attemptId:'done'},as('alice'),env,s);
 const before=(await dispatch('/attempt/submit',{attemptId:'done',answers},as('alice'),env,s)).result;
 await dispatch('/attempt/start',{code:'BIO_1',attemptId:'ongoing'},as('alice'),env,s);
 const correction={code:'BIO_1',revision:'r1',mcqKeys:{1:'A',2:'C'},tfKeys:exam.tfKeys,saKeys:exam.saKeys};
 await assert.rejects(dispatch('/exam/regrade',correction,as('alice'),env,s));
 const r=await dispatch('/exam/regrade',correction,as('teacher'),env,s);assert.equal(r.graded,1);assert.equal(r.active,1);
 const graded=s.data.attempts.alice.done.result;assert.equal(graded.score,before.score-.25);assert.deepEqual(graded.answers,before.answers);assert.equal(graded.previousScore,before.score);
 assert.equal(s.data.attempts.alice.ongoing.examSnapshot.mcqKeys[1],'A');assert.equal(Object.keys(s.data.regradeHistory).length,1);
 assert.equal((await dispatch('/snapshot',{},as('alice'),env,s)).submissions.find(x=>x.id==='done').feedback.mcq[1],'wrong');
 await assert.rejects(dispatch('/exam/regrade',correction,as('teacher'),env,s));assert.equal(Object.keys(s.data.regradeHistory).length,1);
 await assert.rejects(dispatch('/exam/regrade',{...correction,revision:r.exam.revision,mcqKeys:{1:'A'}},as('teacher'),env,s));
 const submitted=(await dispatch('/attempt/submit',{attemptId:'ongoing',answers},as('alice'),env,s)).result;assert.equal(submitted.score,graded.score);
});
test('submitted review reports correct, wrong and blank using the original exam without disclosing keys',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'review'},as('alice'),env,s);
 const input={mcq:{1:'B',2:'A'},tf:{1:{a:'Đ',b:'Đ'}},sa:{1:'0'}};
 const {result}=await dispatch('/attempt/submit',{attemptId:'review',answers:input},as('alice'),env,s);
 assert.deepEqual(result.feedback,{mcq:{1:'correct',2:'wrong'},tf:{1:{a:'correct',b:'wrong',c:'blank',d:'blank'}},sa:{1:'correct',2:'blank'}});
 assert.equal(result.gradingKeys,undefined);assert.equal(result.questionStructure.mcqKeys[1],'');
 s.data.exams.BIO_1.mcqKeys[1]='A';
 const snapshot=await dispatch('/snapshot',{},as('alice'),env,s);
 assert.deepEqual(snapshot.submissions.find(x=>x.id==='review').feedback,result.feedback);
 assert.ok(!(await dispatch('/snapshot',{},as('bob'),env,s)).submissions.some(x=>x.id==='review'));
});
test('live viewer uses the exact attempt even when the original exam is archived or changed; students cannot access it',async()=>{
 const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'live1'},as('alice'),env,s);
 await dispatch('/attempt/draft',{attemptId:'live1',answers},as('alice'),env,s);
 await dispatch('/live',{examCode:'BIO_1',attemptId:'live1',data:{}},as('alice'),env,s);
 assert.equal(s.data.live[2].BIO_1.totalCount,5);
 s.data.exams.BIO_1.archived=true;s.data.exams.BIO_1.mcqKeys[1]='A';
 const r=await dispatch('/live/view',{userId:'2',examCode:'BIO_1'},as('teacher'),env,s);
 assert.equal(r.exam.mcqKeys[1],'B');assert.deepEqual(r.session.answers,answers);
 await assert.rejects(dispatch('/live/view',{userId:'2',examCode:'BIO_1'},as('alice'),env,s));
 await assert.rejects(dispatch('/live/view',{userId:'3',examCode:'BIO_1'},as('teacher'),env,s));
 delete s.data.live[2].BIO_1.attemptId;
 assert.equal((await dispatch('/live/view',{userId:'2',examCode:'BIO_1'},as('teacher'),env,s)).exam.mcqKeys[1],'B');
});
test('presence expires, visible snapshots renew it, hidden snapshots do not; class access remains restricted',async()=>{
 const s=new MemoryStore();const old=Date.now()-100000;
 s.data.status={alice:{state:'online',lastChanged:old},bob:{state:'online',lastChanged:Date.now()},admin1:{state:'online'}};
 let r=await dispatch('/snapshot',{active:false},as('alice'),env,s);
 assert.equal(r.status.alice.state,'offline');assert.equal(r.status.bob,undefined);assert.equal(s.data.status.alice.lastChanged,old);
 r=await dispatch('/bootstrap',{active:true},as('alice'),env,s);assert.equal(r.status.alice.state,'online');assert.ok(s.data.status.alice.lastChanged>old);
 r=await dispatch('/snapshot',{},as('teacher'),env,s);assert.equal(r.status.admin1.state,'offline');assert.equal(r.status.bob.state,'online');
 s.data.status.alice={state:'online',lastChanged:Date.now()+100000};
 assert.equal((await dispatch('/snapshot',{},as('alice'),env,s)).status.alice.state,'offline');
 await dispatch('/presence',{state:'offline'},as('alice'),env,s);
 assert.equal((await dispatch('/snapshot',{},as('alice'),env,s)).status.alice.state,'offline');
 s.data.accounts[2].status='pending';await dispatch('/bootstrap',{active:true},as('alice'),env,s);assert.equal(s.data.status.alice.state,'offline');
 await assert.rejects(dispatch('/snapshot',{active:true},as('alice'),env,s));
});
test('teacher invitations are visible to recipients without a shared class and accepted chat works both ways',async()=>{
 const s=new MemoryStore();
 await dispatch('/social/friend',{userId:2},as('teacher'),env,s);
 const inbox=await dispatch('/social/list',{},as('alice'),env,s);assert.equal(inbox.friends.length,1);assert.ok(inbox.peers.some(p=>p.id===1));assert.ok(!inbox.peers.some(p=>p.id===3));
 await assert.rejects(dispatch('/social/friend',{userId:2,accept:true},as('teacher'),env,s));
 await dispatch('/social/friend',{userId:1,accept:true},as('alice'),env,s);
 assert.equal((await dispatch('/social/list',{},as('teacher'),env,s)).friends[0].accepted,true);
 const {room}=await dispatch('/social/create',{roomId:'teacher-chat',members:['1'],title:'Teacher chat',group:false},as('alice'),env,s);assert.equal(room.classId,'a');
 await dispatch('/social/send',{roomId:room.id,messageId:'reply',content:'Question'},as('alice'),env,s);
 assert.equal((await dispatch('/social/messages',{roomId:room.id},as('teacher'),env,s)).messages.length,1);
 await assert.rejects(dispatch('/social/messages',{roomId:room.id},as('bob'),env,s));
 s.data.accounts[4]={...teacher,id:4,uid:'teacher2'};await dispatch('/social/friend',{userId:4},as('teacher'),env,s);await dispatch('/social/friend',{userId:1,accept:true},as('teacher2'),env,s);
 assert.equal((await dispatch('/social/create',{roomId:'staff-chat',members:['4'],title:'Staff',group:false},as('teacher'),env,s)).room.classId,'staff');
 s.data.accounts[5]={...alice,id:5,uid:undefined};assert.ok(!(await dispatch('/social/list',{},as('teacher'),env,s)).peers.some(p=>p.id===5));
});
test('community confines discovery and messages to class and room membership; admin can inspect',async()=>{
 const s=new MemoryStore();let r=await dispatch('/social/list',{},as('alice'),env,s);assert.ok(!r.peers.some(p=>p.id===3));
 await assert.rejects(dispatch('/social/friend',{userId:3},as('alice'),env,s));
 s.data.accounts[3].classIds=['a'];s.data.accounts[3].classId='a';
 await dispatch('/social/friend',{userId:3},as('alice'),env,s);
 await assert.rejects(dispatch('/social/create',{roomId:'r1',classId:'a',members:['3'],title:'Chat',group:false},as('alice'),env,s));
 await dispatch('/social/friend',{userId:2,accept:true},as('bob'),env,s);
 await dispatch('/social/create',{roomId:'r1',classId:'a',members:['3'],title:'Chat',group:false},as('alice'),env,s);
 await dispatch('/social/send',{roomId:'r1',messageId:'m1',content:'Hello'},as('alice'),env,s);
 assert.equal((await dispatch('/social/messages',{roomId:'r1'},as('teacher'),env,s)).messages.length,1);
 s.data.accounts[3].classIds=['b'];s.data.accounts[3].classId='b';
 await assert.rejects(dispatch('/social/messages',{roomId:'r1'},as('bob'),env,s));
 s.data.accounts[4]={...alice,id:4,uid:'outsider'};await assert.rejects(dispatch('/social/messages',{roomId:'r1'},as('outsider'),env,s));
});
test('video comments require class membership and approved identity, preserve author and deduplicate retries',async()=>{
  const s=new MemoryStore();s.data.catalog.media[0].type='drive_video';
  const body={mediaId:'ma',commentId:'comment-1',content:'Câu hỏi bài học',name:'Forged teacher'};
  await assert.rejects(dispatch('/comments/list',body,as('bob'),env,s));
  await assert.rejects(dispatch('/comments/add',body,as('bob'),env,s));
  const result=await dispatch('/comments/add',body,as('alice'),env,s);assert.equal(result.comments[0].name,'Alice');assert.equal(result.comments[0].uid,undefined);
  assert.equal((await dispatch('/comments/add',body,as('alice'),env,s)).comments.length,1);
  await assert.rejects(dispatch('/comments/add',{...body,commentId:'c2',content:'x'.repeat(2001)},as('alice'),env,s));
  s.data.accounts[2].status='suspended';await assert.rejects(dispatch('/comments/list',body,as('alice'),env,s));
});
test('bootstrap returns filtered data in one request while pending users get only profile',async()=>{
  const s=new MemoryStore();const result=await dispatch('/bootstrap',{},as('alice'),env,s);assert.equal(result.profile.uid,'alice');assert.equal(result.media.length,1);
  s.data.accounts[2].status='pending';const pending=await dispatch('/bootstrap',{},as('alice'),env,s);assert.equal(pending.media,undefined);
});
test('student projection never includes keys or raw answers',()=>{
  const p=publicExam(exam);assert.equal(p.mcqKeys[1],'');assert.equal(p.tfKeys[1].a,'');assert.equal(p.saKeys[1],'');assert.equal(p.rawMcq,undefined);assert.equal(p.rawTf,undefined);assert.equal(p.rawSa,undefined);assert.equal(p.answersHidden,true);
});
test('grading handles zero, decimal comma, blank, partial TF; standard total is 10',()=>{
  assert.equal(grade(answers,exam).mcqCorrect,2);assert.equal(grade(answers,exam).saCorrect,2);
  assert.equal(grade({mcq:{},tf:{1:{a:'Đ'}},sa:{}},exam).tfCorrectSubCount,1);
  assert.equal(grade({mcq:{},tf:{},sa:{1:' '}},exam).saCorrect,0);
  const standard={...exam,mcqKeys:Object.fromEntries(Array.from({length:18},(_,i)=>[i+1,'A'])),tfKeys:Object.fromEntries(Array.from({length:4},(_,i)=>[i+1,{a:'Đ',b:'Đ',c:'Đ',d:'Đ'}])),saKeys:Object.fromEntries(Array.from({length:6},(_,i)=>[i+1,'0']))};
  assert.equal(grade({mcq:standard.mcqKeys,tf:standard.tfKeys,sa:standard.saKeys},standard).score,10);
  assert.equal(grade({mcq:{},tf:{},sa:{}},standard).score,0);
});
test('malformed or oversized answers are rejected',()=>{
  for(const a of [{mcq:{999:'A'}},{mcq:{1:'<script>'}},{tf:{1:{e:'Đ'}}},{sa:{1:'x'.repeat(301)}},{mcq:[],tf:{},sa:{}}])assert.throws(()=>grade(a,exam));
  assert.throws(()=>validateKeys({...exam,mcqKeys:{'0':'A'}}));
});
test('class access checks are enforced by the server',()=>{
  assert.equal(canAccess(alice,exam,true),true);assert.equal(canAccess(bob,exam,true),false);assert.equal(canAccess({...alice,status:'pending'},exam,true),false);
  assert.equal(deadlineMs('2026-11-17T10:00'),Date.parse('2026-11-17T03:00:00Z'));
});
test('snapshot contains only the assigned class and own results, no passwords or keys',async()=>{
  const s=new MemoryStore();s.data.accounts[2].password='PRIVATE';
  const r=await dispatch('/snapshot',{},as('alice'),env,s);assert.deepEqual(r.classes.map(x=>x.id),['a']);assert.deepEqual(r.media.map(x=>x.id),['ma']);assert.equal(r.submissions.length,1);assert.equal(r.submissions[0].userId,2);
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));assert.ok(!JSON.stringify(r).includes('SECRET'));assert.ok(!JSON.stringify(r).includes('gradingKeys'));assert.ok(!r.users.some(u=>u.uid==='bob'));
});
test('student cannot change roles, create exams, send mentor signals, or write scores',async()=>{
  for(const [p,b] of [['/users',{users:[{...alice,role:'admin'}]}],['/exam/save',{exam}],['/signal',{userId:'3',examCode:'BIO_1',content:'hi'}],['/submissions',{score:10}]])await assert.rejects(dispatch(p,b,as('alice'),env,new MemoryStore()));
  const s=new MemoryStore();await dispatch('/profile',{fullName:'Alice',role:'admin',status:'approved',uid:'teacher'},as('alice'),env,s);assert.equal(s.data.accounts[2].role,'student');assert.equal(s.data.accounts[2].uid,'alice');
});
test('attempts bind identity, preserve exam version and ignore submitted score',async()=>{
  const s=new MemoryStore();await assert.rejects(dispatch('/attempt/start',{code:'BIO_1',attemptId:'a1'},as('bob'),env,s));
  const started=await dispatch('/attempt/start',{code:'BIO_1',attemptId:'a1'},as('alice'),env,s);assert.equal(started.exam.mcqKeys[1],'');
  s.data.exams.BIO_1.mcqKeys[1]='A';
  const r=await dispatch('/attempt/submit',{attemptId:'a1',answers,score:999,userId:3},as('alice'),env,s);assert.equal(r.result.mcqCorrect,2);assert.equal(r.result.userId,2);assert.notEqual(r.result.score,999);
  const again=await dispatch('/attempt/submit',{attemptId:'a1',answers:{mcq:{},tf:{},sa:{}}},as('alice'),env,s);assert.deepEqual(again,r);
  await assert.rejects(dispatch('/attempt/submit',{attemptId:'a1',answers},as('bob'),env,s));
});
test('expired attempts grade only the previously accepted draft',async()=>{
  const s=new MemoryStore();await dispatch('/attempt/start',{code:'BIO_1',attemptId:'late'},as('alice'),env,s);
  await dispatch('/attempt/draft',{attemptId:'late',answers:{mcq:{1:'B'},tf:{},sa:{}}},as('alice'),env,s);
  s.data.attempts.alice.late.expiresAt=Date.now()-100;
  await assert.rejects(dispatch('/attempt/draft',{attemptId:'late',answers},as('alice'),env,s));
  const r=await dispatch('/attempt/submit',{attemptId:'late',answers},as('alice'),env,s);assert.equal(r.result.mcqCorrect,1);assert.equal(r.result.saCorrect,0);assert.equal(r.result.lateSubmission,true);
});
test('pending/suspended users cannot read snapshot or submit',async()=>{
  for(const status of ['pending','suspended']){const s=new MemoryStore();s.data.accounts[2].status=status;await assert.rejects(dispatch('/snapshot',{},as('alice'),env,s));await assert.rejects(dispatch('/attempt/submit',{attemptId:'a1',answers},as('alice'),env,s));}
});
test('only owner may elevate teachers; UID links cannot be overwritten',async()=>{
  const s=new MemoryStore();s.data.accounts[3].role='admin';
  await assert.rejects(dispatch('/users',{users:[{...alice,role:'admin'}]},as('bob'),env,s));
  await assert.rejects(dispatch('/users',{users:[{...alice,uid:'bob'}]},as('teacher'),env,s));
});
test('HTTP rejects bad origins, anonymous tokens and invalid JSON',async()=>{
  const handler=createHandler({identityVerifier:async token=>{if(token!=='ok')throw Object.assign(new Error('invalid'),{status:401});return as('alice');},storeFactory:()=>new MemoryStore()});
  const bad=await handler(new Request('https://api.example/snapshot',{method:'POST',headers:{Origin:'https://evil.example'},body:'{}'}),env);assert.equal(bad.status,403);
  const invalid=await handler(new Request('https://api.example/snapshot',{method:'POST',headers:{Authorization:'Bearer ok'},body:'bad json'}),env);assert.equal(invalid.status,400);
  const valid=await handler(new Request('https://api.example/snapshot',{method:'POST',headers:{Authorization:'Bearer ok',Origin:'https://qnggtuzz12.github.io'},body:'{}'}),env);assert.equal(valid.status,200);assert.equal(valid.headers.get('cache-control'),'no-store');
});
test('forged and malformed Firebase tokens fail before data access',async()=>{
  for(const token of [null,'abc','e30.e30.fake'])await assert.rejects(verifyIdentity(token,'biobling'));
  assert.equal(studentSubmission({score:4,gradingKeys:{a:1}}).gradingKeys,undefined);
});
test('Firebase numeric maps survive round trip without phantom question zero',()=>{
  const restored=normalizeFirebase({mcqKeys:[null,'A','B'],tfKeys:[null,{a:'Đ',b:'S',c:'Đ',d:'S'}],classIds:['a','b'],answers:{sa:[null,'0']}});
  assert.deepEqual(restored.mcqKeys,{'1':'A','2':'B'});assert.deepEqual(restored.classIds,['a','b']);assert.deepEqual(restored.answers.sa,{'1':'0'});validateKeys(restored);
});
test('verified Firebase signature, issuer, audience, provider and expiry are required',async()=>{
  const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);jwk.kid='test-key';
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const now=Math.floor(Date.now()/1000),payload={aud:'biobling',iss:'https://securetoken.google.com/biobling',sub:'alice',exp:now+3600,iat:now,auth_time:now,email_verified:true,firebase:{sign_in_provider:'google.com'}};
  const sign=async p=>{const content=enc({alg:'RS256',kid:'test-key'})+'.'+enc(p);const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(content));return content+'.'+Buffer.from(signature).toString('base64url');};
  const fetcher=async()=>Response.json({keys:[jwk]});
  assert.equal((await verifyIdentity(await sign(payload),'biobling',fetcher)).uid,'alice');
  assert.equal((await verifyIdentity(await sign({...payload,auth_time:now-29*86400}),'biobling',fetcher)).uid,'alice');
  for(const auth_time of [now-30*86400,now-31*86400,0,'123',null])await assert.rejects(verifyIdentity(await sign({...payload,auth_time}),'biobling',fetcher));
  for(const p of [{...payload,aud:'other'},{...payload,iss:'https://evil.test'},{...payload,exp:now-1},{...payload,email_verified:false},{...payload,firebase:{sign_in_provider:'custom'}}])await assert.rejects(verifyIdentity(await sign(p),'biobling',fetcher));
  const valid=await sign(payload);const forged=valid.split('.');forged[1]=enc({...payload,sub:'teacher'});await assert.rejects(verifyIdentity(forged.join('.'),'biobling',fetcher));
});
test('submitted wrong answers include corrections from grading version without changing active exam projection',()=>{
 const result=studentSubmission({answers:{mcq:{1:'A',2:'C'},tf:{1:{a:'S'}},sa:{1:'99'}}},exam);
 assert.deepEqual(result.corrections,{mcq:{1:'B'},tf:{1:{a:'Đ'}},sa:{1:'0'}});
 assert.equal(publicExam(exam).corrections,undefined);assert.equal(publicExam(exam).mcqKeys[1],'');
});

test('submitting or retrying an empty exam survives Firebase dropping empty branches', async () => {
 const store = new MemoryStore();
 function omitEmpty(value) {
   if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
   const entries = Object.entries(value).map(([key, child]) => [key, omitEmpty(child)]).filter(([, child]) => child != null);
   return entries.length ? Object.fromEntries(entries) : null;
 }
 const put = store.put.bind(store);
 store.put = (path, value) => put(path, path.startsWith('attempts/') ? omitEmpty(value) : value);
 const empty = {mcq:{},tf:{},sa:{}};
 for (const [attemptId, input] of [['untouched',empty], ['cleared',{mcq:{1:null},tf:{1:{a:null}},sa:{1:''}}]]) {
   const send = (path, body) => dispatch(path, {attemptId, ...body}, as('alice'), env, store);
   await send('/attempt/start',{code:exam.code});
   if(attemptId==='cleared') await send('/attempt/draft',{answers});
   await send('/attempt/draft',{answers:input});
   const {result} = await send('/attempt/submit',{answers:input});
   assert.equal(result.score,0);
   assert.deepEqual(result.answers,empty);
   assert.equal(result.feedback.mcq[1],'blank');
   assert.equal(result.feedback.tf[1].a,'blank');
   assert.equal(result.feedback.sa[1],'blank');
   const live = await store.get('live/2/BIO_1');
   assert.equal(live.status,'submitted');assert.equal(live.answeredCount,0);
   const retry = await send('/attempt/submit',{answers});
   assert.deepEqual(retry.result,result);
 }
});

// The stored paper contains no scoring fields. Each attempt keeps its original version.
function wordPayload(){
  const {rawDocsUrl,embedUrl,revision,...meta}=exam;
  const question=(type,no)=>({type,no,body:[{text:'AaBb × AaBb',secret:'SHOULD_NOT_LEAK'},{text:'A',vertical:'super'},{table:[[{blocks:[{text:'Aa'}]}]]}],
    options:Array.from(type==='mc'?'ABCD':type==='tf'?'abcd':'',letter=>({letter,body:[{text:letter+' choice'}],correct:true}))});
  return {creating:true,exam:{...meta,code:'WORD_01',timeLimit:40},items:[question('mc',1),question('mc',2),question('tf',1),question('short',1),question('short',2)]};
}
test('Word publishing enforces admin, class IDs, key coverage, no HTML/images from remote URLs and conflict checks',async()=>{
  const s=new MemoryStore(),body=wordPayload();
  const save=(data,who='teacher')=>dispatch('/exam/word/save',data,as(who),env,s);
  await assert.rejects(save(body,'alice'),e=>e.status===403);
  for(const mutate of [b=>b.items.pop(),b=>b.items[0].options.pop(),b=>b.items[0].body=[{image:'https://example.com/x'}],b=>b.exam.targetClassIds=['missing'],b=>b.exam.timeLimit=0,b=>b.exam.deadline='2000-01-01T00:00',b=>b.items[1].no=1]){
    const bad=wordPayload();mutate(bad);await assert.rejects(save(bad),e=>e.status===400);
  }
  const saved=await save(body);
  await assert.rejects(save(body),e=>e.status===409);
  await assert.rejects(save({...body,creating:false,revision:'wrong'}),e=>e.status===409);
  const view=await dispatch('/exam/word/read',{code:body.exam.code,revision:saved.exam.revision},as('teacher'),env,s);
  assert.equal(view.wordItems.length,5);assert.doesNotMatch(JSON.stringify(view),/SHOULD_NOT_LEAK|correct|SECRET/);
});
test('Word exam stays private until start, resumes the original version, grades, and reviews only the owner’s paper',async()=>{
  const s=new MemoryStore(),body=wordPayload(),req={code:body.exam.code,attemptId:'try_1'};
  const call=(path,p,uid='alice')=>dispatch(path,p,as(uid),env,s);
  const saved=await call('/exam/word/save',body,'teacher');
  const before=await call('/snapshot',{});
  const listing=before.exams.find(e=>e.code===req.code);
  assert.equal(listing.format,'word');assert.equal(listing.wordItems,undefined);assert.equal(listing.wordId,undefined);
  await assert.rejects(call('/exam/word/read',{code:req.code}),e=>e.status===403);
  await assert.rejects(call('/attempt/start',req,'bob'),e=>e.status===403);
  const start=await call('/attempt/start',req);
  assert.equal(start.expiresAt-start.startedAt,40*60000);
  assert.equal(start.exam.wordItems[0].body[1].vertical,'super');
  assert.equal(start.exam.mcqKeys[1],'');
  assert.equal(start.exam.tfKeys[1].a,'');
  assert.doesNotMatch(JSON.stringify(start),/SHOULD_NOT_LEAK|correct|SECRET/);
  await assert.rejects(call('/exam/word/read',req),e=>e.status===403);
  await call('/attempt/draft',{...req,answers});
  await call('/live',{...req,examCode:req.code,data:{status:'active'}});
  const live=await call('/live/view',{userId:'2',examCode:req.code},'teacher');
  assert.equal(live.exam.wordItems.length,5);
  body.items[0].body[0].text='Revised';
  await call('/exam/word/save',{...body,creating:false,revision:saved.exam.revision},'teacher');
  const resumed=await call('/attempt/start',req);
  assert.equal(resumed.expiresAt,start.expiresAt);assert.deepEqual(resumed.exam.wordItems,start.exam.wordItems);
  const result=await call('/attempt/submit',{...req,answers});
  assert.equal(result.result.mcqCorrect,2);assert.equal(result.result.tfCorrectSubCount,4);assert.equal(result.result.saCorrect,2);
  assert.deepEqual((await call('/exam/word/read',req)).wordItems,start.exam.wordItems);
  await assert.rejects(call('/exam/word/read',{...req,userId:2},'bob'),e=>e.status===403);
  assert.equal((await call('/attempt/start',{...req,attemptId:'try_2'})).exam.wordItems[0].body[0].text,'Revised');
});

test('Word essay grading is manual, scoped to a submitted attempt, and independent of the timer',async()=>{
  const store=new MemoryStore(),code='PAPER';
  const call=(path,body,uid='alice')=>dispatch(path,body,as(uid),env,store);
  const paper={
    creating:true,
    exam:{code,title:'Written section',timeLimit:45,targetClassIds:['a'],mcqKeys:{1:'A'},essayNumbers:[1],essayMax:3},
    items:[{type:'mc',no:1,body:[{text:'Choose'}],options:Array.from('ABCD',letter=>({letter,body:[{text:letter}]}))},
           {type:'essay',no:1,body:[{text:'Explain'}],options:[]}]
  };
  for(const essayMax of [undefined,-1,0,1.234,'2']){
    await assert.rejects(call('/exam/word/save',{...paper,exam:{...paper.exam,essayMax}},'teacher'));
  }
  await assert.rejects(call('/exam/word/save',{...paper,items:paper.items.slice(0,1)},'teacher'));
  const {exam}=await call('/exam/word/save',paper,'teacher');
  for(const timed of [false,true]){
    const attemptId=timed?'timeout':'early';
    const start=await call('/attempt/start',{code,attemptId});
    assert.deepEqual(start.exam.essayNumbers,[1]);
    assert.equal(start.exam.essayMax,3);
    assert.equal(start.exam.wordItems[1].type,'essay');
    const mark=(score,revision,uid='teacher')=>call('/attempt/essay-grade',{userId:2,examCode:code,attemptId,score,revision},uid);
    await assert.rejects(mark(3),e=>e.status===404);
    if(timed){
      await call('/attempt/draft',{attemptId,answers:{mcq:{1:'A'}}});
      store.data.attempts.alice[attemptId].expiresAt=Date.now()-1;
    }
    const submit=()=>call('/attempt/submit',{attemptId,answers:{mcq:{1:timed?'B':'A'}},essayScore:3,score:3.25});
    const {result}=await submit();
    assert.equal(result.autoScore,0.25);
    assert.equal(result.essayPending,true);
    assert.equal(result.score,null);
    assert.equal(result.essayScore,null);
    assert.equal(result.maxScore,3.25);
    await assert.rejects(mark(3,null,'alice'),e=>e.status===403);
    for(const value of [null,undefined,'',false,-0.25,3.01,1.555])await assert.rejects(mark(value));
    const {result:zero}=await mark(0);
    assert.equal(zero.score,0.25);
    assert.equal(zero.essayPending,false);
    assert.equal(zero.essayScore,0);
    await assert.rejects(mark(3),e=>e.status===409);
    const {result:edited}=await mark(2.5,zero.essayRevision);
    assert.equal(edited.score,2.75);
    assert.equal((await submit()).result.score,2.75);
    assert.equal((await submit()).result.essayGradedBy,undefined);
    assert.equal((await submit()).result.essayRevision,undefined);
    assert.equal(typeof edited.essayRevision,'string');
  }
  await call('/exam/regrade',{code,revision:exam.revision,mcqKeys:{1:'B'},tfKeys:{},saKeys:{}},'teacher');
  for(const a of Object.values(store.data.attempts.alice)){
    assert.equal(a.result.autoScore,0);
    assert.equal(a.result.score,2.5);
    assert.equal(a.result.essayGradedBy,'teacher');
  }
});

test('custom exam scales validate, survive storage and are locked to each attempt',async()=>{
  const store=new MemoryStore();
  const call=(path,body,uid='teacher')=>dispatch(path,body,as(uid),env,store);
  const scoring={mcq:0.4,sa:0.75,tfPoints:[0,0.3,0.6,1.2]};
  const create=points=>call('/exam/save',{creating:true,exam:{...exam,code:'SCALE',scoring:points}});
  for(const bad of [null,{}, {...scoring,mcq:-1},{...scoring,sa:0.001},{...scoring,tfPoints:[0,1,0,1]}, {...scoring,tfPoints:[0,0,1]}, {...scoring,sa:'0.25'}])
    await assert.rejects(create(bad),e=>e.status===400);
  const saved=(await create(scoring)).exam;
  assert.deepEqual(normalizeFirebase(saved).scoring,scoring);
  for(let n=0;n<=4;n++){
    const tf={1:Object.fromEntries(Object.entries(answers.tf[1]).slice(0,n))};
    const g=grade({...answers,tf},saved);
    assert.equal(g.score,[2.3,2.3,2.6,2.9,3.5][n]);
    assert.equal(g.maxScore,3.5);
  }
  const attemptId='firstScale',code=saved.code;
  const start=await call('/attempt/start',{code,attemptId},'alice');
  assert.deepEqual(start.exam.scoring,scoring);
  await call('/attempt/draft',{attemptId,answers},'alice');
  await call('/live',{attemptId,examCode:code,data:{}},'alice');
  const view=await call('/live/view',{userId:'2',examCode:code});
  assert.equal(view.session.expiresAt,start.expiresAt);
  assert.ok(view.serverTime>=start.startedAt);
  assert.deepEqual(view.session.scoring,scoring);
  store.data.exams[code].scoring={...scoring,mcq:2};
  const {result}=await call('/attempt/submit',{attemptId,answers,scoring:{...scoring,mcq:9}},'alice');
  assert.equal(result.score,3.5);
  await call('/exam/regrade',{code,revision:saved.revision,mcqKeys:{1:'A',2:'C'},tfKeys:exam.tfKeys,saKeys:exam.saKeys});
  assert.equal(store.data.attempts.alice[attemptId].result.score,3.1);
  const written={...saved,essayMax:3,essayNumbers:[1]};
  assert.equal(grade(answers,written).score,null);
  assert.equal(grade(answers,written,2).score,5.5);
  assert.equal(grade(answers,{...saved,practiceOnly:true}).score,null);
  assert.equal(grade(answers,exam).score,3.5);
});

for(const word of [true,false])test('student visibility controls '+(word?'Word papers':'linked papers')+' across classes, attempts and history',async()=>{
  const store=new MemoryStore();
  const call=(path,data={},uid='teacher')=>dispatch(path,data,as(uid),env,store);
  const data=word?wordPayload():{creating:true,exam:{...exam,code:'DOC_TEST'}};
  const code=data.exam.code,path=word?'/exam/word/save':'/exam/save';
  const start={code,attemptId:'attempt_1'};
  const student=(p,d)=>call(p,d,'alice');
  const listed=s=>s.exams.some(e=>e.code===code);
  data.exam.studentHidden='false';
  await assert.rejects(call(path,data),e=>e.status===400);
  data.exam.studentHidden=true;
  let current=(await call(path,data)).exam;
  const publish=(hidden,revision=current.revision,uid='teacher')=>call('/exam/publication',{code,revision,studentHidden:hidden},uid);
  assert.equal(current.studentHidden,true);
  assert.equal(listed(await student('/bootstrap')),false);
  assert.equal(listed(await call('/snapshot')),true);
  await assert.rejects(student('/attempt/start',start),e=>e.status===403);
  await assert.rejects(publish(false,current.revision,'alice'),e=>e.status===403);
  await assert.rejects(publish('no'),e=>e.status===400);
  const oldRevision=current.revision;
  delete data.exam.studentHidden;
  current=(await call(path,{...data,creating:false,revision:oldRevision})).exam;
  assert.equal(current.studentHidden,true);
  await assert.rejects(publish(false,oldRevision),e=>e.status===409);
  current=(await publish(false)).exam;
  assert.equal(listed(await call('/snapshot',{},'bob')),false);
  const open=await student('/snapshot',{delta:true});
  assert.equal(listed(open),true);
  await student('/attempt/start',start);
  await student('/attempt/draft',{...start,answers});
  current=(await publish(true)).exam;
  assert.equal(listed(await student('/snapshot',{delta:true,revisions:open.revisions})),false);
  await assert.rejects(student('/attempt/start',{...start,attemptId:'another'}),e=>e.status===403);
  const {result}=await student('/attempt/submit',{...start,answers});
  const hidden=await student('/snapshot');
  assert.ok(!hidden.submissions.some(s=>s.examCode===code));
  assert.ok(!Object.values(hidden.live_exams).some(s=>s.examCode===code));
  assert.ok((await call('/snapshot')).submissions.some(s=>s.id===start.attemptId));
  if(word){
    await assert.rejects(student('/exam/word/read',start),e=>e.status===403);
    assert.equal((await call('/exam/word/read',{code})).wordItems.length,5);
  }
  current=(await publish(false)).exam;
  const restored=await student('/snapshot');
  assert.equal(listed(restored),true);
  assert.equal(restored.submissions.find(s=>s.id===start.attemptId).score,result.score);
  if(word)assert.equal((await student('/exam/word/read',start)).wordItems.length,5);
  await call('/exam/archive',{code});
  await assert.rejects(publish(false),e=>e.status===404);
});

test('sync purges only expired drafts, keeps accepted work and does not erase a newer live session',async()=>{
  const s=new MemoryStore();
  const call=(path,body={})=>dispatch(path,body,as('alice'),env,s);
  for(const attemptId of ['old','submitted','latest']){
    await call('/attempt/start',{code:'BIO_1',attemptId});
    await call('/attempt/draft',{attemptId,answers});
    if(attemptId==='submitted')await call('/attempt/submit',{attemptId,answers});
    else await call('/live',{attemptId,examCode:'BIO_1'});
  }
  const rows=s.data.attempts.alice;
  rows.old.absentSince=rows.submitted.absentSince=Date.now()-300000;
  await call('/snapshot');
  assert.ok(rows.old.cancelledAt);
  assert.equal(rows.old.draft,undefined);
  assert.ok(rows.submitted.result);
  assert.ok(rows.latest.draft);
  assert.equal(s.data.live[2].BIO_1.status,'active');
  await assert.rejects(call('/attempt/start',{code:'BIO_1',attemptId:'old'}),e=>e.status===409);
  rows.latest.lastSeenAt=Date.now()-300000;
  await call('/bootstrap');
  assert.equal(rows.latest.draft,undefined);
  assert.equal(s.data.live[2].BIO_1.status,'cancelled');
  assert.deepEqual(s.data.live[2].BIO_1.answers,{});
});

test('delayed live data and earlier receipts cannot overwrite a newer attempt',async()=>{
  const s=new MemoryStore(),call=(path,body)=>dispatch(path,body,as('alice'),env,s);
  for(const attemptId of ['first','second'])await call('/attempt/start',{code:'BIO_1',attemptId});
  s.data.attempts.alice.first.startedAt-=1000;
  await call('/live',{examCode:'BIO_1',attemptId:'first'});
  s.data.live[2].BIO_1.signals={msg:{time:1}};
  await call('/attempt/submit',{attemptId:'second',answers});
  const current=copy(s.data.live[2].BIO_1);
  assert.equal(current.attemptId,'second');
  assert.equal(current.status,'submitted');
  assert.equal(current.signals,undefined);
  await call('/live',{examCode:'BIO_1',attemptId:'first'});
  await call('/attempt/submit',{attemptId:'first',answers:{}});
  assert.deepEqual(s.data.live[2].BIO_1,current);
  const get=s.get.bind(s);
  s.get=path=>{assert.notEqual(path,'attempts/alice');return get(path);};
  const r=await dispatch('/live/view',{userId:'2',examCode:'BIO_1'},as('teacher'),env,s);
  assert.deepEqual(r.session.answers,answers);
});
test('live board outage leaves the accepted grade intact and a retry restores the board',async()=>{
  const s=new MemoryStore(),attemptId='board',call=(path,body)=>dispatch(path,body,as('alice'),env,s);
  await call('/attempt/start',{code:'BIO_1',attemptId});
  const transaction=s.transaction.bind(s);
  s.transaction=async(path,fn)=>{if(path.startsWith('live/'))throw Error('unavailable');return transaction(path,fn);};
  const r=await call('/attempt/submit',{attemptId,answers});
  assert.equal(r.livePending,true);assert.equal(r.result.id,attemptId);
  s.transaction=transaction;
  await call('/live',{examCode:'BIO_1',attemptId});
  assert.equal(s.data.live[2].BIO_1.score,r.result.score);
  assert.equal(s.data.live[2].BIO_1.status,'submitted');
});

test('regrading keeps the audit with the mentor and preserves the learner receipt on every read',async()=>{
 const store=new MemoryStore(),attemptId='review01',code=exam.code;
 const student=(path,body={})=>dispatch(path,body,as('alice'),env,store);
 const mentor=(path,body={})=>dispatch(path,body,as('teacher'),env,store);
 await student('/attempt/start',{attemptId,code});
 const submit=()=>student('/attempt/submit',{attemptId,answers});
 const first=(await submit()).result;
 const before=await student('/snapshot',{delta:true});
 await mentor('/exam/regrade',{code,revision:exam.revision,mcqKeys:{1:'A',2:'C'},tfKeys:exam.tfKeys,saKeys:exam.saKeys});
 const find=s=>s.submissions.find(row=>row.attemptId===attemptId);
 const graded=find(await mentor('/snapshot'));
 assert.equal(graded.regradedBy,'teacher');
 assert.equal(graded.gradingKeys.mcq[1],'A');
 const views=[
   find(await student('/bootstrap')),find(await student('/snapshot')),
   find(await student('/snapshot',{delta:true,revisions:before.revisions})),
   (await submit()).result,(await student('/attempt/start',{attemptId,code})).result
 ];
 for(const result of views){
   assert.equal(result.score,first.score-0.25);
   assert.equal(result.previousScore,first.score);
   assert.equal(result.regradedAt,graded.regradedAt);
   assert.equal(result.submittedAt,first.submittedAt);
   assert.equal(result.feedback.mcq[1],'wrong');
   assert.deepEqual(result.corrections.mcq,{1:'A'});
   assert.deepEqual(result.answers,answers);
   assert.equal(result.questionStructure.mcqKeys[1],'');
   for(const k of ['regradedBy','essayGradedBy','essayRevision','gradingKeys','examSnapshot'])assert.ok(!Object.hasOwn(result,k));
 }
 const {harness}=await import('./exam-room-harness.mjs');
 const h=harness(),receipt=views[0];
 h.c.isLiveReviewMode=true;
 h.c.activeExam={...receipt.questionStructure,feedback:receipt.feedback,corrections:receipt.corrections};
 h.c.studentLiveAnswers=receipt.answers;
 h.c.renderLiveExamAnswerSheet();
 assert.match(h.el('liveReviewStatsBanner').textContent,/Sai: 1/);
 assert.equal(h.document.querySelectorAll('.exam-flag-button').length,0);
 assert.equal(store.data.attempts.alice[attemptId].result.regradedBy,'teacher');
});

test('legacy result projection preserves public structure and zero without copying internal fields',()=>{
 const historical={id:'old',attemptNo:3,score:0,essayScore:0,gradedBy:'mentor',noteForStaff:'memo',
   questionStructure:{...exam,format:'word'},answers:{mcq:{1:'A'},tf:{},sa:{}},essayRevision:'private'};
 const result=studentSubmission(historical);
 assert.equal(result.id,'old');assert.equal(result.attemptNo,3);
 assert.equal(result.score,0);assert.equal(result.essayScore,0);
 assert.equal(result.questionStructure.format,'word');
 assert.equal(result.questionStructure.mcqKeys[1],'');
 assert.equal(result.questionStructure.rawMcq,undefined);
 assert.deepEqual(result.answers,historical.answers);
 for(const k of ['noteForStaff','gradedBy','essayRevision'])assert.ok(!Object.hasOwn(result,k));
 assert.equal(historical.questionStructure.mcqKeys[1],'B');
});
