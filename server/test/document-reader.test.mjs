import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

const text=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const source=text('document-reader.js'),html=text('index.html');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup({saveData=false,Worker,allowDownload=true}={}){
  const {document,window}=parseHTML(html);
  const el=id=>document.getElementById(id),stage=el('readerStage');
  stage.scrollTo=()=>{};
  // linkedom implements select.value as a getter only.
  for(const choice of document.querySelectorAll('.doc-choice'))Object.defineProperty(choice,'value',{writable:true,value:'view'});
  for(const field of document.querySelectorAll('.doc-local'))field.files=[];
  if(Worker)Object.defineProperty(document,'currentScript',{value:{src:'https://example.org/assets/reader.js'}});
  const item={id:'a',title:'A',documentKey:'file',pageCount:12,allowDownload,type:'drive_doc'};
  const calls=[],timers=new Map();
  const ctx={
    document,Worker,window:{},requestAnimationFrame:fn=>setImmediate(fn),cancelAnimationFrame:clearImmediate,currentUser:{id:4,uid:'alice',role:'student',status:'approved',classIds:['c']},
    navigator:{connection:{saveData}},innerWidth:1200,innerHeight:900,AbortController,queueMicrotask,URL,atob,Blob,
    safeWebUrl:value=>value?new URL(value).href:'',
    setTimeout:(fn,delay)=>{if(delay===0)queueMicrotask(fn);else timers.set(fn,delay);return fn;},clearTimeout:fn=>timers.delete(fn),
    Image:function(){const img=document.createElement('img');img.decode=async()=>{};return img;},
    rowsById:rows=>new Map(rows.map(x=>[x.id,x])),mediaDatabase:[item],openMediaId:null,
    canUserAccessMedia:()=>true,showToast:()=>{},closeDocViewer:()=>{ctx.window.DocumentReader.close();el('docViewerModal').classList.remove('open');},
    BioBling:{refresh:async()=>{},call:(path,body,{signal})=>new Promise((resolve,reject)=>{
      calls.push({path,body,signal,resolve:(value={image:'dGVzdA=='})=>resolve(value),reject});
    })}
  };
  vm.runInNewContext(source.replace("import('/reader/pdf-lib.js')",'loadPdfLib()')
    .replace('return {setup,enabled,open,save,','return {decode,encodePage,setup,enabled,open,save,'),ctx);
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
  const {api,item,warm,calls,tick,stage}=setup({allowDownload:false});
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

function documentLibrary({ctx,api,el,tick}){
  const section=(a,b)=>{
    const start=html.indexOf(a),end=html.indexOf(b,start+1);
    assert.ok(start!==-1&&end>start,a);
    return html.slice(start,end);
  };
  Object.assign(ctx,{DocumentReader:api,classDatabase:[{id:'c',name:'Test'}],sessionDatabase:[]});
  vm.runInContext([
    section('function escapeHTML(','const rowIndexes='),
    section('function getAssignedClassIds(','function getAssignedClassNames('),
    section('function getUserEnrolledClassIds(','function isUserInClass('),
    section('function canUserAccessMedia(','async function commitRtdbList('),
    section('function getUserAccessibleClasses(','function countExamsForClass('),
    section('function formatDeadline(','/* ================= KHO'),
    section('let currentVidClassFilter','let commentVideoId='),
    section('function initDocumentsView()','// V6:'),
    section('function mediaClassSessionId(','function mediaSessionLabelForAdmin(')
  ].join('\n'),ctx);
  const list=el('docCardsContainer');
  return rows=>{
    ctx.mediaDatabase=rows;
    api.reconcile(ctx.rowsById(rows));
    ctx.initDocumentsView();
    list.firstElementChild.getBoundingClientRect=()=>({top:10,bottom:200,width:320});
    tick(220);
    return list;
  };
}

test('unrelated catalog updates keep document nodes and reuse the same pending first page',async()=>{
  const h=setup(),render=documentLibrary(h);
  const rows=Array.from({length:24},(_,i)=>({...h.item,id:String(i),title:'Title '+i}));
  const list=render(rows),buttons=[...list.querySelectorAll('button')];
  assert.equal(buttons.length,24);
  for(let i=0;i<10;i++)render([...rows.map(x=>({...x})),{id:'v',type:'drive_video',title:String(i)}]);
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].signal.aborted,false);
  assert.ok(buttons.every(b=>b.isConnected));
  h.api.open(rows[0]);assert.equal(h.calls.length,1);
  h.calls[0].resolve();await flush();
  assert.equal(h.stage.firstChild.alt,'Trang 1 / 12');h.api.close();
});

test('document cards follow edits, order, class, policy, session, deadline and empty filters',()=>{
  const h=setup({saveData:true}),render=documentLibrary(h);
  const a=h.item,b={...a,id:'b',title:'B',classIds:['c'],sessionId:'s'},c={...a,id:'c',title:'C'};
  const deadline='2030-09-01T08:00:00Z';
  let time=Date.parse(deadline)-100;
  h.ctx.Date=class extends Date{static now(){return time;}};
  h.ctx.sessionDatabase=[{id:'s',classId:'c',title:'Buổi 1'}];
  const rows=[a,b,c],list=render(rows),[first,second,last]=list.children;
  const ids=()=>[...list.querySelectorAll('button')].map(b=>b.dataset.openMedia);
  const changed={...b,title:'B <mới>',note:'Chương 2',allowDownload:true,deadline};
  render([c,changed,a]);
  assert.deepEqual(ids(),['c','b','a']);assert.ok(first.isConnected&&last.isConnected&&!second.isConnected);
  const card=list.children[1];
  for(const word of ['Buổi 1','B <mới>','Chương 2','Tải PDF','Hạn:'])assert.ok(card.textContent.includes(word),word);
  time+=200;h.ctx.initDocumentsView();
  assert.match(list.children[1].textContent,/Đã quá hạn/);
  h.ctx.sessionDatabase=[{id:'s',classId:'c',title:'Buổi 2'}];
  vm.runInContext("currentDocFilter='s';initDocumentsView()",h.ctx);
  assert.deepEqual(ids(),['b']);assert.match(list.textContent,/Buổi 2/);
  render([{...changed,classIds:['other']},a]);assert.deepEqual(ids(),['a']);
  render([]);assert.deepEqual(ids(),[]);
  render([c,a]);assert.deepEqual(ids(),['c','a']);
  h.ctx.currentUser.classIds=[];render(rows);assert.deepEqual(ids(),[]);
});

test('changing the selected document version discards its warm image even if the card text was unchanged',()=>{
  const h=setup(),render=documentLibrary(h);
  render([h.item]);render([{...h.item,documentKey:'replacement'}]);
  assert.equal(h.calls[0].signal.aborted,true);assert.equal(h.calls.length,2);
  assert.equal(h.calls[1].body.documentKey,'replacement');
  h.api.resetWarm();
});

test('PDF decoding preserves byte values, including padding, on native and legacy readers',()=>{
  const {api,ctx}=setup();
  const bytes=Buffer.from(Array.from({length:65537},(_,i)=>i%256)),input=bytes.toString('base64');
  ctx.Uint8Array=class extends Uint8Array{static fromBase64=undefined;};
  assert.deepEqual(Buffer.from(api.decode(input)),bytes);
  let native=0;
  ctx.Uint8Array=class extends Uint8Array{
    static fromBase64(text){native++;return new Uint8Array(Buffer.from(text,'base64'));}
  };
  assert.deepEqual(Buffer.from(api.decode(input)),bytes);assert.equal(native,1);
});

test('a hung PDF download or module load can be retried without clearing a page error or exporting stale bytes',async()=>{
  const {api,ctx,item,el,calls,tick,next,stage}=setup({saveData:true});
  const button=el('readerDownload'),status=el('readerStatus');
  let release,created=0;
  const pdf={PDFDocument:{async create(){created++;throw Error('No stale document');}}};
  ctx.loadPdfLib=()=>new Promise(resolve=>release=()=>resolve(pdf));
  api.open({...item,allowDownload:false});await button.onclick();
  assert.equal(button.hidden,true);assert.equal(calls.length,1);api.close();
  api.open({...item,allowDownload:true});calls[1].resolve();await flush();
  const failedPage=next();calls[2].reject(Error('offline'));await failedPage;
  const pageRetry=status.querySelector('button');
  const first=button.onclick();await button.onclick();
  assert.equal(calls.length,4);assert.equal(calls[3].path,'/documents/download');
  calls[3].resolve({pages:['dGVzdA==']});tick(60000);await flush();
  assert.equal(button.disabled,false);assert.equal(calls[3].signal.aborted,true);
  assert.ok(pageRetry.isConnected);assert.equal(stage.firstChild.alt,'Trang 1 / 12');
  release();await first;assert.equal(created,0);
  ctx.loadPdfLib=()=>Promise.resolve(pdf);
  const stalled=button.onclick();tick(60000);await stalled;
  assert.equal(button.disabled,false);assert.equal(calls[4].signal.aborted,true);
  const closing=button.onclick();api.close();await closing;
  assert.equal(calls[5].signal.aborted,true);
  calls[4].resolve({pages:[]});calls[5].resolve({pages:[]});await flush();
  assert.equal(created,0);
});

test('a permitted PDF download includes every page, and a denied request closes the viewer',async()=>{
  const {api,ctx,item,el,calls,stage}=setup({saveData:true});
  const pages=[],links=[],button=el('readerDownload');
  const doc={setTitle(){},async embedJpg(bytes){pages.push(bytes[0]);return {width:100,height:200};},
    addPage(){return {drawImage(){}};},async save(){return new Uint8Array([1]);}};
  ctx.loadPdfLib=()=>Promise.resolve({PDFDocument:{async create(){return doc;}}});
  ctx.URL={createObjectURL:()=>'blob:local',revokeObjectURL(){}};
  const make=ctx.document.createElement.bind(ctx.document);
  ctx.document.createElement=tag=>{const el=make(tag);if(tag==='a')el.click=()=>links.push(decodeURIComponent(el.download));return el;};
  api.open({...item,allowDownload:true,title:'Bài: 1.pdf'});calls[0].resolve();await flush();
  const job=button.onclick();calls[1].resolve({pages:['AQ==','Ag==','Aw==']});await job;
  assert.deepEqual(pages,[1,2,3]);assert.deepEqual(links,['Bài_ 1.pdf']);assert.equal(button.disabled,false);
  const denied=button.onclick();calls[2].reject(Object.assign(Error('denied'),{status:403}));await denied;
  assert.equal(stage.firstChild,null);assert.equal(links.length,1);
});

test('Escape closes the reader even with the page number focused; arrow keys still edit the field',()=>{
  const {api,item,ctx,el,calls}=setup();
  api.open(item);
  const send=key=>{const event=new ctx.document.defaultView.Event('keydown',{bubbles:true});event.key=key;el('readerPage').dispatchEvent(event);};
  send('ArrowRight');assert.equal(calls.length,1);
  send('Escape');assert.ok(el('bbReader').hidden);assert.equal(calls[0].signal.aborted,true);
});

test('filtering to an empty session cancels the pending first-page preview',()=>{
  const h=setup(),render=documentLibrary(h);
  render([h.item]);assert.equal(h.calls.length,1);
  h.el('docCardsContainer').replaceChildren();
  h.api.prepareList(h.el('docCardsContainer'));h.tick(220);
  assert.equal(h.calls[0].signal.aborted,true);
});

test('holding an arrow skips intermediate fetches; release, idle, edges, reversal and closing are safe',async()=>{
  const {api,ctx,item,el,calls,tick,stage}=setup({saveData:true});
  const key=(key='ArrowRight',repeat=true,type='keydown')=>{
    const event=new ctx.document.defaultView.Event(type,{bubbles:true});
    event.key=key;event.repeat=repeat;stage.dispatchEvent(event);
  };
  api.open(item);calls[0].resolve();await flush();
  key('ArrowRight',false);assert.equal(calls[1].body.page,2);
  for(let n=3;n<=9;n++)key();
  assert.equal(calls[1].signal.aborted,true);
  assert.equal(el('readerPage').value,'9');assert.equal(calls.length,2);
  key('ArrowRight',false,'keyup');await flush();
  assert.equal(calls[2].body.page,9);
  calls[2].resolve();await flush();assert.equal(stage.firstChild.alt,'Trang 9 / 12');
  key();tick(85);await flush();assert.equal(calls[3].body.page,10);
  key('ArrowLeft');await flush();assert.equal(calls[3].signal.aborted,true);
  assert.equal(stage.firstChild.alt,'Trang 9 / 12');
  key();key();key();key();await flush();assert.equal(calls[4].body.page,12);
  calls[4].resolve();await flush();assert.equal(stage.firstChild.alt,'Trang 12 / 12');
  key('ArrowLeft');api.close();key('ArrowLeft',false,'keyup');tick(85);await flush();
  assert.equal(calls.length,5);assert.equal(stage.firstChild,null);
});

test('switching account while preparing a PDF never starts a download',async()=>{
  const {api,ctx,item,el,calls}=setup({saveData:true});
  let read=0,links=0;
  ctx.loadPdfLib=()=>Promise.resolve({PDFDocument:{async create(){return {
    setTitle(){},async embedJpg(){read++;ctx.currentUser.uid='new';return {width:32,height:32};},
    addPage(){return {drawImage(){}};},async save(){return new Uint8Array([1]);}
  };}}});
  ctx.URL={createObjectURL:()=>{links++;return 'blob:test';}};
  api.open({...item,allowDownload:true});calls[0].resolve();await flush();
  const job=el('readerDownload').onclick();calls[1].resolve({pages:['AQ==','Ag==']});await job;
  assert.equal(read,1);assert.equal(links,0);api.close();
});

test('export worker receives only approved pages and title, terminates on close and transfers completed bytes',async()=>{
  const workers=[];
  class Worker{
    constructor(url){assert.equal(url,'https://example.org/assets/reader.js');workers.push(this);}
    postMessage(message){this.sent=message;}
    terminate(){this.stopped=true;}
  }
  const {ctx,item,api,calls,el}=setup({Worker,saveData:true});
  const links=[];
  ctx.URL={createObjectURL:blob=>{links.push(blob);return 'blob:test';},revokeObjectURL(){}};
  api.open({...item,allowDownload:true});calls[0].resolve();await flush();
  const button=el('readerDownload'),first=button.onclick();
  calls[1].resolve({pages:['AQ==','Ag==']});await flush();
  assert.deepEqual(Object.keys(workers[0].sent).sort(),['pages','title']);
  workers[0].onmessage({data:{n:1}});assert.equal(button.textContent,'1 / 2');
  workers[0].onmessage({data:{bytes:new Uint8Array([10,20])}});await first;
  assert.equal(links[0].size,2);assert.ok(workers[0].stopped);
  const second=button.onclick();calls[2].resolve({pages:['AQ==']});await flush();
  api.close();await second;
  assert.ok(workers[1].stopped);assert.equal(links.length,1);
});

test('worker entry assembles ordered images without access to the DOM or session',async()=>{
  const messages=[],pages=[];
  const self={postMessage:(data,transfers)=>messages.push({data,transfers})};
  const doc={setTitle(t){assert.equal(t,'Sinh học');},async embedJpg(data){pages.push(data[0]);return {width:50,height:90};},
    addPage(){return {drawImage(){}};},async save(){return Uint8Array.of(1,2,3);}};
  vm.runInNewContext(source.replace("import('/reader/pdf-lib.js')",'load()'),{self,atob,
    load:async()=>({PDFDocument:{create:async()=>doc}})});
  await self.onmessage({data:{pages:['AQ==','BA=='],title:'Sinh học'}});
  assert.deepEqual(pages,[1,4]);
  assert.equal(messages.at(-1).transfers[0],messages.at(-1).data.bytes.buffer);
});

test('a large admin catalog retains scroll, mounted rows, and accent-insensitive search across changes',()=>{
  const model=setup(),{ctx,el}=model;
  documentLibrary(model);
  ctx.currentUser.role='admin';
  ctx.mediaSessionLabelForAdmin=()=> 'Buổi 2';
  ctx.getAssignedClassNames=()=> 'Lớp Sinh';
  const list=el('adminUploadedMediaList'),input=el('adminMediaSearchInput');
  for(const id of ['adminMediaFilterClass','adminMediaFilterType'])Object.defineProperty(el(id),'value',{value:'all',writable:true});
  vm.runInContext(html.slice(html.indexOf('let mediaSearchTimer'),html.indexOf('function renderAdminClassDashboard()')),ctx);
  const rows=Array.from({length:1000},(_,id)=>({id:String(id),type:'drive_doc',title:'Đề Sinh học '+id,classIds:['c']}));
  ctx.mediaDatabase=rows;ctx.renderUploadedMediaTable();
  const entries=()=>list.querySelectorAll('.media-admin-row');
  assert.equal(entries().length,32);list.lastElementChild.click();
  assert.equal(entries().length,64);
  const stable=entries()[51];list.scrollTop=3050;
  ctx.mediaDatabase=rows.map((r,i)=>i===4?{...r,title:'Bài mới'}:r);ctx.renderUploadedMediaTable();
  assert.equal(entries()[51],stable);assert.equal(list.scrollTop,3050);assert.match(entries()[4].textContent,/Bài mới/);
  input.value='de sinh hoc 999';ctx.renderUploadedMediaTable();
  assert.equal(entries().length,1);assert.match(list.textContent,/Đề Sinh học 999/);
  assert.equal(list.scrollTop,0);
  ctx.mediaDatabase=[];ctx.renderUploadedMediaTable();assert.equal(entries().length,0);
});

function flowModel(saveData=false,source='free',profile={}){
  const model=setup({saveData,allowDownload:false}),{ctx,api,item,stage}=model;
  const events=ctx.document.defaultView;
  const win=ctx.document.createElement('div');
  ctx.window.addEventListener=win.addEventListener.bind(win);
  ctx.window.removeEventListener=win.removeEventListener.bind(win);
  model.win=win;
  const moves=[],frames=new Set();
  ctx.requestAnimationFrame=fn=>{frames.add(fn);return fn;};
  ctx.cancelAnimationFrame=fn=>frames.delete(fn);
  function paint(){for(const fn of [...frames]){frames.delete(fn);fn();}}
  function scroll(top){stage.scrollTop=top;stage.dispatchEvent(new events.Event('scroll'));paint();}
  stage.scrollTo=options=>{moves.push(options);stage.scrollTop=options.top;};
  const create=ctx.document.createElement.bind(ctx.document);
  const scale=()=>Number(stage.style.getPropertyValue('--page-scale'))||1;
  ctx.document.createElement=tag=>{
    const el=create(tag);
    if(tag==='div')Object.defineProperties(el,{
      offsetHeight:{get:()=>1000*scale()},offsetWidth:{get:()=>700*scale()},
      offsetLeft:{get:()=>0},offsetTop:{get:()=>16+[...stage.children].indexOf(el)*(el.offsetHeight+18)}
    });
    return el;
  };
  Object.defineProperties(stage,{clientHeight:{value:800},clientWidth:{value:700},scrollHeight:{get:()=>120*(1000*scale()+18)+14}});
  item.pageCount=120;
  if(source==='class')model.warm();
  Object.assign(ctx.currentUser,profile);
  api.open(item,source==='free'?{code:'exam',part:'pdf',back(){}}:null);
  return {...model,scroll,paint,moves};
}

test('free view-only sheets scroll continuously and skip network reads on long jumps',async()=>{
  const {el,stage,calls,paint,scroll,tick,moves,api}=flowModel();
  assert.equal(stage.children.length,120);
  assert.equal(el('readerDownload').hidden,true);
  assert.deepEqual(calls.map(r=>r.body.page),[1,2]);
  assert.ok(calls.every(r=>r.path==='/free/page'));
  calls[0].resolve();calls[1].resolve();await flush();paint();
  assert.equal(stage.querySelectorAll('img').length,2);
  scroll(980);assert.equal(el('readerPage').value,'2');
  el('readerNext').onclick();paint();
  assert.equal(moves.at(-1).top,2036);assert.equal(moves.at(-1).behavior,'smooth');
  el('readerPage').onchange({target:{valueAsNumber:91}});
  assert.equal(moves.at(-1).top,90*1018);
  scroll(20000);assert.equal(calls.at(-1).body.page,91);
  assert.ok(!calls.some(r=>r.body.page===20));assert.ok(calls[2].signal.aborted);
  scroll(90*1018);tick(150);paint();
  assert.equal(el('readerPage').value,'91');
  assert.equal(el('readerTotal').textContent,'/ 120');
  el('readerPlus').onclick();paint();
  assert.equal(stage.style.getPropertyValue('--page-scale'),'1.25');
  assert.equal(el('readerPage').value,'91');
  el('readerFit').onclick();paint();
  assert.equal(el('readerFit').textContent,'100%');
  el('readerPrev').onclick();paint();assert.equal(el('readerPage').value,'90');
  api.close();paint();
  assert.equal(stage.childElementCount,0);assert.ok(!stage.classList.contains('reader-flow'));
  assert.ok(calls.every(r=>r.signal.aborted));
});

test('view-only data saver fetches visible pages only and revocation closes the whole stack',async()=>{
  const {el,stage,calls,scroll,paint}=flowModel(true);
  assert.equal(calls.length,1);
  calls[0].reject(Error('offline'));await flush();paint();
  stage.querySelector('button').click();paint();
  calls[1].resolve();await flush();paint();
  assert.equal(stage.querySelectorAll('img').length,1);
  scroll(550);assert.equal(calls.length,3);
  calls[2].reject(Object.assign(Error('denied'),{status:403}));await flush();paint();
  assert.equal(stage.childElementCount,0);assert.ok(el('bbReader').hidden);
});

for(const source of ['class','free'])test(source+' view-only protections are scoped and overlapping privacy events cannot reveal it early',()=>{
  const {ctx,el,win,api,stage,tick,item}=flowModel(false,source,{fullName:'Tú & An'});
  const doc=ctx.document,root=el('bbReader');
  const send=(target,type,fields={})=>{
    const e=new doc.defaultView.Event(type,{bubbles:false,cancelable:true});
    Object.assign(e,fields);target.dispatchEvent(e);return e.defaultPrevented;
  };
  const masked=()=>root.classList.contains('reader-masked');
  const tile=decodeURIComponent(stage.style.getPropertyValue('--bb-stamp'));
  assert.match(tile,/BioBling/);assert.match(tile,/Tú &amp; An/);assert.match(tile,/· ID 4 ·/);assert.match(tile,/GMT\+7/);
  assert.ok(doc.body.classList.contains('bb-view-only'));
  for(const type of ['contextmenu','dragstart','selectstart','copy'])assert.ok(send(stage,type));
  for(const key of ['s','P'])for(const mod of ['ctrlKey','metaKey'])assert.ok(send(doc,'keydown',{key,[mod]:true}));
  send(el('readerPlus'),'blur');el('readerPlus').onclick();assert.equal(masked(),false);
  send(win,'blur');assert.ok(masked());
  send(doc,'keydown',{key:'PrintScreen'});send(win,'focus');
  assert.match(root.querySelector('.reader-curtain').textContent,/Tài liệu chỉ xem trực tuyến trên BioBling/);
  assert.ok(masked());
  send(win,'blur');tick(1600);assert.ok(masked());
  send(win,'focus');assert.equal(masked(),false);
  doc.hidden=true;send(doc,'visibilitychange');send(win,'focus');assert.ok(masked());
  doc.hidden=false;send(doc,'visibilitychange');assert.equal(masked(),false);
  send(doc,'keyup',{code:'PrintScreen'});assert.ok(masked());
  api.close();tick(1600);assert.equal(masked(),false);
  assert.equal(doc.body.classList.contains('bb-view-only'),false);
  assert.ok(!stage.style.getPropertyValue('--bb-stamp'));
  assert.ok(!send(stage,'contextmenu'));assert.ok(!send(doc,'keydown',{key:'s',ctrlKey:true}));
  api.open({...item,allowDownload:true});send(win,'blur');
  assert.ok(!masked());assert.ok(!el('readerDownload').hidden);api.close();
});

test('class view-only sheets reuse a pending first page and respect classroom access and revocation',async()=>{
  const {api,item,ctx,stage,calls,scroll,paint,el}=flowModel(false,'class');
  assert.equal(stage.children.length,120);
  assert.equal(ctx.openMediaId,item.id);
  assert.equal(el('btnDocViewerNewTab').hidden,true);
  assert.equal(el('readerDownload').hidden,true);
  assert.equal(api.matches(item),true);
  assert.equal(api.matches({...item,allowDownload:true}),false);
  assert.deepEqual(calls.map(r=>r.body.page),[1,2]);
  assert.ok(calls.every(r=>r.path==='/documents/page'&&r.body.id==='a'&&r.body.readerId==='4'&&!r.signal.aborted));
  calls[0].resolve();calls[1].resolve();await flush();paint();
  assert.equal(stage.firstElementChild.querySelector('img').alt,'Trang 1 / 120');
  scroll(1018);assert.equal(el('readerPage').value,'2');
  el('readerPlus').onclick();paint();assert.equal(el('readerFit').textContent,'125%');
  calls[2].reject(Object.assign(Error('revoked'),{status:403}));await flush();paint();
  assert.equal(stage.childElementCount,0);assert.ok(!ctx.document.body.classList.contains('bb-view-only'));
  ctx.canUserAccessMedia=()=>false;
  api.open(item);assert.ok(el('bbReader').hidden);
});

test('missing display name uses the signed-in email and account ID',()=>{
  const {stage}=flowModel(false,'class',{fullName:' ',email:'student@example.com'});
  const tile=decodeURIComponent(stage.style.getPropertyValue('--bb-stamp'));
  assert.match(tile,/BioBling · student@example.com/);
  assert.match(tile,/· ID 4 ·/);
});
