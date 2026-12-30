import test from 'node:test';
import assert from 'node:assert/strict';
import {configureSource,dueSource,dueClassPages,finishClassPage,importClass} from '../src/drive-import.mjs';
import {configureFree,dueFree,processFree} from '../src/free-drive.mjs';
import {sourceId} from '../src/drive.mjs';
import {contentVersion} from '../src/conditional.mjs';

const minute=60_000;
const pdf=btoa('%PDF-1.7 sample');
const page='/9j/'+'AAAA'.repeat(12);
const folder='driveFolder01',version='v1',classId='a';
const file={id:'document001',name:'Lesson.pdf',mime:'application/pdf',type:'pdf'};
const source={folder,version,classId,privateFolder:true};
const cfg={hash:'paired',owner:'admin',freeReader:true,freeTree:true};
function fixture(){
  const data={catalog:{classes:[{id:classId}],media:[],sessions:[]},
    drive:{sources:{c_a:{...source}}}};
  const store={
    async get(k){return structuredClone(k.split('/').reduce((r,s)=>r?.[s],data)??null);},
    async request(k){return {value:await this.get(k),etag:'v'};},
    async put(k,v){
      const p=k.split('/'),s=p.pop(),obj=p.reduce((r,t)=>r[t]??={},data);
      return obj[s]=structuredClone(v);
    },
    async patch(root,values){for(const [k,v] of Object.entries(values))await this.put(root?root+'/'+k:k,v);},
    async transaction(k,fn){return this.put(k,await fn(await this.get(k)));}
  };
  const scan=async(now,files=[file])=>{
    await importClass(store,{...data.drive.sources.c_a,op:'scan',
      groups:[{id:'lessonFolder1',title:'Buổi 1',files}]},cfg,now,sourceId);
    return dueClassPages(store,now);
  };
  const finish=(job,now,render)=>finishClassPage(store,{...job,file:job.id,pdf},cfg,now,sourceId,render);
  return {data,store,scan,finish};
}

test('240 scheduled scans do not loop a failed file or starve a different PDF',async()=>{
  const {data,store,scan,finish}=fixture();
  const times=[];
  for(let i=0;i<240;i++){
    const now=i*6*minute;
    const jobs=await scan(now,[file,{...file,id:'document002',name:'Other.pdf'}]);
    for(const job of jobs)await finish(job,now,async()=>{
      if(job.id!==file.id)return [page];
      times.push(i);throw Error('broken');
    });
  }
  assert.deepEqual(times,[0,3,13]);
  assert.equal(data.catalog.media.length,1);
  assert.match(data.drive.sources.c_a.issues.join(' '),/3 lần/);
  await configureSource(store,{classId,version,action:'scan'});
  const [job]=await scan(1440*minute);
  assert.ok((await finish(job,1440*minute,async()=>[page])).ok);
  assert.equal(data.catalog.media.length,2);
  assert.deepEqual(await scan(1450*minute),[]);
});

test('a changed revision unlocks failed imports and an old job cannot replace it',async()=>{
  const {scan,finish}=fixture();
  const [first]=await scan(0,[{...file,rev:'v1'}]);
  await finish(first,0,async()=>{throw Error('bad');});
  assert.deepEqual(await scan(minute,[{...file,rev:'v1'}]),[]);
  const [second]=await scan(2*minute,[{...file,rev:'v2'}]);
  assert.equal(second.rev,'v2');
  assert.ok((await finish(first,2*minute,()=>assert.fail())).ignored);
  assert.ok((await finish(second,2*minute,async()=>[page])).ok);
});

test('concurrent deliveries cannot start a second conversion and success clears the guard',async()=>{
  const {store,scan,finish}=fixture();
  const [job]=await scan(0);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  let count=0;
  const render=async()=>{count++;started.resolve();await release.promise;return [page];};
  const first=finish(job,0,render);
  await started.promise;
  await assert.rejects(finish(job,1,render),{status:409});
  release.resolve();
  assert.ok((await first).ok);
  assert.equal(count,1);
  assert.equal(await store.get('drive/sources/c_a/renderAttempts/f_'+file.id),null);
});

test('a failure writing the catalog after rendering still consumes the attempt',async()=>{
  const {store,scan,finish}=fixture();
  const put=store.put.bind(store);
  store.put=async(k,v)=>{if(k==='catalog')throw Error('offline');return put(k,v);};
  const [job]=await scan(0);
  await assert.rejects(finish(job,0,async()=>[page]),/offline/);
  assert.deepEqual(await scan(6*minute),[]);
  assert.equal((await scan(16*minute)).length,1);
});

test('a catalog write without history is recovered without rendering again',async()=>{
  const {data,scan,finish}=fixture();
  const [job]=await scan(0);
  data.drive.sources.c_a.renderAttempts={f_document001:{count:1,after:10,rev:''}};
  data.catalog.media.push({id:'med_'+await contentVersion([classId,file.id]),documentKey:'already'});
  let calls=0;
  await finish(job,11,async()=>{calls++;return [page];});
  assert.equal(calls,0);
  assert.equal(data.drive.importHistory.c_a.f_document001,true);
});

test('flat library stops after three failed attempts, then accepts a new revision',async()=>{
  const {store}=fixture();
  const link={folder:'freeFolder001',version,group:'Chuyên Sinh'};
  await store.put('drive/freeSource',link);
  let count=0;
  const run=(now,b,render)=>processFree(store,{...link,...b},cfg,now,render);
  const scan=(now,rev)=>run(now,{op:'freeScan',files:[{...file,rev}]});
  const send={op:'freeFile',file:file.id,data:pdf};
  for(let i=0;i<240;i++){
    const now=i*6*minute;
    if(!(await scan(now,'v1')).file)continue;
    await assert.rejects(run(now,send,async()=>{count++;throw Error('invalid PDF');}),/invalid PDF/);
    await run(now,{op:'freeFail',error:'invalid PDF'});
  }
  assert.equal(count,3);
  const {source:status}=await configureFree(store,{action:'status'},cfg,'admin');
  assert.match(status.error,/3 lần/);
  assert.equal(status.renderAttempts,undefined);
  const now=1440*minute;
  assert.equal((await scan(now,'v2')).file.rev,'v2');
  await run(now,send,async()=>[page]);
  assert.equal((await scan(now,'v2')).file,null);
});

test('a duplicate tree job cannot render a second copy while the first one runs',async()=>{
  const {store}=fixture();
  const link={folder:'freeFolder001',version,tree:true,group:'Chuyên Sinh'};
  await store.put('drive/freeSource',link);
  const run=(b,render)=>processFree(store,{...link,...b},cfg,100,render);
  const {file:job}=await run({op:'freeTreeScan',files:[{...file,rev:'rev1',parent:link.folder,size:120}]});
  const body={...job,op:'freeTreeFile',file:job.id,data:pdf};
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  let calls=0;
  const render=async()=>{calls++;started.resolve();await release.promise;return [page];};
  const first=run(body,render);
  await started.promise;
  assert.deepEqual(await run(body,render),{file:null});
  release.resolve();
  assert.equal((await first).file,null);
  assert.equal(calls,1);
});

const day=1440*minute;
test('only one automatic class scan per 24 hours, with immediate manual scans and queued jobs',async()=>{
  const {store,scan}=fixture();
  const start=10*day;
  await scan(start);
  for(let i=1;i<1440;i++)assert.equal(await dueSource(store,start+i*minute),undefined);
  assert.equal((await dueClassPages(store,start+minute)).length,1);
  assert.equal((await dueSource(store,start+day)).classId,classId);
  await store.patch('drive/sources/c_a',{due:start+5*minute});
  assert.equal(await dueSource(store,start+20*minute),undefined);
  await configureSource(store,{action:'scan',classId,version});
  assert.equal((await dueSource(store,start+20*minute)).classId,classId);
});

test('public folders finish a multi-page scan and then wait a day',async()=>{
  const {store}=fixture();
  const start=10*day;
  await store.patch('drive/sources/c_a',{privateFolder:false});
  for(const cursor of [24,0]){
    const now=cursor?start:start+minute;
    await importClass(store,{folder,version,classId,groups:[],cursor},cfg,now,sourceId);
    if(cursor)assert.equal((await dueSource(store,now+minute,false)).folder,folder);
    else{
      assert.equal(await dueSource(store,now+day-1,false),undefined);
      assert.equal((await dueSource(store,now+day,false)).folder,folder);
    }
  }
});

test('a flat import, remaining files and a failure all respect the daily interval',async()=>{
  const {store}=fixture();
  const start=10*day,link={folder:'freeFolder001',version,group:'Chuyên Sinh'};
  await store.put('drive/freeSource',{...link,due:0});
  const run=(b,now=start)=>processFree(store,{...link,...b},cfg,now,async()=>[page]);
  const scan=await run({op:'freeScan',files:[file,{...file,id:'document002'}]});
  await run({op:'freeFile',file:scan.file.id,data:pdf});
  assert.equal(await dueFree(store,start+day-1,cfg,{}),undefined);
  assert.equal((await dueFree(store,start+day,cfg,{})).folder,link.folder);
  await run({op:'freeFail',error:'offline'},start+day);
  assert.equal(await dueFree(store,start+2*day-1,cfg,{}),undefined);
  await configureFree(store,{action:'scan',version},cfg,'admin');
  assert.equal((await dueFree(store,start+day+minute,cfg,{})).folder,link.folder);
});

test('subfolder scans do not repeat on errors and can still finish the current queue',async()=>{
  const {store}=fixture();
  const start=10*day,link={folder:'freeFolder001',version,tree:true,group:'Chuyên Sinh'};
  await store.put('drive/freeSource',{...link,due:0});
  const run=(b,now=start)=>processFree(store,{...link,...b},cfg,now,async()=>[page]);
  const due=now=>dueFree(store,now,cfg,{},true);
  await run({op:'freeTreeStart'});
  assert.equal(await due(start+5*minute),undefined);
  await run({op:'freeTreeFail',error:'offline'});
  assert.equal(await due(start+day-1),undefined);
  assert.equal((await due(start+day)).folder,link.folder);
  const {file:job}=await run({op:'freeTreeScan',files:[{...file,rev:'rev1',parent:link.folder,size:120}]},start+day);
  assert.equal((await due(start+day+minute)).file.id,job.id);
  await run({...job,op:'freeTreeFile',file:job.id,data:pdf},start+day+minute);
  assert.equal(await due(start+2*day-1),undefined);
  assert.equal((await due(start+2*day)).folder,link.folder);
});
