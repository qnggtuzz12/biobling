import test from 'node:test';
import assert from 'node:assert/strict';
import {browse,freeAction} from '../src/free-library.mjs';
import {configureFree,processFree,dueFree} from '../src/free-drive.mjs';
import {parseHTML} from 'linkedom';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const owner={uid:'owner',status:'approved',role:'admin'};
const member={uid:'student',status:'approved',role:'student'};
const page='/9j/'+'AAAA'.repeat(12);
const pdf={type:'pdf',name:'Bio_Bling.pdf',pages:[page,page],data:btoa('%PDF-1.7 private content')};
const docx={type:'docx',name:'Barem.docx',pages:[page],data:btoa('PK\x03\x04compressed data')};
const form={editor:2,title:'Sinh học',group:'Chuyên Sinh',kind:'essay',allowDownload:false,published:true};
function setup(){
  const data={};
  const store={
    async get(k){return structuredClone(k.split('/').reduce((r,s)=>r?.[s],data)??null);},
    async put(k,v){
      const p=k.split('/'),s=p.pop(),obj=p.reduce((r,t)=>r[t]??={},data);
      return obj[s]=structuredClone(v);
    },
    async patch(root,values){for(const [k,v] of Object.entries(values))await this.put(root?root+'/'+k:k,v);},
    async transaction(k,fn){return this.put(k,await fn(await this.get(k)));}
  };
  const call=(path,body,user=owner)=>freeAction('/free/'+path,body,user,store);
  return {store,call};
}

import {fileRole,planTree} from '../src/free-tree.mjs';
const source={folder:'freeFolder000',tree:true,shared:true,group:'THPT 9+',published:true,allowDownload:false};
const cfg={owner:'owner',hash:'trusted',freeReader:true,freeTree:true};
function file(parent,name,rev=crypto.randomUUID()){
  return {parent,folderName:'Đề vào 10 chuyên Sinh',name,type:name.endsWith('.docx')?'docx':'pdf',
    id:'file_'+crypto.randomUUID(),size:1500,rev};
}
async function start(){
  const {store,call}=setup();
  const configure=(body,primary=true)=>configureFree(store,body,cfg,'owner',primary);
  await configure({...source,action:'save'});
  const src=await store.get('drive/freeSource');
  const status=async()=> (await configure({action:'status'})).review;
  const request=body=>configure({version:src.version,...body});
  const render=async()=>Object.assign([page],{containsKey:true});
  const run=body=>processFree(store,{folder:src.folder,version:src.version,...body},cfg,500,render);
  const scan=files=>run({op:'freeTreeScan',files,folders:2});
  const transfer=job=>run({...job,op:'freeTreeFile',file:job.id,data:job.type==='docx'?docx.data:pdf.data,converted:pdf.data});
  return {store,call,configure,src,status,request,run,scan,transfer};
}
test('HSG levels use paper and folder labels and preserve published categories',async()=>{
  const cases=[
    ['Đề thi HSG tỉnh THPT','Đề.pdf','HSG Tỉnh THPT'],
    ['HSG tỉnh','Sinh_lớp_10.docx','HSG Tỉnh THPT'],
    ['Đề 2026','HSG-TINH-LOP-11.pdf','HSG Tỉnh THPT'],
    ['Học sinh giỏi cấp tỉnh lớp 12','Đề.docx','HSG Tỉnh THPT'],
    ['2026','HSG_Tinh_THCS_Lop_9.pdf','HSG Tỉnh THCS'],
    ['Đề HSG tỉnh 2025-2026','Đề.pdf','HSG Tỉnh THCS'],
    ['Đề vào 10 chuyên Sinh','Đề.pdf','Chuyên Sinh'],
    ['Thi tốt nghiệp THPT lớp 12','Đề.pdf','THPT 9+']
  ];
  for(const [folderName,name,group] of cases){
    const files=[{...file('folder00001',name),folderName},{...file('folder00001','Đáp án HSG THPT.docx'),folderName}];
    const result=await planTree(source,files);
    const [r]=Object.values(result.rows);
    assert.equal(r.group,group,folderName+' / '+name);
    const old={code:'prior',treeKey:r.treeKey,group:'HSG Tỉnh',treeFingerprint:r.fingerprint,published:true};
    const rescan=await planTree(source,files,[],result,{prior:old});
    assert.equal(Object.values(rescan.rows)[0].group,'HSG Tỉnh THCS');
  }
});

test('Vietnamese names, variants, missing pages, grouped files and answer keys',async()=>{
  for(const name of ['HDC_Quang_Ninh_26_BioBling.docx','ĐA.pdf','Huong-dan-cham.pdf','Barem.docx','Đáp án.pdf'])
    assert.equal(fileRole(name),'answer');
  for(const name of ['Đà Nẵng.pdf','HSG_Da_Nang_BioBling.docx'])assert.equal(fileRole(name),'main');
  assert.equal(fileRole('Thái Nguyên - Đề và hướng dẫn chấm - BioBling.docx'),'combined');
  const files=[file('folder00001','Đề.pdf'),file('folder00001','Đề B.docx'),file('folder00001','HDC.pdf'),
    file('folder00002','HSG_Da_Nang.docx'),file('folder00002','Cau-truc-de.pdf'),
    file('folder00003','Lam Son.docx'),file('folder00003','HDc_LamSon.pdf'),
    {...file('folder00003','Đề và hướng dẫn chấm.docx'),size:6450000}];
  files[3].folderName='Đà Nẵng - HSG lớp 9';
  const result=await planTree(source,files);
  const [a,b,c]=Object.values(result.rows);
  assert.equal(result.ignored,1);assert.equal(a.phase,'review');assert.equal(a.answer,files[2].id);
  assert.equal(b.phase,'queued');assert.equal(b.group,'HSG Tỉnh THCS');assert.equal(c.group,'Chuyên Sinh');
  assert.equal(c.phase,'queued');assert.equal(c.answer,files[6].id);
  const missing=await planTree(source,[{...files[0],folderName:'Lâm Đồng - Bản 2 thiếu trang'}]);
  assert.equal(Object.values(missing.rows)[0].phase,'review');
  const duplicate=await planTree(source,['folder00001','folder00002'].map(dir=>file(dir,'Đề.docx','f'.repeat(32))));
  for(const r of Object.values(duplicate.rows)){
    assert.equal(r.phase,'review');assert.ok(r.notes.some(t=>t.includes('Trùng')));
  }
});
test('review stays private, batch publication is atomic, no repeat work and updates require approval',async()=>{
  const {store,call,status,request,scan,transfer,src}=await start();
  const files=[file('folder00001','Đề.docx'),file('folder00001','HDC.pdf'),file('folder00002','B.pdf')];
  assert.equal(src.published,false);
  let {file:job}=await scan(files),count=0;
  while(job){assert.ok(++count<=3);job=(await transfer(job)).file;}
  assert.equal(count,3);
  const review=await status();
  assert.equal(review.remaining,0);
  assert.equal((await browse(store,null)).items.length,0);
  const a=review.items[0];
  assert.ok(a.notes.includes('Phát hiện lời giải trong đề'));
  assert.equal((await request({...a,action:'preview',file:a.answer,page:1})).image,page);
  await assert.rejects(request({...a,action:'preview',file:files[2].id,page:1}));
  a.tags=['HSG','Lớp 9'];
  const approve={action:'approve',items:review.items,publish:true};
  await assert.rejects(request({...approve,items:[a,{...review.items[1],tags:['x'.repeat(41)]}]}));
  await assert.rejects(request({...approve,items:[a,{...review.items[1],token:'stale'}]}),{status:409});
  assert.equal((await browse(store,null)).items.length,0);
  assert.equal((await request(approve)).count,2);
  await assert.rejects(request(approve),{status:409});
  const cards=(await browse(store,null)).items;
  assert.equal(cards.length,2);
  assert.doesNotMatch(JSON.stringify(cards),/treeKey|fingerprint|documentKey|HDC|asset|containsKey/);
  const code=cards.find(c=>c.hasRubric).code;
  const old=await call('read',{code,part:'pdf'},member);
  await assert.rejects(call('resource',{code,part:'pdf',documentKey:old.documentKey},member),{status:403});
  assert.equal((await scan(files)).file,null);
  files[0].rev='changed';
  const update=(await scan(files)).file;
  assert.equal(update.id,files[0].id);
  assert.equal((await transfer(update)).file,null);
  assert.equal((await call('read',{code,part:'pdf'},member)).documentKey,old.documentKey);
  await request({...approve,items:[(await status()).items[0]]});
  assert.notEqual((await call('read',{code,part:'pdf'},member)).documentKey,old.documentKey);
  assert.deepEqual((await browse(store,null)).items.find(c=>c.code===code).tags,['HSG','Lớp 9']);
  assert.equal((await browse(store,null)).items.length,2);
});
test('protect class folders and never let a delegated account pair, read or approve a tree',async()=>{
  const {store,configure,request,src,scan,run,transfer,status}=await start();
  await assert.rejects(configure({action:'status'},false),{status:403});
  await store.put('drive/sources/c_x',{folder:'classfolder1'});
  await assert.rejects(scan([file('classfolder1','Hidden.pdf')]));
  assert.equal(await dueFree(store,1000,cfg,{},false),undefined);
  assert.ok((await dueFree(store,1000,cfg,{},true)).blocked.includes('classfolder1'));
  const a=file('folder00001','Đề A.pdf'),b=file('folder00001','Đề B.pdf'),c=file('folder00002','HDC.pdf');
  assert.equal((await scan([a,b,c])).file,null);
  const r=(await status()).items[0];
  await assert.rejects(request({...r,action:'choose',main:b.id,answer:c.id}));
  await request({...r,action:'choose',main:b.id});
  const job=(await dueFree(store,1000,cfg,{},true)).file;
  assert.equal(job.id,b.id);
  await assert.rejects(transfer({...job,rev:'outdated'}),{status:409});
  await run({...job,file:job.id,op:'freeTreeFail',error:'Không đọc được.'});
  assert.equal((await status()).items[0].phase,'error');
  await request({action:'scan'});
  await assert.rejects(transfer(job),{status:409});
  assert.notEqual((await store.get('drive/freeSource')).version,src.version);
});
test('Apps Script traverses nested folders, ignores shortcuts, internal and paid branches without ACL writes',()=>{
  const script=readFileSync(new URL('../../drive-connector.gs',import.meta.url),'utf8').replace('__BB_PAIR__','{owner:"teacher"}');
  const folder=id=>({id,name:id,mimeType:'application/vnd.google-apps.folder',capabilities:{canListChildren:true}});
  const doc={id:'document0001',name:'Đề.pdf',mimeType:'application/pdf',size:'129',md5Checksum:'abc',capabilities:{canDownload:true}};
  const entries={rootFolder01:[folder('district001'),folder('classroom01'),folder('private'),{...doc,mimeType:'application/vnd.google-apps.shortcut'}],
    district001:[folder('subfolder01')],subfolder01:[doc]};
  const ctx={Drive:{Files:{get:folder,list:({q})=>{const files=entries[q.split("'")[1]];assert.ok(files);return {files};}}}};
  vm.runInNewContext(script,ctx);
  const link={folder:'rootFolder01',blocked:['classroom01'],shared:true};
  const review=ctx.reviewFiles_(link);
  assert.equal(review.folders,2);assert.equal(review.files.length,1);
  assert.equal(review.files[0].parent,'subfolder01');assert.equal(review.ignored,3);
  assert.throws(()=>ctx.reviewFiles_({...link,shared:false}));
});

async function driveEditor(configure){
  const timers=new Set();
  let now=Date.now();
  class Clock extends Date{static now(){return now;}}
  const {document}=parseHTML('<html><body><div><strong id="bbJoinTitle"></strong><p></p></div><div id="authOverlay"><button class="bb-open" hidden></button><main id="bbGuestLibrary" hidden></main></div><section id="free_library" class="page"></section><button id="bbFreeStart"></button></body></html>');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const location={pathname:'/',search:'',hash:''};
  const ctx={document,window:{location,history:{pushState(_,__,url){location.hash=new URL(url,'https://example.org').hash;},replaceState(...args){this.pushState(...args);}},addEventListener(event,fn){this[event]=fn;}},
    navigateTo:id=>ctx.window.FreeLibrary.page(id),URL,AbortController,currentUser:owner,studentSubmissions:[],Date:Clock,
    setInterval(fn){timers.add(fn);return fn;},clearInterval(fn){timers.delete(fn);},
    confirm:()=>true,fetch:async()=>({json:()=>({freeLibrary:true,freeDocuments:true,freeTree:true})}),
    BioBling:{browseFree:async()=>({items:[]}),call:async(p,b)=>p==='/drive/free'?configure(b):{items:[],tagSupport:true}}};
  vm.runInNewContext(readFileSync(new URL('../../free-library.js',import.meta.url),'utf8'),ctx);
  const d=document.querySelector('dialog');
  d.showModal=()=>{d.open=true;};d.close=()=>{d.open=false;};
  const click=t=>[...(d.open?d:document.querySelector('#free_library')).querySelectorAll('button')].find(b=>b.textContent.includes(t)).click();
  await tick();document.querySelector('.bb-open').click();await tick();click('Quản lý kho');await tick();click('Thêm tài liệu');
  click('Google Drive');await tick();

  const advance=async ms=>{now+=ms;for(const fn of timers)fn();await tick();};
  return {d,document,click,tick,advance,ctx,timers};
}

test('permission errors have no green success message and retry recovers the Drive controls',async()=>{
  let denied=true;
  const {d,click,tick}=await driveEditor(async()=>{
    if(denied)throw Object.assign(Error('Forbidden'),{status:403});
    return {connected:true,ready:true,source:null};
  });
  assert.equal(d.querySelector('.fl-sync').dataset.phase,'error');
  assert.match(d.querySelector('.fl-state').textContent,/Không có quyền/);
  assert.ok(d.querySelector('.fl-foot .fl-main').disabled);
  denied=false;click('Thử lại');await tick();
  assert.equal(d.querySelector('.fl-sync').dataset.phase,'idle');
  assert.equal(d.querySelector('.fl-foot .fl-main').disabled,false);
});

test('an older Drive connector can still use flat imports when subfolder scanning is unavailable',async()=>{
  const {d}=await driveEditor(async()=>({connected:true,ready:true,treeAvailable:true,treeReady:false}));
  const tree=[...d.querySelectorAll('input')].find(el=>el.parentElement.textContent.includes('Quét thư mục con và duyệt theo lô'));
  assert.match(d.querySelector('.fl-sync').textContent,/Cần cập nhật Apps Script/);
  assert.equal(tree.disabled,false);
  tree.checked=false;tree.onchange();
  assert.equal(d.querySelector('.fl-sync').dataset.phase,'idle');
  assert.equal(d.querySelector('.fl-foot .fl-main').disabled,false);
});

test('Drive scheduling is acknowledged before close, monitoring survives, reopening never queues a second scan',async()=>{
  let release,remaining=0,scanning=false,scheduled=false,error='',seen=Date.now(),writes=0;
  const {d,document,click,tick,advance,timers,ctx}=await driveEditor(async b=>{
    if(b.action==='scan'){
      writes++;await new Promise(resolve=>{release=resolve;});scheduled=true;return {ok:true};
    }
    assert.equal(b.action,'status');
    return {connected:true,ready:true,treeReady:true,treeAvailable:true,lastSeen:seen,
      source:{folder:'folder00001',group:'THPT 9+',version:'a',tree:true,scanning,error,due:scheduled?0:1000,lastScan:1000},
      review:scheduled||scanning?null:{count:3,remaining,revision:String(remaining),items:[{phase:'ready',treeKey:'a',title:'Đề',token:'a',notes:[],files:[],group:'THPT 9+'}]}};
  });
  const phase=()=>document.querySelector(d.open?'dialog .fl-sync':'.fl-sync-strip').dataset.phase;
  assert.equal(phase(),'review');
  click('Đồng bộ ngay');await tick();assert.equal(phase(),'checking');
  d.querySelector('.fl-close').click();assert.equal(d.open,true);
  release();await tick();assert.equal(phase(),'waiting');
  click('Đóng và theo dõi');await tick();assert.equal(d.open,false);
  assert.equal(phase(),'waiting');assert.equal(timers.size,1);
  scheduled=false;scanning=true;await advance(9000);
  assert.match(document.querySelector('.fl-sync-strip').textContent,/Đang quét/);
  scanning=false;remaining=2;await advance(9000);
  assert.equal(document.querySelector('.fl-sync-strip progress').value,1);
  click('Mở Drive');await tick();assert.equal(phase(),'active');
  assert.match(d.querySelector('.fl-sync').textContent,/2\/3 nhóm/);
  assert.equal(writes,1);
  remaining=0;await advance(6000);assert.equal(phase(),'review');
  seen=Date.now()-600000;await advance(31000);assert.equal(phase(),'warning');
  error='Không đọc được thư mục';await advance(31000);assert.equal(phase(),'error');
  ctx.window.FreeLibrary.account(null,owner);assert.equal(timers.size,0);
});

test('flat imports count remaining files and recover after temporary network failure',async()=>{
  let remaining=4,offline=false;
  const {d,advance}=await driveEditor(async()=>{
    if(offline)throw Error('offline');
    return {connected:true,ready:true,lastSeen:Date.now(),source:{folder:'folder00001',version:'one',lastScan:1000,due:2000,added:2,remaining}};
  });
  const box=d.querySelector('.fl-sync');
  assert.match(box.textContent,/Còn 4 tệp/);
  offline=true;await advance(6000);assert.equal(box.dataset.phase,'error');
  offline=false;remaining=0;await advance(31000);assert.equal(box.dataset.phase,'done');
  assert.match(box.textContent,/Đã nhập 2 tệp/);
});

test('admin review UI renders classifications, preserves checked rows, saves draft and posts in batch',async()=>{
  const {configure,scan,transfer,store}=await start();
  const first=file('folder00001','Đề.pdf'),one=file('folder00002','Bản A.pdf'),two=file('folder00002','Bản B.pdf');
  await transfer((await scan([first,one,two])).file);
  const {d,click,tick}=await driveEditor(configure);
  assert.equal(d.querySelectorAll('.fl-candidate').length,2);
  assert.match(d.textContent,/Nhiều bản đề/);
  assert.match(d.textContent,/Phát hiện lời giải/);
  click('Chọn bản sẵn sàng');
  assert.match(d.textContent,/Đăng đã chọn \(0\)/);
  function pick(){
    const box=[...d.querySelectorAll('.fl-candidate input')].find(x=>!x.disabled);
    box.checked=true;box.onchange();
  }
  const input=d.querySelector('.fl-candidate .fl-tag-line input');
  input.value='  Di   truyền ';input.oninput();input.onkeydown({key:'Enter',preventDefault(){}});
  input.value='DI TRUYỀN';input.oninput();d.querySelector('.fl-candidate .fl-tag-line button').click();
  assert.equal(d.querySelectorAll('.fl-candidate .fl-tag-pill').length,1);
  pick();click('Lưu nháp');await tick();
  assert.equal((await browse(store,null)).items.length,0);
  assert.match(d.textContent,/Đã lưu nháp/);
  assert.match(d.querySelector('.fl-candidate .fl-tag-pill').textContent,/Di truyền/);
  pick();click('Đăng đã chọn');await tick();
  assert.deepEqual(Array.from((await browse(store,null)).items[0].tags),['Di truyền']);
  assert.equal((await browse(store,null)).items.length,1);
});
