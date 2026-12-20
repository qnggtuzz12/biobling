import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatch,createHandler} from '../src/worker.mjs';
import {browse} from '../src/free-library.mjs';
import {parseHTML} from 'linkedom';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const owner={id:1,uid:'owner',status:'approved',role:'admin',username:'teacher'};
const alice={uid:'alice',name:'Alice',email:'alice@example.com'};
const env={OWNER_UID:'owner',RELEASE_ENABLED:'true'};
function setup(){
  const data={accounts:{1:{...owner}},catalog:{classes:[{id:'a'}],media:[{type:'drive_doc',id:'m',documentKey:'secret',classIds:['all']}]},
    exams:{private:{code:'private',title:'Class',targetClassIds:['all'],mcqKeys:{1:'B'},timeLimit:10}}};
  const store={
    async get(path){return structuredClone(path.split('/').reduce((v,k)=>v?.[k],data)??null);},
    async put(path,value){
      const p=path.split('/'),end=p.pop();
      const parent=p.reduce((o,k)=>o[k]??={},data);
      parent[end]=structuredClone(value);return structuredClone(value);
    },
    async transaction(path,fn){return this.put(path,await fn(await this.get(path)));}
  };
  const call=(path,body={},user=alice)=>dispatch(path,body,user,env,store);
  const admin=(path,body)=>call(path,body,owner);
  return {data,store,call,admin};
}
const paper={exam:{timeLimit:10,mcqKeys:{1:'B'},targetClassIds:[]},items:[{type:'mc',no:1,
  body:[{text:'Question'}],options:[...'ABCD'].map(letter=>({letter,body:[{text:letter}]}))}]};
const quiz={title:'Biology',description:'Practice',year:'2026',kind:'quiz',group:'THPT 9+',preview:'Public',published:true,paper,topics:{mcq_1:'Genetics'}};
const pdf=btoa('%PDF-1.7 private content');
const essay={...quiz,kind:'essay',group:'HSG Tỉnh',pdf,rubric:pdf,image:'data:image/jpeg;base64,/9j/'};
const denied=fn=>assert.rejects(fn,e=>e.status===403);
test('Google registration has no inherited all-class or social access; enrolment and withdrawal follow the roster',async()=>{
  const {call,admin,data}=setup();
  const first=await call('/bootstrap'),u=first.profile;
  assert.equal(u.status,'approved');assert.equal(u.role,'student');assert.equal(u.classId,'');
  for(const field of ['media','exams','classes','sessions','submissions'])assert.deepEqual(first[field],[]);
  assert.equal(first.users.length,1);
  assert.deepEqual((await call('/social/list')).peers,[]);
  await denied(()=>call('/attempt/start',{code:'private',attemptId:'one'}));
  await denied(()=>call('/attempt/start',{code:'private',free:true,attemptId:'one'}));
  await denied(()=>call('/documents/page',{id:'m',documentKey:'secret',page:1}));
  await denied(()=>call('/users',{users:[{...u,classIds:['a']}]}));
  await call('/profile',{classIds:['a'],role:'admin'});
  assert.equal((await call('/snapshot')).exams.length,0);
  await admin('/users',{users:[{...u,classIds:['a']}]});
  assert.equal((await call('/snapshot')).media.length,1);
  await call('/attempt/start',{code:'private',attemptId:'one'});
  await call('/attempt/submit',{attemptId:'one',answers:{mcq:{1:'B'}}});
  await admin('/users',{users:[{...u,classIds:[]}]});
  assert.deepEqual((await call('/snapshot')).submissions,[]);
  data.accounts[u.id].status='suspended';
  await denied(()=>call('/free/resource',{code:'anything'}));
  assert.equal((await call('/bootstrap')).profile.status,'suspended');
});
test('public GET only exposes selected metadata, preview and published rows, with an IP quota',async()=>{
  const {store,admin}=setup();
  const {code}=await admin('/free/save',essay);
  await admin('/free/save',{...quiz,title:'hidden',published:false});
  const handler=createHandler({storeFactory:()=>store,identityVerifier:async()=>{throw Error('unexpected identity verification');}});
  const get=(url,allowed=true)=>handler(new Request('https://test.invalid'+url),{...env,PUBLIC_LIMITER:{limit:()=>({success:allowed})}});
  const list=await (await get('/free/list')).json();
  assert.equal(list.items.length,1);assert.equal(list.items[0].hasPdf,true);
  assert.doesNotMatch(JSON.stringify(list),/hidden|JVBER|pdfId|examId|rubricId|imageId|wordId|mcqKeys/);
  assert.equal((await (await get('/free/preview?code='+code)).json()).image,essay.image);
  assert.equal((await get('/free/list',false)).status,429);
  assert.notEqual((await get('/free/resource?code='+code)).status,200);
  assert.notEqual((await get('/free/preview?code=../accounts')).status,200);
});
test('PDF and rubric require an active account. Only admins can publish, hide, edit or remove',async()=>{
  const {admin,call,store}=setup();
  const {code}=await admin('/free/save',essay);
  await assert.rejects(()=>call('/free/resource',{code,part:'pdf'}));
  await call('/session');
  for(const path of ['/free/save','/free/state','/free/manage'])await denied(()=>call(path,essay));
  for(const part of ['pdf','rubric'])assert.equal((await call('/free/resource',{code,part})).pdf,pdf);
  const [item]=(await admin('/free/manage')).items;
  await admin('/free/state',{...item,action:'hide'});
  await denied(()=>call('/free/resource',{code,part:'pdf'}));
  await assert.rejects(()=>admin('/free/save',{...item,title:'stale'}),e=>e.status===409);
  assert.equal((await browse(store,null)).items.length,0);
  const [hidden]=(await admin('/free/manage')).items;
  await admin('/free/state',{...hidden,action:'remove'});
  assert.equal((await admin('/free/manage')).items.length,0);
});
test('free attempt uses the normal Word room, hides keys, grades, reviews, and keeps history private after joining a class',async()=>{
  const {call,admin,data}=setup();
  const u=(await call('/session')).profile;
  const {code}=await admin('/free/save',quiz);
  const a=await call('/attempt/start',{code,free:true,attemptId:'try1'});
  assert.equal(a.exam.mcqKeys[1],'');assert.equal(a.exam.wordItems.length,1);
  const answers={mcq:{1:'A'}};
  await call('/attempt/draft',{attemptId:'try1',answers});
  const {result}=await call('/attempt/submit',{attemptId:'try1',answers});
  assert.equal(result.score,0);assert.equal(result.feedback.mcq[1],'wrong');
  assert.equal(result.topics.mcq_1,'Genetics');assert.equal(result.free,true);assert.equal(data.live,undefined);
  const review=()=>call('/exam/word/read',{code,attemptId:'try1'});
  assert.equal((await review()).wordItems.length,1);
  assert.equal((await call('/snapshot')).submissions.length,1);
  const bob={uid:'bob',name:'Bob',email:'bob@example.com'};
  assert.deepEqual((await call('/bootstrap',{},bob)).submissions,[]);
  await denied(()=>call('/exam/word/read',{code,attemptId:'try1'},bob));
  await admin('/users',{users:[{...u,classIds:['a']}]});
  assert.equal((await call('/snapshot')).submissions.length,1);
  await call('/attempt/start',{code,free:true,attemptId:'try2'});
  const [item]=(await admin('/free/manage')).items;
  await admin('/free/state',{...item,action:'hide'});
  await denied(review);
  await denied(()=>call('/attempt/submit',{attemptId:'try2',answers}));
  await denied(()=>call('/attempt/start',{code,free:true,attemptId:'try3'}));
});
test('a rejected signup does not create an account or throttle returning students',async()=>{
  const {call,store,data}=setup();
  const limited={...env,SIGNUP_LIMITER:{limit:()=>({success:false})}};
  const login=()=>dispatch('/session',{},alice,limited,store);
  await assert.rejects(login,e=>e.status===429);
  assert.equal(Object.keys(data.accounts).length,1);
  await call('/session');assert.equal((await login()).profile.uid,'alice');
});
test('catalog login restores the exact quiz and leaves timing under student control',async()=>{
  const {document}=parseHTML('<html><body><div><strong id="bbJoinTitle"></strong><p></p></div><button class="bb-open" hidden></button><button id="bbFreeStart"></button><div id="resultBreakdownText"></div></body></html>');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  let auth=false,started;
  const ctx={document,window:{},AbortController,currentUser:null,studentSubmissions:[],
    fetch:async()=>({json:()=>({freeLibrary:true})}),BioBling:{browseFree:async()=>({items:[{...quiz,code:'first',title:'First'},{...quiz,code:'second',title:'Second'}]})},
    openAuthPopup:()=>{auth=true;},readExamDraft:()=>null,startExamRoom:e=>{started=e.code;}};
  vm.runInNewContext(readFileSync(new URL('../../free-library.js',import.meta.url),'utf8'),ctx);
  const dialog=document.querySelector('dialog');
  dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
  await tick();document.querySelector('.bb-open').click();await tick();
  dialog.querySelectorAll('.fl-card button')[1].click();
  dialog.querySelector('.fl-main').click();assert.equal(auth,true);
  ctx.currentUser={uid:'alice',id:5,role:'student'};
  const lib=ctx.window.FreeLibrary;lib.account(ctx.currentUser);lib.resume();await tick();
  assert.match(dialog.textContent,/Second/);assert.equal(started,undefined);
  dialog.querySelector('.fl-main').click();assert.equal(started,'second');
  lib.feedback({free:true,feedback:{mcq:{2:'wrong',3:'blank'}},topics:{mcq_2:'Liên kết gen'}});
  assert.match(document.body.textContent,/TN 2.*TN 3.*Liên kết gen/);
  assert.ok(document.querySelector('.fl-report a'));
});
