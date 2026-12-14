import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

const text=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const source=text('document-reader.js'),html=text('index.html');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup({saveData=false}={}){
  const {document,window}=parseHTML(html);
  const el=id=>document.getElementById(id),stage=el('readerStage');
  stage.scrollTo=()=>{};
  // linkedom implements select.value as a getter only.
  for(const choice of document.querySelectorAll('.doc-choice'))Object.defineProperty(choice,'value',{writable:true,value:'view'});
  for(const field of document.querySelectorAll('.doc-local'))field.files=[];
  const item={id:'a',title:'A',documentKey:'file',pageCount:12,allowDownload:false,type:'drive_doc'};
  const calls=[],timers=new Map();
  const ctx={
    document,window:{},currentUser:{id:4,uid:'alice',role:'student',status:'approved',classIds:['c']},
    navigator:{connection:{saveData}},innerWidth:1200,innerHeight:900,AbortController,queueMicrotask,URL,
    safeWebUrl:value=>value?new URL(value).href:'',
    setTimeout:(fn,delay)=>{timers.set(fn,delay);return fn;},clearTimeout:fn=>timers.delete(fn),
    Image:function(){const img=document.createElement('img');img.decode=async()=>{};return img;},
    rowsById:rows=>new Map(rows.map(x=>[x.id,x])),mediaDatabase:[item],openMediaId:null,
    canUserAccessMedia:()=>true,showToast:()=>{},closeDocViewer:()=>{ctx.window.DocumentReader.close();el('docViewerModal').classList.remove('open');},
    BioBling:{refresh:async()=>{},call:(path,body,{signal})=>new Promise((resolve,reject)=>{
      calls.push({path,body,signal,resolve:()=>resolve({image:'dGVzdA=='}),reject});
    })}
  };
  vm.runInNewContext(source.replace('return {setup,enabled,open,save,','return {encodePage,setup,enabled,open,save,'),ctx);
  const api=ctx.window.DocumentReader;
  const tick=delay=>{for(const [fn,ms] of [...timers])if(ms===delay){timers.delete(fn);fn();}};
  el('documents').classList.add('active');
  const list=el('docCardsContainer');
  list.innerHTML='<div class="card"><button data-open-media="a"></button></div>';
  list.firstElementChild.getBoundingClientRect=()=>({top:20,bottom:310,width:320});
  const warm=()=>{api.prepareList(list);tick(220);};
  const reset=()=>document.dispatchEvent(new window.Event('biobling-session-reset'));
  const next=()=>el('readerNext').onclick();
  return {ctx,api,item,el,stage,calls,tick,warm,next,reset};
}
test('opening joins a first-page warmup and the next page joins a single pending read',async()=>{
  const {api,item,stage,warm,calls,next,tick}=setup();
  warm();assert.equal(calls.length,1);
  api.open(item);assert.equal(calls.length,1);assert.equal(calls[0].body.readerId,'4');
  calls[0].resolve();await flush();assert.equal(stage.firstChild.alt,'Trang 1 / 12');
  tick(65);assert.equal(calls[1].body.page,2);
  const turn=next();assert.equal(calls.length,2);
  assert.equal(stage.firstChild.alt,'Trang 1 / 12');
  calls[1].resolve();await turn;assert.equal(stage.firstChild.alt,'Trang 2 / 12');
  assert(calls.every(x=>x.path==='/documents/page'));api.close();
});
test('fast jumps ignore late pages and failed reads can be retried without clearing the visible page',async()=>{
  const {api,item,el,stage,calls,next}=setup();
  api.open(item);calls[0].resolve();await flush();
  const first=next(),second=next();
  assert.equal(calls[1].signal.aborted,true);
  calls[2].resolve();await second;calls[1].resolve();await first;
  assert.equal(stage.firstChild.alt,'Trang 3 / 12');
  const fail=next();calls[3].reject(new Error('offline'));await fail;
  assert.equal(stage.firstChild.alt,'Trang 3 / 12');
  const retry=el('readerStatus').querySelector('button').onclick();
  calls[4].resolve();await retry;
  assert.equal(stage.firstChild.alt,'Trang 4 / 12');
  await el('readerPrev').onclick();
  assert.equal(calls.length,5);
  api.close();
});
test('a session reset cancels in-flight work, and a new account never inherits an image',async()=>{
  const {api,item,ctx,stage,warm,calls,reset}=setup();
  warm();reset();assert.equal(calls[0].signal.aborted,true);
  ctx.currentUser.uid='bob';
  api.open(item);assert.equal(calls.length,2);
  calls[0].resolve();await flush();assert.equal(stage.firstChild,null);
  calls[1].resolve();await flush();assert.ok(stage.firstChild);
  reset();assert.equal(stage.firstChild,null);
});
test('revoking a class or changing download policy discards preloaded data',async()=>{
  const {api,item,warm,calls,tick,stage}=setup();
  warm();api.reconcile(new Map());assert.equal(calls[0].signal.aborted,true);
  warm();const updated={...item,allowDownload:true};
  api.reconcile(new Map([[item.id,updated]]));assert.equal(calls[1].signal.aborted,true);
  api.open(updated);calls[2].resolve();await flush();tick(65);
  calls[3].reject(Object.assign(Error('revoked'),{status:403}));await flush();
  assert.equal(stage.firstChild,null);
});
test('data saver loads only manually requested pages',async()=>{
  const {api,item,warm,calls,tick}=setup({saveData:true});
  warm();assert.equal(calls.length,0);
  api.open(item);calls[0].resolve();await flush();tick(65);
  assert.equal(calls.length,1);api.close();
});

test('a Google Drive preview stays open for the same source and closes for a changed source or account',()=>{
  const {api,ctx,el}=setup();
  const url='https://drive.google.com/file/d/sample/view?resourcekey=key';
  ctx.BioDrive={forAccount:value=>{
    const link=new URL(value);link.searchParams.set('authuser',ctx.currentUser.uid+'@example.com');return link.href;
  }};
  const item={id:'legacy',type:'drive_doc',url}, link=el('btnDocViewerNewTab');
  link.setAttribute('href',ctx.BioDrive.forAccount(url));
  assert.equal(api.matches(item),true);
  assert.equal(api.matches({...item,url:url.replace('/sample/','/other/')}),false);
  ctx.currentUser.uid='bob';
  assert.equal(api.matches(item),false);
  delete ctx.BioDrive;
  link.setAttribute('href',url);
  assert.equal(api.matches(item),true);
});
test('PDF page encoding picks the smaller JPEG when it exceeds budget and rejects non-JPEG or oversized data', async()=>{
  const {ctx,api}=setup();
  ctx.btoa=s=>Buffer.from(s,'latin1').toString('base64');
  const qualities=[];
  const jpeg=(size,type='image/jpeg')=>new Blob([Buffer.alloc(size,255)],{type});
  const canvas={toBlob(cb,type,quality){assert.equal(type,'image/jpeg');qualities.push(quality);setImmediate(()=>cb(jpeg(quality===0.86?150000:15000)));}};
  const result=await api.encodePage(canvas,100000);
  assert.deepEqual(qualities,[0.86,0.73]);
  assert.equal(result,Buffer.alloc(15000,255).toString('base64'));
  await assert.rejects(api.encodePage({toBlob:cb=>cb(jpeg(1,'image/png'))},100000),/Không tạo được/);
  await assert.rejects(api.encodePage({toBlob:cb=>cb(jpeg(1200000))},100000),/quá lớn/);
});

test('a timed-out page is retryable even if the network promise has not finished',async()=>{
 const {api,item,stage,el,calls,tick}=setup({saveData:true});
 api.open(item);tick(18000);await flush();
 assert.equal(calls[0].signal.aborted,true);
 assert.equal(stage.hasAttribute('aria-busy'),false);
 const retry=el('readerStatus').querySelector('button').onclick();
 calls[1].resolve();await retry;
 calls[0].resolve();await flush();
 assert.equal(stage.firstChild.alt,'Trang 1 / 12');
 assert.equal(calls.length,2);api.close();
});
test('jumping past a page releases a stuck image decode and does not replace the visible page late',async()=>{
 const {ctx,api,item,stage,calls,next}=setup({saveData:true});
 api.open(item);calls[0].resolve();await flush();
 let slow,release;
 ctx.Image=function(){
   const img=ctx.document.createElement('img');
   if(!slow){slow=img;img.decode=()=>new Promise(r=>release=r);}else img.decode=async()=>{};
   return img;
 };
 const second=next();calls[1].resolve();await flush();
 assert.ok(slow.getAttribute('src'));
 const third=next();await second;
 assert.equal(calls[1].signal.aborted,true);assert.equal(slow.getAttribute('src'),null);
 assert.equal(stage.firstChild.alt,'Trang 1 / 12');
 calls[2].resolve();await third;release();await flush();
 assert.equal(stage.firstChild.alt,'Trang 3 / 12');api.close();
});
