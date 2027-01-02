import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createHandler} from '../src/worker.mjs';

const folder={backup:'privateArchive001',playback:'classVideos002',watermark:true};
const user=(uid,role='student',classes=[])=>({id:uid,uid,username:uid,email:uid+'@example.com',fullName:uid,role,status:'approved',classIds:classes,classId:classes[0]||''});
const staff=user('owner','admin'),teacher=user('teacher','admin'),alice=user('alice','student',['a','b']),bob=user('bob','student',['b']);
const env={RELEASE_ENABLED:'true',BIOBLING_DRIVE_EMAIL:staff.email};
const video={id:'classvideo',type:'drive_video',classIds:['a'],title:'Bài giảng',url:'https://drive.google.com/file/d/sourcePrivateVideo/view'};
function setup(){
  const data={accounts:structuredClone({owner:staff,teacher,alice,bob}),catalog:{media:[],classes:[{id:'a',name:'Lớp 10'},{id:'b',name:'Lớp 11'}]}};
  const store={
    async get(path){return structuredClone(path.split('/').reduce((p,k)=>p?.[k],data)??null);},
    async put(path,value){const parts=path.split('/'),last=parts.pop();let p=data;for(const key of parts)p=p[key]??={};if(value===null)delete p[last];else p[last]=structuredClone(value);return value;},
    async patch(path,value){return this.put(path,{...await this.get(path),...value});},
    async putSilent(path,value){return this.put(path,value);},
    async transaction(path,fn){return this.put(path,await fn(await this.get(path)));},
    async request(path){return {value:await this.get(path),etag:'v'};}
  };
  const handler=createHandler({identityVerifier:async uid=>({uid,email:uid+'@example.com'}),storeFactory:()=>store});
  const call=async(path,body={},uid='owner')=>{
    const res=await handler(new Request('https://local.test/'+path,{method:'POST',headers:{Authorization:'Bearer '+uid},body:JSON.stringify(body)}),env);
    const result=await res.json();
    if(!res.ok)throw Object.assign(Error(result.error),{status:res.status});
    return result;
  };
  const token=crypto.randomUUID()+crypto.randomUUID();
  const bridge=(op,body={})=>call('drive/bridge',{op,owner:staff.email,...body},token);
  const connect=async()=>{const {code}=await call('drive/pair',folder);await bridge('connect',{code});return code;};
  const save=(rows,uid='teacher')=>call('catalog',{kind:'media',rows,etag:'v'},uid);
  return {data,store,call,token,bridge,connect,save};
}
const forbid=p=>assert.rejects(p,e=>e.status===403);
test('only the designated admin can pair, change folders or inspect status. One-time codes cannot be replayed',async()=>{
  const {call,bridge,connect,token}=setup();
  await forbid(call('drive/settings',{},'alice'));
  for(const op of ['drive/pair','drive/options','drive/retry','drive/unpair'])await forbid(call(op,folder,'teacher'));
  await assert.rejects(call('drive/pair',{...folder,backup:folder.playback}));
  const code=await connect();await forbid(bridge('connect',{code}));
  await forbid(bridge('poll',{owner:'teacher@example.com'}));
  await forbid(call('drive/bridge',{op:'poll',owner:staff.email},'x'.repeat(72)));
  const cfg=await call('drive/settings');
  assert(cfg.connected&&cfg.canSetup);assert.equal(cfg.folders.backup,folder.backup);
  assert(!JSON.stringify(cfg).includes(token));
  const other=await call('drive/settings',{},'teacher');
  assert(!other.canSetup&&other.connected);assert(!other.folders);
  await call('drive/options',{...folder,backup:'newPrivateArchive'});
  assert.equal((await call('drive/settings')).folders.backup,folder.backup);
  const {next}=await bridge('poll');await bridge('checked',{version:next.version});
  assert.equal((await call('drive/settings')).folders.backup,'newPrivateArchive');
});
test('managed videos hide the source and grant only verified approved students across assigned classes',async()=>{
  const {call,data,bridge,connect,save}=setup();
  data.accounts.ghost={...user('ghost','student',['a']),uid:''};
  data.accounts.pending={...user('pending','student',['a']),status:'pending'};
  await connect();await save([video]);
  const pending=await call('snapshot',{},'alice');
  assert(!JSON.stringify(pending).includes('sourcePrivateVideo'));assert.equal(pending.media[0].url,'');
  const {videos:[task]}=await bridge('poll');
  assert.deepEqual(task.to,[alice.email]);assert.equal(task.uploader,teacher.email);
  await bridge('synced',{...task,file:'newPlayVideo001',archive:'privateArchiveFile'});
  const result=await call('snapshot',{},'alice');
  assert.match(result.media[0].url,/newPlayVideo001/);
  assert(!JSON.stringify(result.media).includes('privateArchiveFile'));
  assert.deepEqual((await call('snapshot',{},'bob')).media,[]);
  await save([{...video,classIds:['a','b']}]);
  const [both]=(await bridge('poll')).videos;assert.deepEqual(both.to,[alice.email,bob.email]);
  await bridge('synced',{...both});await bridge('poll');
  await call('users',{users:[{...alice,classIds:['b'],classId:'b'}]});
  assert.deepEqual((await bridge('poll')).videos,[]);
  await call('users',{users:[{...alice,status:'suspended'}]});
  assert.deepEqual((await bridge('poll')).videos[0].to,[bob.email]);
  await save([]);const [remove]=(await bridge('poll')).videos;
  assert(remove.remove);assert.deepEqual(remove.to,[]);assert.equal(remove.file,'newPlayVideo001');
  await bridge('synced',remove);assert.deepEqual((await bridge('poll')).videos,[]);
});
test('existing videos only convert explicitly and changes do not leak private source links',async()=>{
  const {call,bridge,connect,save}=setup();
  await save([video]);await connect();await save([video]);
  assert.equal((await bridge('poll')).videos.length,0);
  await save([{...video,enableDrive:true}]);assert.equal((await bridge('poll')).videos.length,1);
  await assert.rejects(save([{...video,url:'https://example.com/file.mp4'}]));
  await forbid(call('drive/begin',{},'alice'));
});
test('original PDF from another teacher stays private, queues only after publish, and clears after a verified receipt',async()=>{
  const {call,bridge,connect,data}=setup();await connect();
  const input=Buffer.from('%PDF-1.4\n0123456789\n%%EOF'),digest=createHash('sha256').update(input).digest('hex');
  const {key}=await call('drive/begin',{kind:'pdf',title:'Original.pdf',size:input.length,digest},'teacher');
  const body={key,part:0,data:input.toString('base64')};
  await assert.rejects(call('drive/part',body));
  await call('drive/part',body,'teacher');
  assert.equal((await bridge('poll')).files.length,0);
  const publish={item:{id:'paper1',type:'drive_doc',allowDownload:false,title:'Tài liệu',url:'',classIds:['a']},pages:['/9j/'+btoa('original test image bytes here')],editing:false,driveTicket:key};
  const result=await call('documents/publish',publish,'teacher');assert(result.backupQueued);
  assert.equal((await bridge('poll')).files[0].digest,digest);
  assert.equal((await bridge('read',{key,part:0})).data,body.data);
  const student=JSON.stringify(await call('snapshot',{},'alice'));
  assert(!student.includes(body.data)&&!student.includes(key)&&!student.includes(folder.backup));
  await bridge('stored',{key,file:'receiptFile001'});
  assert(!data.driveChunks[key]);assert.equal((await call('drive/settings')).saved,1);
});
test('Google connector grants and revokes access on its own playback copy only',()=>{
  const files={},actions=[];
  const meta=(id,owner=staff.email)=>({id,owners:[{emailAddress:owner}],permissions:[{role:'owner'}],capabilities:{canShare:true,canCopy:true},mimeType:'application/vnd.google-apps.folder'});
  for(const id of [folder.backup,folder.playback])files[id]=meta(id);
  files.source={...meta('source',teacher.email),mimeType:'video/mp4',name:'Clip.mp4'};
  const Drive={Files:{get:id=>files[id],list:()=>({files:[]}),copy:(opts,id)=>{
    actions.push(['copy',id]);const file={...meta(opts.name),...opts,mimeType:'video/mp4'};files[file.id]=file;return file;
  }},Permissions:{create:(p,id,opts)=>{assert.equal(opts.sendNotificationEmail,false);actions.push(['grant',id,p.emailAddress]);files[id].permissions.push({...p,id:'readerId'});},remove:(id,key)=>actions.push(['remove',id,key])}};
  const src=readFileSync(new URL('../../drive-connector.gs',import.meta.url),'utf8').replace('__BB_PAIR__',JSON.stringify({owner:staff.email}));
  const ctx=vm.createContext({Drive});vm.runInContext(src,ctx);
  const job={key:crypto.randomUUID(),folder:folder.playback,title:'PlayCopy',source:'source',uploader:teacher.email,to:[alice.email]};
  ctx.syncVideo_(job,folder);assert.equal(files.PlayCopy.copyRequiresWriterPermission,true);
  ctx.syncVideo_({...job,remove:true},folder);
  assert.deepEqual(actions,[['copy','source'],['copy','Clip.mp4'],['grant','PlayCopy',alice.email],['remove','PlayCopy','readerId']]);
  files[folder.backup].permissions.push({type:'anyone',role:'reader'});
  assert.throws(()=>ctx.checkFolders_(folder));
  assert.throws(()=>ctx.syncVideo_({...job,file:'',archive:'',uploader:alice.email},folder));
});

test('Word from another instructor queues the original only when published and never places it inside the paper',async()=>{
  const {call,connect,bridge,data}=setup();await connect();
  const bytes=Buffer.from('PK\u0003\u0004\0private-instructor-original');
  const digest=createHash('sha256').update(bytes).digest('hex');
  const {key}=await call('drive/begin',{kind:'docx',title:'Bài tập.docx',digest,size:bytes.length},'teacher');
  const publish={creating:true,exam:{code:'WORD_15',title:'Bài 15',targetClassId:'a',targetClassIds:['a'],timeLimit:40,
    practiceOnly:false,isUnlimited:false,deadline:'',mcqKeys:{1:'A'},tfKeys:{},saKeys:{}},
    items:[{type:'mc',no:1,body:[{text:'Question'}],options:[...'ABCD'].map(letter=>({letter,body:[{text:letter}]}))}]};
  await assert.rejects(call('exam/word/save',publish,'teacher'));
  publish.driveTicket=key;
  await assert.rejects(call('exam/word/save',publish,'teacher'));
  await call('drive/part',{key,part:0,data:bytes.toString('base64')},'teacher');
  assert.equal((await bridge('poll')).files.length,0);
  await assert.rejects(call('exam/word/save',publish,'owner'));
  assert.equal((await call('exam/word/save',publish,'teacher')).backupQueued,true);
  const job=(await bridge('poll')).files[0];
  assert.equal(job.title,'Bài tập.docx');assert.equal(job.digest,digest);
  assert(!JSON.stringify(data.exams).includes(key));
  assert.equal((await bridge('read',{key,part:0})).data,bytes.toString('base64'));
  await bridge('stored',{key,error:'Drive full'});assert.equal((await bridge('poll')).files.length,0);
  await call('drive/retry');assert.equal((await bridge('poll')).files[0].key,key);
  await bridge('stored',{key,file:'docxReceipt01'});assert(!data.driveChunks[key]);
});

import {sourceId} from '../src/drive.mjs';
import {syncFolders,publicRows} from '../src/drive-import.mjs';

const rootID='folderClass01';
const topicID='folderSession21';
const link={action:'add',folder:rootID,classId:'a'};
const grouping={id:topicID,mime:'folder',name:'BUỔI 21 DI TRUYỀN'};
const handout={id:'wordFile0012',name:'Bai_7.doc',mime:'application/msword'};
const record={id:'videoFile012',name:'abc-defg-hij (2026-12-01 14:00 GMT+7)',mime:'video/mp4'};
const readFolder=async key=>key===rootID?{title:'Class',files:[grouping]}:{files:[handout,record]};

test('the folder owner alone configures one folder per class, independently of the backup connection',async()=>{
  const {call}=setup();
  await forbid(call('drive/source',link,'teacher'));await forbid(call('drive/source',link,'alice'));
  await assert.rejects(call('drive/source',{...link,privateFolder:true}));
  await assert.rejects(call('drive/source',{...link,classId:'all'}));
  await call('drive/source',link);
  await assert.rejects(call('drive/source',{...link,classId:'b'}));
  await assert.rejects(call('drive/source',{...link,folder:'differentClassFolder'}));
  await assert.rejects(call('drive/pair',{...folder,backup:rootID}));
  assert.equal((await call('drive/settings',{},'teacher')).sources,undefined);
  assert.equal((await call('drive/settings')).sources[0].folder,rootID);
});

test('direct class links use original files, match the same class and session, never duplicate or restore deletions',async()=>{
  const {store,call,data,connect,bridge}=setup();await connect();await call('drive/source',link);
  data.catalog.sessions=[{id:'sessionb',classId:'b',title:'Buổi 21'},{id:'sessiona',classId:'a',title:'Buoi 021: bài tập'}];
  const one=await syncFolders(store,sourceId,readFolder);
  assert.equal(one.added,2);assert.equal(one.newSessions,0);assert.equal(one.videos,1);assert.equal(one.documents,1);
  assert(data.catalog.media.every(m=>!m.driveKey&&m.sessionId==='sessiona'&&m.classSessionIds.a==='sessiona'));
  assert.deepEqual(data.catalog.media.map(m=>sourceId(m.url)),[handout.id,record.id]);
  assert.deepEqual((await bridge('poll')).videos,[]);
  assert.equal((await call('snapshot',{},'bob')).media.length,0);
  assert.equal((await call('snapshot',{},'alice')).media.length,2);
  const later=Date.now()+86_400_000;
  assert.equal(await syncFolders(store,sourceId,readFolder,Date.now()+400000),undefined);
  const two=await syncFolders(store,sourceId,readFolder,later);
  assert.equal(two.added,0);
  data.catalog.media.pop();
  const three=await syncFolders(store,sourceId,readFolder,later+86_400_000);
  assert.equal(three.added,0);assert.equal(data.catalog.media.length,1);
  const row=(await call('drive/settings')).sources[0];
  await call('drive/source',{...link,version:row.version,action:'remove'});
  assert.equal(await syncFolders(store,sourceId,readFolder,later+2*86_400_000),undefined);
  assert.equal(data.catalog.media.length,1);
});

test('new folders create sorted sessions, ambiguous numbers and unknown files stay unpublished',async()=>{
  const {store,call,data}=setup();
  await call('drive/source',link);
  const result=await syncFolders(store,sourceId,async key=>key===rootID?
    {files:[grouping,{...grouping,id:'sessionOther21'},{id:'sessionOther03',name:'BUỔI 3  HỌC OFFLINE _',mime:'folder'}]}:
    {files:[handout,{...record,id:'testUnknown001',mime:'application/zip'}]});
  assert.equal(result.added,1);assert.equal(result.documents,1);assert.equal(result.newSessions,1);
  assert.equal(data.catalog.sessions[0].title,'BUỔI 3  HỌC OFFLINE _');
  assert.equal(data.catalog.media[0].type,'drive_doc');assert(result.ignored>=2);
});
test('private scans must use the active paired connector and a current folder assignment',async()=>{
  const {call,bridge,data}=setup();
  const {code}=await call('drive/pair',folder);await bridge('connect',{code,reader:2});
  await call('drive/source',{...link,privateFolder:true});
  const {source}=await bridge('poll',{reader:2});
  const scan={...source,groups:[{title:grouping.name,id:topicID,files:[record,handout]}]};
  assert.equal((await bridge('scan',{...scan,version:'old'})).ignored,true);
  assert.equal((await bridge('scan',scan)).added,2);
  assert(data.catalog.media.every(m=>!m.driveKey));
  assert.equal((await bridge('poll',{reader:2})).source,undefined);
});
test('public listing uses Drive labels even for recordings with no extension and rejects partial pages',()=>{
  const html='<title>Tài liệu &amp; Video - Google Drive</title><table aria-rowcount="3">'+
    '<div data-id="firstfile001" data-tooltip="Meet recording Video"></div>'+
    '<div data-id="secondFile02" data-tooltip="Bài 1 Microsoft PowerPoint"></div>'+
    '<div data-id="session00001" data-tooltip="BUỔI 1 Shared folder"></div></table>';
  const parsed=publicRows(html);assert.equal(parsed.title,'Tài liệu & Video');
  assert.deepEqual(parsed.files.map(f=>f.mime),['video/mp4','application/vnd.ms-powerpoint','folder']);
  assert.throws(()=>publicRows(html.replace('rowcount="3"','rowcount="4"')));
  assert.throws(()=>publicRows('Login required'));
});

test('private scans can run without backup; only published links are shared and leavers lose access',async()=>{
  const {call,bridge,data}=setup();
  const {code}=await call('drive/pair',{foldersOnly:true});
  await bridge('connect',{code,reader:3});
  const settings=await call('drive/settings');assert.equal(settings.connected,false);assert(settings.accessReader);
  await forbid(call('drive/source',{...link,manageAccess:true,privateFolder:true},'teacher'));
  await call('drive/source',{...link,manageAccess:true,privateFolder:true,onlyNew:true});
  data.catalog.media=[{...video,url:'https://drive.google.com/open?id='+record.id}];
  data.accounts.blocked={...user('blocked','student',['a']),status:'suspended'};
  const scan=async()=>{
    const {source}=await bridge('poll',{reader:3});
    return bridge('scan',{...source,groups:[{id:topicID,title:grouping.name,files:[record,handout,
      {...handout,id:'answersFile1',name:'BioBling_De01_DapAn.docx',sub:'subFolder001'},
      {...handout,id:'solutions002',name:'Đáp án.pdf'}]}]});
  };
  assert.equal((await scan()).added,0);
  const {access,videos}=await bridge('poll',{reader:3});assert.deepEqual(videos,[]);
  assert.equal(access.length,1);assert.equal(access[0].file,record.id);assert.deepEqual(access[0].to,[alice.email]);
  const managed=[{id:'permission001',address:alice.email}];
  await bridge('access',{...access[0],managed});
  assert(!(await bridge('poll',{reader:3})).access);
  await call('users',{users:[{...alice,classId:'b',classIds:['b']}]});
  const revoke=(await bridge('poll',{reader:3})).access[0];
  assert.deepEqual(revoke.to,[]);assert.deepEqual(revoke.managed,managed);
  const {version}=(await call('drive/settings')).sources[0];
  await call('drive/source',{...link,version,action:'remove'});
  const end=(await bridge('poll',{reader:3})).access[0];
  assert(end.remove);await bridge('access',{...end,managed:[]});assert.equal(data.catalog.media.length,1);
});
test('existing links and protected documents stay intact; new files start after baseline',async()=>{
  const {call,data,bridge}=setup();const {code}=await call('drive/pair',{foldersOnly:true});
  await bridge('connect',{code,reader:3});
  await call('drive/source',{...link,manageAccess:true,privateFolder:true,onlyNew:true});
  data.catalog.media=[{...video,type:'drive_doc',url:'https://drive.google.com/file/d/'+handout.id+'/view',documentKey:'privateDoc'}];
  const group={title:grouping.name,id:topicID,files:[handout,record]};
  const scan=async()=>bridge('scan',{...(await bridge('poll',{reader:3})).source,groups:[group]});
  assert.equal((await scan()).added,0);
  assert(!(await bridge('poll',{reader:3})).access);
  await call('drive/source',{...link,version:(await call('drive/settings')).sources[0].version,action:'scan'});
  group.files.push({...record,id:'newFile012345'});
  assert.equal((await scan()).added,1);
  assert.deepEqual((await bridge('poll',{reader:3})).access.map(a=>a.file),['newFile012345']);
});
test('original Drive ACL retains manual grants and gives readers access only under the linked root',()=>{
  const actions=[],item={id:record.id,parents:[topicID],owners:[{emailAddress:staff.email}],capabilities:{canShare:true},
    permissions:[{role:'owner'},{id:'manualId',type:'user',role:'reader',emailAddress:'manual@example.com'}]};
  const Drive={Files:{get:id=>id===topicID?{parents:[rootID]}:item},Permissions:{
    create:(p,id,opt)=>{assert.equal(opt.sendNotificationEmail,false);assert.equal(p.role,'reader');actions.push(['add',p.emailAddress]);item.permissions.push({...p,id:'grant01'});return {id:'grant01'};},
    remove:(id,p)=>actions.push(['remove',p])}};
  const ctx=vm.createContext({Drive});
  vm.runInContext(readFileSync(new URL('../../drive-connector.gs',import.meta.url),'utf8').replace('__BB_PAIR__',JSON.stringify({owner:staff.email})),ctx);
  const job={file:record.id,root:rootID,parent:topicID,to:[alice.email,'manual@example.com'],managed:[]};
  ctx.syncReaders_(job);assert.equal(job.managed.length,1);
  ctx.syncReaders_({...job,to:[]});
  assert.deepEqual(actions,[['add',alice.email],['remove','grant01']]);
  assert.throws(()=>ctx.syncReaders_({...job,root:'unrelatedFolder'}));
});

test('additional super admin requires verified Google email and retains original owner protection',async()=>{
  const {dispatch}=await import('../src/worker.mjs');
  const {data,store}=setup(),config={...env,OWNER_UID:'owner',BIOBLING_SUPER_ADMIN_EMAIL:alice.email};
  const id={uid:alice.uid,email:alice.email,email_verified:true,firebase:{sign_in_provider:'google.com'}};
  const session=identity=>dispatch('/session',{},identity,config,store);
  assert(!(await session({...id,email_verified:false})).profile.superAdmin);
  await assert.rejects(session({...id,uid:bob.uid}),e=>e.status===403);
  assert(!(await session({...id,firebase:{sign_in_provider:'password'}})).profile.superAdmin);
  const master=(await session(id)).profile;assert.equal(master.role,'admin');assert(master.superAdmin);
  assert((await session({uid:'owner',email:staff.email})).profile.superAdmin);
  assert((await dispatch('/snapshot',{},id,config,store)).profile.superAdmin);
  await dispatch('/users',{users:[{...bob,role:'admin'}]},id,config,store);
  assert.equal(data.accounts.bob.role,'admin');
  await assert.rejects(dispatch('/users',{users:[{...staff,status:'suspended'}]},id,config,store));
  await assert.rejects(dispatch('/users',{users:[{...master,role:'student'}]},id,config,store));
  await assert.rejects(dispatch('/users',{users:[{...bob,role:'student'}]},{...id,email_verified:false},config,store));
});
test('whole-folder sync opts in explicitly, checks current approved roster, revokes on leaving, never exposes roster to other teachers',async()=>{
  const {call,data,bridge}=setup();
  const {code}=await call('drive/pair',{foldersOnly:true});await bridge('connect',{code,reader:4});
  const full={...link,folderAccess:true,privateFolder:true,manageAccess:true};
  await assert.rejects(call('drive/source',full));
  await call('drive/source',{...full,confirmFolder:true});
  data.accounts.ghost={...user('ghost','student',['a']),uid:''};
  data.accounts.blocked={...user('blocked','student',['a']),status:'suspended'};
  const {access:[job]}=await bridge('poll',{reader:4});
  assert(job.isFolder);assert.equal(job.file,rootID);assert.deepEqual(job.to,[alice.email]);
  await bridge('access',{...job,managed:[{id:'perm001',address:alice.email}],readers:job.to});
  const row=(await call('drive/settings')).sources[0];
  assert.deepEqual(row.roster,[alice.email]);assert.deepEqual(row.folderStatus.readers,[alice.email]);
  assert.equal((await call('drive/settings',{},'teacher')).sources,undefined);
  await call('users',{users:[{...alice,classId:'b',classIds:['b']},{...bob,classId:'a',classIds:['a']}]});
  const {access:[next]}=await bridge('poll',{reader:4});
  assert.deepEqual(next.to,[bob.email]);assert.equal(next.managed[0].address,alice.email);
  await call('drive/source',{...link,action:'secure',version:row.version});
  const {access:[drop]}=await bridge('poll',{reader:4});assert(drop.remove&&drop.isFolder);assert.deepEqual(drop.to,[]);
});
test('approved grade 10 binding is exact, never guessed for multiple classes, and never restored after removal',async()=>{
  const {driveBridge}=await import('../src/drive.mjs');
  const {call,data,store,bridge,token}=setup();
  const {code}=await call('drive/pair',{foldersOnly:true});await bridge('connect',{code,reader:4});
  const poll=()=>driveBridge({op:'poll',owner:staff.email,reader:4},token,{...env,BIOBLING_DRIVE_GRADE_TEN:rootID,BIOBLING_GRADE_TEN_FOLDER_ACCESS:rootID},store);
  data.catalog.classes.push({id:'c',name:'Lớp 10 khác'});assert(!(await poll()).access);
  data.catalog.classes.pop();
  const first=await poll();assert.equal(first.access[0].file,rootID);
  const row=(await call('drive/settings')).sources[0];
  assert(row.folderAccess&&row.baseline&&row.classId==='a');
  await call('drive/source',{...link,action:'remove',version:row.version});assert(!(await poll()).access);
});
test('Apps Script changes actual folder reader list and preserves manual shares',()=>{
  const permissions=[{id:'manual',type:'user',role:'reader',emailAddress:'manual@example.com'}];
  const Drive={Files:{get:file=>({id:file,mimeType:'application/vnd.google-apps.folder',owners:[{emailAddress:staff.email}],capabilities:{canShare:true}})},Permissions:{
    list:id=>({permissions}),create:(p,id,options)=>{assert.equal(id,rootID);assert.equal(options.sendNotificationEmail,false);permissions.push({...p,id:'created'});return {id:'created'};},
    remove:(id,permission)=>{assert.equal(permission,'created');permissions.pop();}
  }};
  const ctx=vm.createContext({Drive});
  vm.runInContext(readFileSync(new URL('../../drive-connector.gs',import.meta.url),'utf8').replace('__BB_PAIR__',JSON.stringify({owner:staff.email,options:{foldersOnly:true}})),ctx);
  const job={file:rootID,isFolder:true,to:[alice.email,'manual@example.com'],managed:[]};
  ctx.syncReaders_(job);assert.equal(job.readers.length,2);assert.equal(job.managed.length,1);
  ctx.syncReaders_({...job,to:[]});assert.equal(permissions.length,1);assert.equal(permissions[0].id,'manual');
});

test('only verified class members can request a check, never supply a viewer or inspect classmates',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const {driveAction}=await import('../src/drive.mjs');
  const {data,store,call,bridge}=setup();
  const {code}=await call('drive/pair',{foldersOnly:true});
  await bridge('connect',{code,reader:3});
  await call('drive/source',{...link,manageAccess:true,privateFolder:true});
  const {source}=await bridge('poll',{reader:3});
  await bridge('scan',{...source,groups:[{id:topicID,title:grouping.name,files:[handout]}]});
  const mediaId=data.catalog.media[0].id;
  const check=(u,extra={},identity={})=>driveAction('/drive/my-access',{mediaId,...extra},u,
    {uid:u.uid,email:u.email,email_verified:true,firebase:{sign_in_provider:'google.com'},...identity},env,store);
  await forbid(check(bob,{retry:true}));
  await forbid(check(alice,{}, {email:bob.email}));
  await forbid(check(alice,{}, {email_verified:false}));
  await forbid(check({...alice,status:'suspended'}));
  assert.equal((await check(alice)).status,'pending');
  const {access:[job]}=await bridge('poll',{reader:3});
  await bridge('access',{...job,managed:[{id:'test1',address:alice.email}]});
  // The check is a later user action, not the same millisecond as the bridge acknowledgement.
  now++;
  const result=await check(alice,{retry:true,address:bob.email,file:'arbitraryOtherFile'});
  assert.deepEqual(result,{status:'granted',checked:result.checked,scope:'file'});
  const {access:[retry]}=await bridge('poll',{reader:3});
  assert.deepEqual(retry.to,[alice.email]);assert.equal(retry.file,handout.id);
  await bridge('access',{...retry,managed:retry.managed});
  await check(alice,{retry:true});assert(!(await bridge('poll',{reader:3})).access);
  data.catalog.media[0].documentKey='protected';
  await forbid(check(alice));
});
test('old file grants remain until the folder confirms all approved Gmail addresses',async()=>{
  const {call,bridge,store,data}=setup();
  const {code}=await call('drive/pair',{foldersOnly:true});
  await bridge('connect',{code,reader:3});
  await call('drive/source',{...link,privateFolder:true,manageAccess:true});
  const {source}=await bridge('poll',{reader:3});
  await bridge('scan',{...source,groups:[{id:topicID,title:grouping.name,files:[record]}]});
  const {access:[job]}=await bridge('poll',{reader:3});
  await bridge('access',{...job,managed:[{id:'existing1',address:alice.email}]});
  await bridge('poll',{reader:4});
  await call('drive/source',{...link,action:'folder',confirmFolder:true,manageAccess:true,privateFolder:true,version:source.version});
  const first=await bridge('poll',{reader:4});
  assert(!first.access.some(j=>j.remove));
  const folderJob=first.access.find(j=>j.isFolder);
  await bridge('access',{...folderJob,readers:[],error:'Failed'});
  assert(!(await bridge('poll',{reader:4})).access?.some(j=>j.remove));
  await bridge('access',{...folderJob,readers:[alice.email]});
  const next=await bridge('poll',{reader:4});
  assert(next.access.some(j=>j.remove&&j.file===record.id));
  const {driveAction}=await import('../src/drive.mjs');
  const result=await driveAction('/drive/my-access',{mediaId:data.catalog.media[0].id},alice,
    {...alice,email_verified:true,firebase:{sign_in_provider:'google.com'}},env,store);
  assert.equal(result.status,'granted');assert.equal(result.scope,'folder');
});

test('Drive manager requires approved admin, exact handle and verified Google identity; owner remains the source',async()=>{
  const {driveAction,driveBridge}=await import('../src/drive.mjs');
  const {store,data,token,call}=setup();
  const config={...env,BIOBLING_DRIVE_MANAGER_EMAIL:teacher.email,BIOBLING_DRIVE_MANAGER_USERNAME:'@teacher'};
  const verified={uid:teacher.uid,email:teacher.email,email_verified:true,firebase:{sign_in_provider:'google.com'}};
  const run=(path,body={},profile=teacher,identity=verified)=>driveAction('/drive/'+path,body,profile,identity,config,store);
  const bridge=(op,body={})=>driveBridge({op,owner:staff.email,...body},token,config,store);
  assert.equal((await run('settings')).canSetup,true);
  assert.equal((await run('settings')).delegated,true);
  assert.equal((await run('settings')).owner,staff.email);
  for(const change of [{email_verified:false},{firebase:{}},{email:alice.email},{uid:alice.uid}])
    await forbid(run('pair',folder,teacher,{...verified,...change}));
  for(const change of [{role:'student'},{username:'different'},{status:'suspended'}])
    await forbid(run('pair',folder,{...teacher,...change}));
  const {code,owner}=await run('pair',folder);
  assert.equal(owner,staff.email);
  await bridge('connect',{code,reader:4});
  await bridge('poll',{reader:4});
  await run('retry');
  await run('options',folder);
  assert.equal((await call('drive/settings')).canSetup,true);
  assert.equal((await run('settings')).connected,true);
  await forbid(bridge('poll',{owner:teacher.email}));
  data.accounts.teacher.status='suspended';
  await forbid(bridge('poll',{reader:4}));
});

test('class PDFs and DOCX publish only protected pages after paired Drive conversion',async t=>{
  const {call,bridge,data}=setup();
  await bridge('connect',{code:(await call('drive/pair',{foldersOnly:true})).code,reader:4});
  await call('drive/source',{...link,privateFolder:true,manageAccess:true});
  const poll=()=>bridge('poll',{reader:4,classPages:true});
  const {source}=await poll();
  const files=[{id:'classPdf0001',name:'Lesson.pdf',mime:'application/pdf'},
    {id:'classWord001',name:'Tasks.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}];
  const scan=()=>bridge('scan',{...source,groups:[{id:topicID,title:grouping.name,files}]});
  await scan();
  assert.deepEqual(data.catalog.media,[]);
  const {classPages:jobs,access}=await poll();
  assert.equal(access,undefined);
  assert.deepEqual(jobs.map(j=>j.type),['pdf','docx']);
  assert.equal((await call('drive/settings')).sources[0].pageJobs,undefined);
  const image='/9j/'+'AAAA'.repeat(12);
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://biobling.id.vn/api/free-render');
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'manual');
    return new Response(image+'\nEND 1');
  });
  for(const j of jobs){
    const body={...j,file:j.id,pdf:btoa('%PDF-1.7 sample')};
    assert.ok((await bridge('classPage',{...body,classId:'b'})).ignored);
    assert.ok((await bridge('classPage',{...body,token:'wrong'})).ignored);
    assert.ok((await bridge('classPage',body)).ok);
    assert.ok((await bridge('classPage',body)).ignored);
    const {id,documentKey,allowDownload}=data.catalog.media.at(-1);
    assert.equal(allowDownload,false);
    const request={id,documentKey,page:1};
    assert.deepEqual(await call('documents/page',request,'alice'),{image});
    await forbid(call('documents/page',request,'bob'));
    await forbid(call('documents/download',request,'alice'));
  }
  await scan();
  assert.equal(data.catalog.media.length,2);
  assert.equal(data.catalog.sessions.length,1);
  assert.doesNotMatch(JSON.stringify(data.catalog),/drive.google.com|classPdf0001|classWord001/);
  assert.deepEqual((await poll()).classPages,[]);
  const {id,documentKey}=data.catalog.media[0];
  data.accounts.alice.classIds=['b'];data.accounts.alice.classId='b';
  await forbid(call('documents/page',{id,documentKey,page:1},'alice'));
});

test('Drive bridge sends only converted PDF and checks class ancestry again after export',()=>{
  const ctx={};
  vm.runInNewContext(readFileSync(new URL('../../drive-connector.gs',import.meta.url),'utf8').replace('__BB_PAIR__','{}'),ctx);
  const folder='application/vnd.google-apps.folder';
  const job={type:'docx',folder:rootID,parent:topicID,topic:grouping.name,id:'classWord001',name:'Tasks.docx'};
  const file={id:job.id,name:job.name,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',parents:[topicID]};
  ctx.meta_=id=>id===job.id?file:{id,mimeType:folder,name:job.topic,parents:[rootID]};
  let sent;
  ctx.callBB_=m=>sent=m;
  ctx.freePayload_=()=>({converted:'PDF',data:'WORD'});
  ctx.syncClassPage_(job,{});
  assert.equal(sent.pdf,'PDF');assert.equal(sent.data,undefined);
  ctx.freePayload_=()=>{file.parents=['different'];return {converted:'PDF'};};
  ctx.syncClassPage_(job,{});
  assert.ok(sent.error);assert.equal(sent.pdf,undefined);
});

test('legacy class link stays usable until successful conversion and keeps teacher metadata',async t=>{
  const {call,bridge,data}=setup();
  await bridge('connect',{code:(await call('drive/pair',{foldersOnly:true})).code,reader:4});
  await call('drive/source',{...link,privateFolder:true});
  const poll=()=>bridge('poll',{reader:4,classPages:true});
  const {source}=await poll();
  const pdf={id:'classPdf0001',name:'read.pdf',mime:'application/pdf'};
  const legacy={id:'original',type:'drive_doc',classId:'a',url:'https://drive.google.com/file/d/'+pdf.id+'/view',title:'Edited',note:'Read me'};
  data.catalog.media=[structuredClone(legacy)];
  data.drive.importHistory={c_a:{['f_'+pdf.id]:true}};
  const next=async()=>{
    await bridge('scan',{...source,groups:[{id:topicID,title:grouping.name,files:[pdf]}]});
    const [job]=(await poll()).classPages;
    return {...job,file:job.id};
  };
  await bridge('classPage',{...await next(),error:'Drive busy'});
  assert.deepEqual(data.catalog.media,[legacy]);
  t.mock.method(globalThis,'fetch',async()=>new Response('/9j/'+'AAAA'.repeat(12)+'\nEND 1'));
  await bridge('classPage',{...await next(),pdf:btoa('%PDF-1.7 sample')});
  const rows=(await call('snapshot',{},'alice')).media;
  assert.equal(rows.length,1);assert.equal(rows[0].id,legacy.id);
  assert.equal(rows[0].note,legacy.note);assert.equal(rows[0].title,legacy.title);
  assert.ok(rows[0].documentKey);assert.ok(!rows[0].url);
  assert.doesNotMatch(JSON.stringify(rows),/drive.google.com|classPdf0001/);
});
