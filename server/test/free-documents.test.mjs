import test from 'node:test';
import {createHandler} from '../src/worker.mjs';
import assert from 'node:assert/strict';
import {browse,freeAction,fileTitle} from '../src/free-library.mjs';
import {configureFree,processFree,dueFree,claimRender} from '../src/free-drive.mjs';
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

test('private originals, public cover, no barem or metadata required, revocable pages',async()=>{
  const {store,call}=setup();
  await assert.rejects(call('upload',pdf,member),{status:403});
  await assert.rejects(call('upload',{...docx,data:pdf.data}));
  await assert.rejects(call('save',form));
  const {ref}=await call('upload',pdf);
  await assert.rejects(call('save',{...form,mainRef:ref},{...owner,uid:'other'}),{status:409});
  const {code}=await call('save',{...form,mainRef:ref,cover:true});
  const [card]=(await browse(store,null)).items;
  assert.equal(card.hasRubric,false);assert.equal(card.description,'');assert.equal(card.main.type,'pdf');
  assert.doesNotMatch(JSON.stringify(card),/documentKey|name|year|schoolYear|private|JVBER/);
  assert.equal((await browse(store,code)).image,'data:image/jpeg;base64,'+page);
  const q={code,part:'pdf'};
  const result=await call('read',q,member);assert.equal(result.pageCount,2);
  q.documentKey=result.documentKey;
  assert.equal((await call('page',{...q,page:1},member)).image,page);
  await assert.rejects(call('page',{...q,page:3},member));
  await assert.rejects(call('resource',q,member),{status:403});
  const [item]=(await call('manage')).items;
  await call('state',{...item,action:'hide'});
  await assert.rejects(call('page',{...q,page:1},member),{status:403});
  await assert.rejects(call('save',{...form,...item}),{status:409});
  await assert.rejects(browse(store,code),{status:404});
});
test('Word, optional answer, explicit download, removal and new version checks',async()=>{
  const {call}=setup();
  const mainRef=(await call('upload',docx)).ref,answerRef=(await call('upload',pdf)).ref;
  await assert.rejects(call('save',{...form,mainRef,cover:true}));
  const {code}=await call('save',{...form,mainRef,answerRef});
  const ref={code,part:'rubric'};
  Object.assign(ref,await call('read',ref,member));
  await assert.rejects(call('resource',ref,member),{status:403});
  const edit=async extra=>call('save',{...form,...(await call('manage')).items[0],...extra});
  await edit({allowDownload:true});
  assert.equal((await call('resource',ref,member)).data,pdf.data);
  const key=(await call('read',{code,part:'pdf'},member)).documentKey;
  assert.equal((await call('resource',{code,part:'pdf',documentKey:key},member)).data,docx.data);
  await edit({removeAnswer:true,allowDownload:false,mainRef:(await call('upload',pdf)).ref});
  await assert.rejects(call('page',{...ref,page:1},member));
  await assert.rejects(call('page',{code,part:'pdf',documentKey:key,page:1},member));
});
test('Drive requires dedicated folder, skips named keys, deduplicates files and imports drafts',async()=>{
  const {store}=setup();
  const cfg={hash:'valid',owner:'owner',freeReader:true,folders:{backup:'backup00001'}};
  const configure=b=>configureFree(store,b,cfg,cfg.owner);
  const preset={action:'save',folder:'private00001',tags:[' Tế bào ','tế bào'],group:form.group,published:false,allowDownload:false};
  await store.put('drive/sources/c_1',{folder:'classroom01'});
  for(const folder of ['classroom01','backup00001'])await assert.rejects(configure({...preset,folder}));
  await configure(preset);
  const src=await dueFree(store,1);
  const run=b=>processFree(store,{...src,...b},cfg,100,async(_,bytes)=>{assert.equal(bytes,pdf.data);return [page];});
  const f={id:'drivefile0001',type:'docx',name:'Sinh_học--2026-2027.docx'};
  const scan={op:'freeScan',files:[{...f,id:'drivefile0002',name:'Đáp_án.docx'},f]};
  assert.deepEqual((await run(scan)).file,f);
  await run({op:'freeFile',file:f.id,data:docx.data,converted:pdf.data});
  assert.equal((await run(scan)).file,null);
  assert.equal((await browse(store,null)).items.length,0);
  const rows=Object.values(await store.get('freeLibrary'));assert.equal(rows.length,1);
  assert.deepEqual(rows[0].tags,['Tế bào']);assert.equal(rows[0].title,'Sinh học 2026-2027');assert.equal(rows[0].allowDownload,false);
  await configure({action:'scan',version:src.version});
  await assert.rejects(run(scan),{status:409});
  assert.equal(fileTitle('Sinh__học - Đề.pdf'),'Sinh học Đề');
});
test('renderer jobs expire and cannot be replayed',async()=>{
  const {store}=setup(),token=crypto.randomUUID();
  await store.put('freeRender/'+token,{until:Date.now()+10000,pdf:pdf.data});
  assert.equal((await claimRender(store,token)).pdf,pdf.data);
  await assert.rejects(claimRender(store,token),{status:410});
  await store.put('freeRender/'+token,{until:1,pdf:pdf.data});
  await assert.rejects(claimRender(store,token),{status:410});
  await assert.rejects(claimRender(store,'../accounts'),{status:401});
});
test('admin editor defaults, automatic title, hand edits, draft and independent Drive settings',async()=>{
  const {document}=parseHTML('<html><body><div><strong id="bbJoinTitle"></strong><p></p></div><div id="authOverlay"><button class="bb-open" hidden></button><main id="bbGuestLibrary" hidden></main></div><section id="free_library" class="page"></section><button id="bbFreeStart"></button></body></html>');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const calls=[];
  const location={pathname:'/',search:'',hash:''};
  const ctx={document,window:{location,history:{pushState(_,__,url){location.hash=new URL(url,'https://example.org').hash;},replaceState(...args){this.pushState(...args);}},addEventListener(event,fn){this[event]=fn;}},
    navigateTo:id=>ctx.window.FreeLibrary.page(id),URL,AbortController,currentUser:owner,studentSubmissions:[],setInterval:()=>1,clearInterval:()=>{},
    fetch:async()=>({json:()=>({freeLibrary:true,freeDocuments:true})}),
    DocumentReader:{render:async()=>[page]},BioBling:{browseFree:async()=>({items:[]}),call:async(p,b)=>{
      calls.push([p,b]);return p==='/drive/free'?{ready:true,connected:true}:{items:[]};
    }}};
  vm.runInNewContext(readFileSync(new URL('../../free-library.js',import.meta.url),'utf8'),ctx);
  const d=document.querySelector('dialog');
  d.showModal=()=>{d.open=true;};d.close=()=>{d.open=false;};
  const click=t=>[...(d.open?d:document.querySelector('#free_library')).querySelectorAll('button')].find(b=>b.textContent.includes(t)).click();
  await tick();document.querySelector('.bb-open').click();await tick();click('Quản lý kho');await tick();click('Thêm tài liệu');
  assert.doesNotMatch(d.textContent,/Năm học/);
  const [only,cover,publish]=d.querySelectorAll('.fl-access .fl-switch input');
  assert.ok(only.checked);assert.ok(!publish.checked);assert.ok(cover.parentElement.hidden);
  const title=d.querySelector('[name=title]');
  const drop=async (name,index=0)=>{
    d.querySelectorAll('.fl-zone')[index].ondrop({preventDefault(){},dataTransfer:{files:[{name,size:260,arrayBuffer:async()=>new ArrayBuffer(1)}]}});
    await tick();
  };
  const selected=()=>d.querySelector('.fl-chips [aria-pressed="true"]').textContent;
  await drop('HSG_Tinh_lop_11.pdf');assert.equal(selected(),'HSG Tỉnh THPT');
  await drop('HSG tỉnh THCS.pdf');assert.equal(selected(),'HSG Tỉnh THCS');
  title.value='Đề HSG tỉnh lớp 12';title.oninput();assert.equal(selected(),'HSG Tỉnh THPT');
  click('HSG Tỉnh THCS');
  title.value='HSG tỉnh THPT';title.oninput();assert.equal(selected(),'HSG Tỉnh THCS');
  title.value='';title.oninput();
  await drop('Sinh_học--mới.pdf');assert.equal(title.value,'Sinh học mới');assert.equal(cover.parentElement.hidden,false);
  title.value='Tên tự đặt';title.oninput();await drop('Khác.pdf');assert.equal(title.value,'Tên tự đặt');
  click('Google Drive');await tick();
  const folder=d.querySelector('.fl-stack input[placeholder*="drive.google"]');
  folder.value='https://drive.google.com/drive/folders/abcdefghijk?usp=sharing';
  await d.querySelector('form').onsubmit({preventDefault(){}});
  const saved=calls.find(c=>c[1]?.action==='save')[1];
  assert.equal(saved.folder,'abcdefghijk');assert.equal(saved.published,false);assert.equal(saved.allowDownload,false);
  click('Tải từ máy tính');assert.equal(title.value,'Tên tự đặt');
  await drop('DapAn.pdf',1);
  ctx.FileReader=class{readAsDataURL(){this.result='data:application/pdf;base64,JVBERi0=';this.onload();}};
  const staged=[];let savedFile;
  ctx.BioBling.call=async(path,data)=>{
    if(path==='/free/upload')return new Promise((resolve,reject)=>staged.push({data,resolve,reject}));
    if(path==='/free/save')savedFile=data;
    return {items:[]};
  };
  const submit=()=>d.querySelector('form').onsubmit({preventDefault(){}});
  const first=submit();await tick();
  assert.equal(staged.length,2);
  staged[0].resolve({ref:'main'});staged[1].reject(Error('offline'));await first;
  assert.ok(d.open);assert.equal(savedFile,undefined);
  const retry=submit();await tick();
  assert.equal(staged.length,3);assert.equal(staged[2].data.name,'DapAn.pdf');
  staged[2].resolve({ref:'answer'});await retry;
  assert.equal(savedFile.mainRef,'main');assert.equal(savedFile.answerRef,'answer');
});

test('free reader shares metadata on intent then click and cancels it when leaving',async()=>{
  const {document}=parseHTML('<html><body><div><strong id="bbJoinTitle"></strong><p></p></div><div id="authOverlay"><button class="bb-open" hidden></button><main id="bbGuestLibrary" hidden></main></div><section id="free_library" class="page"></section><button id="bbFreeStart"></button></body></html>');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const requests=[],opened=[],items=[{code:'one',title:'Bài 1',main:{type:'pdf'}}];
  const location={pathname:'/',search:'',hash:''};
  const ctx={document,window:{location,history:{pushState(_,__,url){location.hash=new URL(url,'https://example.org').hash;},replaceState(...args){this.pushState(...args);}},addEventListener(event,fn){this[event]=fn;}},
    navigateTo:id=>ctx.window.FreeLibrary.page(id),URL,AbortController,currentUser:owner,studentSubmissions:[],
    navigator:{connection:{saveData:false}},fetch:async()=>({json:()=>({freeLibrary:true})}),
    DocumentReader:{open:(item,options)=>opened.push({item,options})},
    BioBling:{browseFree:async()=>({items}),call:(path,body,{signal})=>new Promise(resolve=>requests.push({path,body,signal,resolve}))}};
  vm.runInNewContext(readFileSync(new URL('../../free-library.js',import.meta.url),'utf8'),ctx);
  await tick();document.querySelector('.bb-open').click();await tick();
  const find=s=>document.querySelector('#free_library '+s);
  find('.fl-link').click();
  const button=find('.fl-detail button');
  button.onpointerenter();button.onfocus();button.click();
  assert.equal(requests.length,1);assert.equal(requests[0].path,'/free/read');
  requests[0].resolve({documentKey:'one',pageCount:2});await tick();
  assert.equal(opened.length,1);
  opened[0].options.back();
  ctx.navigator.connection.saveData=true;find('.fl-detail button').onpointerenter();
  assert.equal(requests.length,1);
  ctx.navigator.connection.saveData=false;find('.fl-detail button').onpointerenter();
  find('.fl-back').click();assert.ok(requests[1].signal.aborted);
  requests[1].resolve({documentKey:'old'});await tick();
  assert.equal(opened.length,1);
});

test('free pages require an approved member and return inline, uncached images only',async()=>{
  const {store,call}=setup();
  await store.put('accounts',{member:{...member,id:4},pending:{...member,uid:'pending',id:5,status:'pending'}});
  const {ref}=await call('upload',docx);
  const {code}=await call('save',{...form,mainRef:ref});
  const handler=createHandler({storeFactory:()=>store,identityVerifier:async uid=>({uid})});
  const post=(path,body,uid='student')=>handler(new Request('https://test.invalid/free/'+path,{
    method:'POST',headers:uid?{Authorization:'Bearer '+uid}:{},body:JSON.stringify(body)
  }),{RELEASE_ENABLED:'true'});
  const q={code,part:'pdf'};
  const info=await (await post('read',q)).json();
  assert.ok(info.documentKey);assert.equal(info.allowDownload,false);
  assert.doesNotMatch(JSON.stringify(info),/https?:|\.docx|\.pdf|UEsDB/);
  const body={...q,documentKey:info.documentKey,page:1};
  const res=await post('page',body);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('content-disposition'),'inline');
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await res.json(),{image:page});
  assert.equal((await post('page',body,'pending')).status,403);
  assert.equal((await post('page',body,'')).status,401);
  assert.equal((await post('resource',body)).status,403);
});
