import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatch} from '../src/worker.mjs';
import {importSource,exportUrl} from '../src/documents.mjs';

const jpg='/9j/'+btoa('image-preview-page-for-tests-1');
const row={type:'drive_doc',id:'bio',title:'Bài học',classIds:['a'],sessionId:'s',allowDownload:false,url:'https://docs.google.com/document/d/my_source/edit'};
function setup(){
  const accounts=['admin','inside','outside','pending'].map(uid=>({uid,id:uid,username:uid,
    status:uid==='pending'?'pending':'approved',role:uid==='admin'?'admin':'student',classIds:[uid==='outside'?'b':'a']}));
  const db={accounts,catalog:{media:[]}};
  const store={
    async get(path){return structuredClone(path.split('/').reduce((p,k)=>p?.[k],db)??null);},
    async request(path){return {value:await this.get(path),etag:'current'};},
    async put(path,value){const parts=path.split('/'),last=parts.pop();let p=db;for(const key of parts)p=p[key]??={};p[last]=structuredClone(value);}
  };
  const call=(path,body={},uid='admin')=>dispatch('/'+path,body,{uid},{},store);
  const add=async()=>({id:row.id,page:1,documentKey:(await call('documents/publish',{item:row,pages:[jpg,jpg],editing:false})).documentKey});
  const edit=(item,extra={})=>call('documents/publish',{item,editing:true,expectedKey:db.catalog.media[0].documentKey,expectedUpdatedAt:db.catalog.media[0].updatedAt,...extra});
  return {db,store,call,add,edit};
}
const denied=p=>assert.rejects(p,e=>e.status===403);
test('a protected document never gives the source or image data to students in either snapshot',async()=>{
  const {call,add}=setup();await add();
  for(const path of ['bootstrap','snapshot']){
    const student=await call(path,{delta:true},'inside');
    assert.equal(student.media[0].allowDownload,false);
    assert.equal(student.media[0].pageCount,2);
    assert(!JSON.stringify(student).includes('my_source'));assert(!JSON.stringify(student).includes(jpg));
    assert.deepEqual((await call(path,{},'outside')).media,[]);
    assert.equal((await call(path)).media[0].url,row.url);
  }
});
test('each page needs a current version, class and active account, and a valid page number',async()=>{
  const {call,db,add}=setup(),ref=await add();
  assert.deepEqual(await call('documents/page',ref,'inside'),{image:jpg});
  for(const uid of ['outside','pending'])await denied(call('documents/page',ref,uid));
  await denied(call('documents/page',{...ref,documentKey:'earlier'},'inside'));
  for(const page of [0,-1,1.1,3,'1'])await assert.rejects(call('documents/page',{...ref,page},'inside'),e=>e.status===400);
  db.accounts[1].classIds=[];
  await denied(call('documents/page',ref,'inside'));
});
test('download is opt-in and can be revoked without uploading again',async()=>{
  const {add,call,edit}=setup(),ref=await add();
  await denied(call('documents/download',{...ref,allowDownload:true},'inside'));
  await edit({...row,allowDownload:true});
  assert.deepEqual(await call('documents/download',ref,'inside'),{pages:[jpg,jpg]});
  await denied(call('documents/download',ref,'outside'));
  await edit(row);await denied(call('documents/download',ref,'inside'));
});
test('only instructors can import or publish, and the classic editor cannot change protected fields',async()=>{
  const {call,add,db}=setup();
  for(const path of ['documents/publish','documents/source','catalog/read'])await denied(call(path,{item:row},'inside'));
  await add();
  const current=db.catalog.media[0];
  for(const change of [{allowDownload:true},{documentKey:'other'},{url:'https://example.org/test'}]){
    await assert.rejects(call('catalog',{kind:'media',etag:'current',rows:[{...current,...change}]}),e=>e.status===409);
  }
  await assert.rejects(call('documents/publish',{item:row,editing:true,expectedUpdatedAt:'old',expectedKey:current.documentKey}),e=>e.status===409);
});
test('replacement invalidates the old pages, deletion clears storage, legacy links still work',async()=>{
  const {add,call,edit,db}=setup(),old=await add();
  const {documentKey}=await edit(row,{pages:[jpg]});
  await denied(call('documents/page',old,'inside'));assert.equal(db.documentPages[old.documentKey],null);
  const {allowDownload,...legacy}=row;
  await call('catalog',{kind:'media',etag:'current',rows:[{...legacy,id:'legacy'}]});
  assert.equal(db.documentPages[documentKey],null);
  assert.equal((await call('snapshot',{},'inside')).media[0].url,row.url);
});
test('a failed import leaves the previous version readable',async()=>{
  const {edit,store,call,add}=setup(),ref=await add();
  await assert.rejects(edit(row,{pages:['invalid']}),e=>e.status===400);
  const put=store.put.bind(store);
  store.put=(path,data)=>{if(path==='catalog/media')throw Object.assign(Error(),{status:409});return put(path,data);};
  await assert.rejects(edit(row,{pages:[jpg]}),e=>e.status===409);
  assert.equal((await call('documents/page',ref,'inside')).image,jpg);
});
test('Google imports use a fixed export destination and accept PDF content only',async()=>{
  assert.equal(exportUrl(row.url).pathname,'/document/d/my_source/export');
  assert.equal(exportUrl('https://docs.google.com/presentation/d/slide_id/edit#slide=id.p').pathname,'/presentation/d/slide_id/export/pdf');
  assert.equal(exportUrl('https://drive.google.com/file/d/file_id/view').searchParams.get('id'),'file_id');
  assert.throws(()=>exportUrl('https://example.org/file/d/file_id/view'));
  await assert.rejects(importSource(row.url,async()=>new Response('not a PDF')));
  await assert.rejects(importSource(row.url,async()=>Response.redirect('https://example.org/')));
  const pdf='%PDF-1.4\n'+'a'.repeat(30002);
  const result=await importSource(row.url,async()=>new Response(new ReadableStream({start(c){
    for(const part of [pdf.slice(0,2),pdf.slice(2,5),pdf.slice(5)])c.enqueue(new TextEncoder().encode(part));c.close();
  }})));
  assert.equal(atob(result.pdf),pdf);
});
test('reader checks the single authenticated account and catalog concurrently before fetching an image',async()=>{
  const {db,store,call,add}=setup(),ref=await add();
  db.accounts=Object.fromEntries(db.accounts.map(row=>[row.id,row]));
  const reads=[],get=store.get.bind(store);
  let resume;const wait=new Promise(r=>{resume=r;});
  store.get=async path=>{reads.push(path);if(path==='accounts/inside')await wait;return get(path);};
  const reading=call('documents/page',{...ref,readerId:'inside'},'inside');
  await Promise.resolve();
  assert.deepEqual(reads,['accounts/inside','catalog/media']);
  resume();
  assert.equal((await reading).image,jpg);
  assert.equal(reads[2],'documentPages/'+ref.documentKey+'/p1');
  assert.equal(reads.length,3);
});
test('a reader hint cannot change accounts or grant access to cached content',async()=>{
  const {db,store,call,add}=setup(),ref=await add();
  db.accounts=Object.fromEntries(db.accounts.map(row=>[row.id,row]));
  store.env={FIREBASE_DATABASE:'test-fast-'+ref.documentKey};
  const get=store.get.bind(store);let images=0;
  store.get=path=>{if(path.startsWith('documentPages/'))images++;return get(path);};
  const body={...ref,readerId:'inside'};
  assert.equal((await call('documents/page',body,'inside')).image,jpg);
  assert.equal((await call('documents/page',body,'inside')).image,jpg);
  assert.equal(images,1);
  for(const readerId of ['admin','inside','../admin'])await denied(call('documents/page',{...ref,readerId},'outside'));
  await denied(call('documents/download',{...ref,readerId:'admin'},'inside'));
  db.accounts.inside.status='pending';await denied(call('documents/page',body,'inside'));
  db.accounts.inside.status='approved';db.accounts.inside.classIds=[];await denied(call('documents/page',body,'inside'));
  db.accounts.inside.classIds=['a'];db.catalog.media=[];await denied(call('documents/page',body,'inside'));
  assert.equal(images,1);
});
