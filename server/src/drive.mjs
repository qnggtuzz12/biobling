import {configureFree,processFree,dueFree} from './free-drive.mjs';
import {admin,assigned,canAccess,classesOf,HttpError,id,list,object,requireAdmin,requireValue,text} from './domain.mjs';
import {configureSource,dueSource,importClass,dueClassPages,finishClassPage} from './drive-import.mjs';
import {contentVersion} from './conditional.mjs';

const email=x=>String(x||'').trim().toLowerCase();
const ownerAddress=env=>email(env.BIOBLING_DRIVE_EMAIL);
const uidKey=()=>crypto.randomUUID();
const secret=()=>uidKey()+uidKey();
const invalid='Không có quyền kết nối Google Drive.';
const uuid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
const fileId=x=>{requireValue(typeof x==='string'&&/^[\w-]{10,180}$/.test(x),'Mã tệp Drive không hợp lệ.');return x;};
const validEmail=x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const handle=value=>email(value).replace(/^@/,'');
function driveManager(user,env){
  const address=email(env.BIOBLING_DRIVE_MANAGER_EMAIL),name=handle(env.BIOBLING_DRIVE_MANAGER_USERNAME);
  return !!address&&!!name&&!!user?.uid&&admin(user)&&email(user.email)===address&&handle(user.username)===name;
}
export const driveOwner=(user,identity,env)=>admin(user)&&!!ownerAddress(env)&&!!identity?.uid&&user.uid===identity.uid&&
  email(identity.email)===email(user.email)&&(email(user.email)===ownerAddress(env)||
    (identity.email_verified===true&&identity.firebase?.sign_in_provider==='google.com'&&driveManager(user,env)));
const cfgPath='drive/setup';
const jobsPath='drive/jobs';
const ledgerPath='drive/videos';
const chunkSize=3*1024*1024;
const cleanName=value=>text(value,280,true).replace(/[\x00-\x1f/\\]/g,'_');
export function sourceId(value){
  let url;try{url=new URL(value);}catch{return '';}
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['drive.google.com','docs.google.com'].includes(url.hostname))return '';
  const key=url.pathname.match(/\/d\/([\w-]{10,180})(?:\/|$)/)?.[1]||url.searchParams.get('id');
  return /^[\w-]{10,180}$/.test(key||'')?key:'';
}
function folders(input){
  const backup=fileId(input.backup),playback=fileId(input.playback);
  requireValue(backup!==playback,'Chọn hai thư mục khác nhau để tách bản sao lưu khỏi video phát cho lớp.');
  return {backup,playback,watermark:input.watermark!==false};
}
export async function markDrive(store){
  await store.put('drive/change',uidKey());
}
async function status(store,env,user,identity){
  const cfg=await store.get(cfgPath)||{};
  const canSetup=driveOwner(user,identity,env);
  const connected=!!cfg.folders&&!!cfg.hash&&cfg.owner===ownerAddress(env);
  const base={canSetup,connected,contact:connected?cfg.owner:'',lastSeen:cfg.lastSeen||0};
  if(!canSetup)return base;
  const [jobs,videos,sources,grants]=await Promise.all([store.get(jobsPath),store.get(ledgerPath),store.get('drive/sources'),store.get('drive/accessState')]);
  const [accounts,classes]=await Promise.all([store.get('accounts'),store.get('catalog/classes')]);
  const failed=[...list(jobs),...list(videos),...list(grants)].filter(x=>x.error);
  return {...base,classPages:true,classPageReader:!!cfg.classPageReader,delegated:email(user.email)!==ownerAddress(env),owner:ownerAddress(env),folders:cfg.folders||null,waiting:!!cfg.next,
    sources:list(sources).map(s=>sourceOverview(s,grants,accounts,classes)),folderAcl:cfg.folderAcl===true&&cfg.owner===ownerAddress(env),accessReader:!!cfg.accessReader&&cfg.owner===ownerAddress(env),linked:!!cfg.hash&&cfg.owner===ownerAddress(env),
    accessFiles:list(grants).filter(v=>!v.isFolder&&!v.error&&v.active).length,folderReader:cfg.folderReader===true,sourceHint:env.BIOBLING_DRIVE_SOURCE||'',gradeTenHint:env.BIOBLING_DRIVE_GRADE_TEN||'',
    error:cfg.error||'',saved:cfg.saved||0,pending:list(jobs).filter(x=>x.ready).length,
    videos:list(videos).filter(v=>v.file).length,problems:failed.slice(0,12).map(v=>({title:v.title,error:v.error}))};
}
// Return only the current student's own grant. The catalog, source index and
// verified Google identity determine the file, class and address on the server.
async function myAccess(body,user,identity,env,store){
  const address=email(identity.email);
  requireValue(user.status==='approved'&&user.role==='student'&&user.uid===identity.uid&&
    identity.email_verified===true&&identity.firebase?.sign_in_provider==='google.com'&&
    validEmail(address)&&email(user.email)===address,invalid,403);
  const key=id(body.mediaId);
  const [catalog,cfg,sources]=await Promise.all(['catalog','drive/setup','drive/sources'].map(p=>store.get(p)));
  const item=list(catalog?.media).find(x=>String(x.id)===key);
  requireValue(item&&canAccess(user,item)&&['drive_doc','drive_video'].includes(item.type)&&
    !item.documentKey&&!item.driveKey,invalid,403);
  const file=sourceId(item.url);
  if(!file)return {status:'external'};
  const targets=assigned(item),mine=classesOf(user);
  const rows=list(sources).filter(s=>s.privateFolder&&s.manageAccess&&mine.includes(s.classId)&&
    (targets.includes('all')||targets.includes(s.classId))&&list(catalog.classes).some(c=>String(c.id)===s.classId));
  for(const row of rows){
    const index=await store.get('drive/sourceFiles/c_'+id(row.classId));
    if(index?.folder!==row.folder||!list(index.links).some(l=>l.file===file))continue;
    const scope=row.folderAccess?'folder':'file';
    const entry=row.folderAccess?'d_'+fileId(row.folder):'f_'+file;
    const state=await store.get('drive/accessState/'+entry);
    const online=cfg?.hash&&cfg.owner===ownerAddress(env)&&cfg.accessReader&&(!row.folderAccess||cfg.folderAcl)&&
      Date.now()-cfg.lastSeen<360000;
    const seen=state?.active&&(row.folderAccess?list(state.readers).includes(address):list(state.managed).some(m=>m.address===address));
    if(body.retry===true&&online){
      const now=Date.now();
      await store.transaction('drive/accessPriority/'+entry,last=>Number(last)>now-90000?last:now);
    }
    return {scope,checked:state?.checked||0,status:!online?'offline':seen?'granted':state?.error?'problem':'pending'};
  }
  return {status:'external'};
}
export async function driveAction(path,body,user,identity,env,store){
  if(path==='/drive/my-access')return myAccess(body,user,identity,env,store);
  requireAdmin(user);
  if(path==='/drive/settings')return status(store,env,user,identity);
  if(path==='/drive/begin'||path==='/drive/part')return stage(path,body,user,env,store);
  requireValue(driveOwner(user,identity,env),invalid,403);
  if(path==='/drive/free'){
    if(body.action==='save')requireValue(![env.BIOBLING_DRIVE_GRADE_TEN,env.BIOBLING_DRIVE_SOURCE].includes(body.folder),
      'Hãy dùng thư mục riêng cho kho miễn phí.');
    return configureFree(store,body,await store.get(cfgPath),ownerAddress(env),email(user.email)===ownerAddress(env));
  }
  if(path==='/drive/source'){
    if(body.action==='add')requireValue(body.folder!==(await store.get('drive/freeSource'))?.folder,'Thư mục này đang dùng cho kho miễn phí.');
    const result=await configureSource(store,body,ownerAddress(env));
    if(['scan','secure','folder'].includes(body.action))await store.put('drive/accessRetry',uidKey());
    return result;
  }
  if(path==='/drive/pair'||path==='/drive/options'){
    const sources=list(await store.get('drive/sources'));
    const free=await store.get('drive/freeSource');
    requireValue(!free||![body.backup,body.playback].includes(free.folder),'Thư mục này đang dùng cho kho miễn phí.');
    requireValue(!sources.some(s=>s.folder===body.backup||s.folder===body.playback),'Không dùng thư mục của lớp làm kho riêng.');
  }
  if(path==='/drive/pair'){
    const code=secret(),hash=await contentVersion(code),options=body.foldersOnly===true?{foldersOnly:true}:folders(body);
    await store.transaction(cfgPath,c=>({...c,pair:{hash,until:Date.now()+600000,options,adminId:id(String(user.id)),uid:user.uid}}));
    return {code,owner:ownerAddress(env),options};
  }
  if(path==='/drive/options'){
    const next={...folders(body),version:uidKey()};
    await store.transaction(cfgPath,c=>{
      requireValue(c?.hash&&c.owner===ownerAddress(env),'Hãy kết nối Drive trước.');
      return {...c,next,error:''};
    });
    return {ok:true};
  }
  if(path==='/drive/retry'){
    await store.put('drive/retry',uidKey());await markDrive(store);return {ok:true};
  }
  if(path==='/drive/unpair'){
    const media=list(await store.get('catalog/media'));
    requireValue(!list(await store.get('drive/accessState')).length,'Chờ thu hồi quyền do BioBling cấp trước khi ngắt kết nối.',409);
    requireValue(!media.some(m=>m.driveKey)&&!list(await store.get(ledgerPath)).length&&!list(await store.get(jobsPath)).some(j=>j.ready),
      'Hãy xử lý xong hàng đợi và thu hồi quyền trên các video đang đồng bộ trước khi ngắt Drive.',409);
    requireValue(!list(await store.get('drive/sources')).some(s=>s.privateFolder),'Hãy ngắt liên kết các thư mục riêng tư trước.',409);await store.put(cfgPath,null);return {ok:true};
  }
  throw new HttpError(404,'Không có thao tác này.');
}
async function stage(path,body,user,env,store){
  const cfg=await store.get(cfgPath);
  requireValue(cfg?.folders&&cfg.hash&&cfg.owner===ownerAddress(env),'Drive chưa được kết nối.',409);
  if(path==='/drive/begin'){
    const {size,kind,digest}=body;
    requireValue(['pdf','docx'].includes(kind)&&Number.isInteger(size)&&size>0&&size<=(kind==='pdf'?15:20)*1024*1024&&/^[a-f0-9]{64}$/.test(digest));
    const key=uidKey();
    await store.put(jobsPath+'/'+key,{key,kind,size,title:cleanName(body.title),digest,
      owner:user.uid,created:Date.now(),parts:Math.ceil(size/chunkSize),count:0,ready:false});
    return {key,chunkSize};
  }
  const {key,part,data}=body;
  requireValue(uuid(key)&&Number.isInteger(part)&&part>=0);
  const job=await store.get(jobsPath+'/'+key);
  requireValue(job&&job.owner===user.uid&&!job.ready&&part===job.count&&part<job.parts,'Phiên sao lưu không hợp lệ.',409);
  const bytes=Math.min(chunkSize,job.size-part*chunkSize);
  requireValue(typeof data==='string'&&data.length===4*Math.ceil(bytes/3)&&!/[^a-zA-Z0-9+/=]/.test(data));
  if(part===0)requireValue(data.startsWith(job.kind==='pdf'?'JVBERi0':'UEsDB'),'Tệp sao lưu không đúng định dạng.');
  await store.putSilent('driveChunks/'+key+'/p'+part,data);
  await store.transaction(jobsPath+'/'+key,j=>{
    requireValue(j&&j.owner===user.uid&&!j.ready&&j.count===part,'Phần tệp đã thay đổi.',409);
    return {...j,count:part+1};
  });
  return {ok:true};
}
export async function backupTicket(body,kind,user,store){
  if(!body.driveTicket){
    if((kind==='pdf'&&body.pages||kind==='docx'&&body.creating)&&(await store.get(cfgPath))?.folders)
      throw new HttpError(409,'Thiếu bản sao gốc. Hãy tải lại BioBling và chọn lại tệp.');
    return null;
  }
  const key=body.driveTicket;requireValue(uuid(key));
  const job=await store.get(jobsPath+'/'+key);
  requireValue(job&&job.owner===user.uid&&job.kind===kind&&!job.ready&&job.count===job.parts,'Bản sao gốc chưa tải đủ.',409);
  return job;
}
export async function activateBackup(job,store){
  if(!job)return;
  await store.transaction(jobsPath+'/'+job.key,j=>{
    requireValue(j&&j.owner===job.owner&&j.count===job.parts,'Thiếu tệp sao lưu.',409);
    return {...j,ready:true};
  });
}
export async function prepareVideos(rows,before,user,identity,env,store){
  const old=new Map(list(before).map(r=>[String(r.id),r]));
  let cfg;
  for(const item of rows){
    const prior=old.get(String(item.id)),convert=item.enableDrive===true;
    delete item.enableDrive;delete item.driveKey;delete item.driveUploader;
    if(prior?.driveKey)requireValue(item.type==='drive_video','Không thể đổi video riêng tư thành tài liệu.');
    if(item.type!=='drive_video')continue;
    if(prior?.driveKey&&prior.url===item.url){
      item.driveKey=prior.driveKey;item.driveUploader=prior.driveUploader;continue;
    }
    if(prior?.url===item.url&&prior?.type==='drive_video'&&!convert)continue;
    cfg??=await store.get(cfgPath)||{};
    if(!cfg.folders||!cfg.hash||!cfg.owner||cfg.owner!==ownerAddress(env)){
      requireValue(!convert&&!prior?.driveKey,'Kết nối lại Drive trước khi đăng video này.',409);continue;
    }
    requireValue(sourceId(item.url),'Dùng liên kết tệp video Google Drive. Không dùng liên kết thư mục.');
    requireValue(email(identity.email)===email(user.email)&&validEmail(user.email),'Địa chỉ Google chưa xác minh.',403);
    item.driveKey=uidKey();item.driveUploader=email(identity.email);
  }
}
export function showVideo(item,state,watermark,elevated){
  const {driveUploader,...safe}=item;
  const published=state?.file&&state?.ready===true;
  if(elevated)return {...safe,driveWaiting:!published,driveWatermark:watermark};
  return {...safe,url:published?'https://drive.google.com/file/d/'+state.file+'/preview':'',driveWaiting:!published,driveWatermark:watermark};
}
export function viewers(accounts,classes,item){
  const live=new Set(list(classes).map(c=>String(c.id))),targets=assigned(item);
  return [...new Set(list(accounts).filter(u=>u.uid&&u.role==='student'&&u.status==='approved'&&validEmail(u.email)&&
    classesOf(u).some(cid=>live.has(cid)&&(targets.includes('all')||targets.includes(cid))))
    .map(u=>email(u.email)))].sort();
}
async function dropJob(store,k){
  await store.put('driveChunks/'+k,null);await store.put(jobsPath+'/'+k,null);
}
async function nextWork(store,cfg,now){
  const [jobs,change,retry]=await Promise.all([store.get(jobsPath),store.get('drive/change'),store.get('drive/retry')]);
  const all=list(jobs);
  for(const j of all.filter(j=>!j.ready&&now-j.created>86400000).slice(0,2))await dropJob(store,j.key);
  const due=(v)=>!v?.nextTry||v.nextTry<=now||v.retry!==(retry||'');
  const files=all.filter(j=>j.ready&&due(j)).slice(0,2).map(({key,title,kind,digest,parts,size})=>({key,title,kind,digest,parts,size}));
  const common={folders:cfg.folders,files,retry:retry||'',videos:[]};
  if(cfg.done===change&&cfg.nextCheck>now)return common;
  const [people,media,classes,ledger]=await Promise.all(['accounts','catalog/media','catalog/classes',ledgerPath].map(p=>store.get(p)));
  const byKey=new Map(list(media).filter(m=>m.driveKey).map(m=>[m.driveKey,m]));
  const videos=[];
  let blocked=false;
  for(const key of new Set([...Object.keys(ledger||{}),...byKey.keys()])){
    const item=byKey.get(key),state=ledger?.[key],remove=!item;
    const to=remove?[]:viewers(people,classes,item);
    const revision=await contentVersion([key,remove,to]);
    if(!remove&&state?.revision===revision&&!state.error&&state.retry===(retry||'')&&now-state.checked<6*3600000)continue;
    if(!due(state)&&state?.attempt===revision){blocked=true;continue;}
    videos.push({key,remove,revision,to,source:item?sourceId(item.url):'',uploader:item?.driveUploader||'',
      title:item?.title||state?.title||'Video',file:state?.file||'',archive:state?.archive||'',folder:state?.folder||cfg.folders.playback});
  }
  // Revoke before granting. A catalog deletion must never orphan a public reader.
  videos.sort((a,b)=>Number(b.remove)-Number(a.remove)||Number(!!b.file)-Number(!!a.file));
  common.videos=videos.slice(0,3);
  if(!videos.length)await store.transaction(cfgPath,c=>({...c,done:change||'',nextCheck:now+(blocked?120000:1800000)}));
  return common;
}
const errText=v=>String(v||'').slice(0,250);
export async function driveBridge(body,token,env,store){
  const owner=ownerAddress(env),now=Date.now();
  requireValue(owner&&token?.length===72&&email(body.owner)===owner,invalid,403);
  const hash=await contentVersion(token);
  if(body.op==='connect'){
    requireValue(typeof body.code==='string'&&body.code.length===72,invalid,403);
    const pairing=await contentVersion(body.code);
    const pending=await store.get(cfgPath);
    requireValue(pending?.pair?.hash===pairing&&pending.pair.until>now,invalid,403);
    const author=await store.get('accounts/'+id(pending.pair.adminId));
    requireValue(admin(author)&&author.uid===pending.pair.uid&&(email(author.email)===owner||driveManager(author,env)),invalid,403);
    await store.transaction(cfgPath,c=>{
      requireValue(c?.pair?.hash===pairing&&c.pair.until>now,invalid,403);
      const directories=c.pair.options.foldersOnly?c.folders:c.pair.options;
      return {hash,owner,folderReader:[2,3,4].includes(body.reader),accessReader:[3,4].includes(body.reader),folderAcl:body.reader===4,adminId:c.pair.adminId,uid:c.pair.uid,folders:directories||null,lastSeen:now,saved:c.saved||0};
    });await markDrive(store);return {ok:true};
  }
  const cfg=await store.get(cfgPath);
  requireValue(cfg?.hash===hash&&cfg.owner===owner,invalid,403);
  const activeOwner=await store.get('accounts/'+id(cfg.adminId));
  requireValue(admin(activeOwner)&&activeOwner.uid===cfg.uid&&(email(activeOwner.email)===owner||driveManager(activeOwner,env)),invalid,403);
  if(['freeScan','freeFile','freeFail','freeTreeStart','freeTreeScan','freeTreeFile','freeTreeFail'].includes(body.op))
    return processFree(store,body,cfg,now,undefined,env);
  if(body.op==='access')return accessReceipt(store,body,now);
  if(body.op==='classPage')return finishClassPage(store,body,cfg,now,sourceId);
  if(body.op==='scan')return importClass(store,body,cfg,now,sourceId);
  if(body.op==='poll'){
    const reader=[2,3,4].includes(body.reader),accessReader=[3,4].includes(body.reader),folderAcl=body.reader===4;
    const freeReader=body.freeReader===true,freeTree=freeReader&&body.freeTree===true;
    const classPageReader=body.classPages===true;
    if(!!cfg.classPageReader!==classPageReader||!!cfg.freeTree!==freeTree||!!cfg.freeReader!==freeReader||now-cfg.lastSeen>=90000||!!cfg.folderReader!==reader||!!cfg.accessReader!==accessReader||!!cfg.folderAcl!==folderAcl)
      await store.patch(cfgPath,{lastSeen:now,classPageReader,freeReader,freeTree,folderReader:reader,accessReader,folderAcl});
    if(folderAcl)await enrollGradeTen(store,env);
    if(cfg.next)return {next:cfg.next};
    const [work,source,access]=await Promise.all([cfg.folders?nextWork(store,cfg,now):{videos:[],files:[],folders:{}},reader?dueSource(store,now):null,accessReader?accessWork(store,now,folderAcl,env):null]);
    if(access?.length)work.access=access;
    if(source)work.source=source;
    if(body.classPages===true)work.classPages=await dueClassPages(store,now);
    if(freeReader)work.freeSource=await dueFree(store,now,cfg,env,freeTree);
    return work;
  }
  if(body.op==='checked'){
    await store.transaction(cfgPath,c=>{
      requireValue(c?.hash===hash&&c.next?.version===body.version,invalid,409);
      return {...c,folders:body.error?c.folders:folders(c.next),next:null,error:errText(body.error)};
    });
    return {ok:true};
  }
  const k=body.key;requireValue(uuid(k));
  if(body.op==='read'||body.op==='stored'){
    const job=await store.get(jobsPath+'/'+k);
    requireValue(job?.ready,'Tệp không còn trong hàng đợi.',404);
    if(body.op==='read'){
      requireValue(Number.isInteger(body.part)&&body.part>=0&&body.part<job.parts);
      return {data:await store.get('driveChunks/'+k+'/p'+body.part)};
    }
    if(body.error)await store.patch(jobsPath+'/'+k,{error:errText(body.error),nextTry:now+600000,retry:body.retry||''});
    else{
      fileId(body.file);await dropJob(store,k);
      await store.transaction(cfgPath,c=>({...c,saved:(c.saved||0)+1}));
    }
    return {ok:true};
  }
  if(body.op==='synced'){
    const path=ledgerPath+'/'+k;
    if(body.remove&&!body.error){await store.put(path,null);return {ok:true};}
    const old=await store.get(path);
    requireValue(typeof body.revision==='string'&&/^[a-f0-9]{64}$/.test(body.revision));
    const state={title:text(body.title,300,true),folder:fileId(body.folder),attempt:body.revision,
      file:body.file?fileId(body.file):old?.file||'',archive:body.archive?fileId(body.archive):old?.archive||'',
      checked:now,ready:!body.error,revision:body.error?'':body.revision,retry:body.retry||'',
      error:errText(body.error),nextTry:body.error?now+300000:0};
    requireValue(!state.ready||state.file&&state.archive);
    await store.put(path,state);
    return {ok:true};
  }
  throw new HttpError(400,'Thao tác Drive không hợp lệ.');
}

// Only original, published Drive links in an explicitly enabled class folder.
// Never grant access to the source of a protected document or a playback copy.
async function accessWork(store,now,folderAcl,env){
  const [sources,states]=await Promise.all([store.get('drive/sources'),store.get('drive/accessState')]);
  const enabled=list(sources).filter(s=>s.manageAccess&&s.privateFolder);
  if(!enabled.length&&!states)return [];
  const [accounts,classes,media,index,retry,cfg,priority]=await Promise.all(['accounts','catalog/classes','catalog/media','drive/sourceFiles','drive/accessRetry',cfgPath,'drive/accessPriority'].map(p=>store.get(p)));
  // Operational signal for the opted-in folder. No names, addresses, IDs
  // or raw Google errors are written to Worker logs.
  const watched=enabled.find(s=>s.folder===env.BIOBLING_GRADE_TEN_FOLDER_ACCESS&&s.folder===env.BIOBLING_DRIVE_GRADE_TEN);
  if(watched){
    const current=viewers(accounts,classes,{classId:watched.classId});
    const grant=states?.['d_'+watched.folder],seen=new Set(grant?.active?list(grant.readers):[]);
    const confirmed=current.filter(address=>seen.has(address)).length;
    console.log('BB_DRIVE_STATUS acl='+Number(folderAcl)+',enabled='+Number(!!watched.folderAccess)+
      ',users='+current.length+',confirmed='+confirmed+',failed='+Number(!!grant?.error)+
      ',manager='+Number(list(accounts).some(u=>driveManager(u,env)))+
      ',age='+(grant?.checked?Math.floor((now-grant.checked)/60000):-1));
  }
  const wanted=new Map();
  for(const row of enabled){
    const source=index?.['c_'+row.classId];
    if(row.folderAccess){
      if(!row.folder||[cfg?.folders?.backup,cfg?.folders?.playback,cfg?.next?.backup,cfg?.next?.playback].includes(row.folder))continue;
      if(folderAcl&&list(classes).some(c=>String(c.id)===row.classId)){
        const to=viewers(accounts,classes,{classId:row.classId});
        wanted.set('d_'+row.folder,{file:row.folder,title:row.name,isFolder:true,to});
      }
      // Keep existing links synchronized while Google confirms the new
      // folder grant. Revocations still use the current class roster.
      const folderState=states?.['d_'+row.folder],folderJob=wanted.get('d_'+row.folder);
      if(!folderJob||folderState?.active&&folderJob.to.every(a=>list(folderState.readers).includes(a)))continue;
    }
    if(source?.folder!==row.folder||!list(classes).some(c=>String(c.id)===row.classId))continue;
    const links=new Map(list(source.links).map(x=>[x.file,x]));
    const to=viewers(accounts,classes,{classId:row.classId});
    for(const item of list(media)){
      const file=sourceId(item.url),link=links.get(file);
      if(!link||item.documentKey||item.driveKey||!['drive_doc','drive_video'].includes(item.type))continue;
      if(!assigned(item).some(k=>k==='all'||k===row.classId))continue;
      const key='f_'+file;
      if(row.folderAccess&&!states?.[key])continue;
      const job=wanted.get(key)||{file,title:item.title,root:row.folder,parent:link.parent,sub:link.sub||'',to:[]};
      job.to=[...new Set([...job.to,...to])].sort();
      wanted.set(key,job);
    }
  }
  const queue=[];
  for(const key of new Set([...Object.keys(states||{}),...wanted.keys()])){
    const isFolder=key.startsWith('d_');if(isFolder&&!folderAcl)continue;
    const before=states?.[key];
    const job=wanted.get(key)||{file:key.slice(2),title:before.title,isFolder,remove:true,to:[]};
    const revision=await contentVersion([isFolder,job.file,job.to,job.root||'',job.parent||'',job.sub||'',!!job.remove,retry||'']);
    const requested=priority?.[key]>(before?.checked||0)&&priority[key]>now-600000;
    const changed=before?.revision!==revision;
    if(!changed&&!requested&&before.checkAfter>now)continue;
    const managed=list(before?.managed);
    const revoking=managed.some(p=>!job.to.includes(p.address));
    const rank=job.remove||revoking?0:isFolder?1:requested?2:changed?3:4;
    queue.push({rank,checked:before?.checked||0,job:{...job,revision,managed}});
  }
  // An old failing batch must not starve newly approved students.
  return queue.sort((a,b)=>a.rank-b.rank||a.checked-b.checked).slice(0,6).map(x=>x.job);
}
async function accessReceipt(store,body,now){
  const isFolder=body.isFolder===true;
  const path='drive/accessState/'+(isFolder?'d_':'f_')+fileId(body.file);
  requireValue(/^[a-f0-9]{64}$/.test(body.revision)&&Array.isArray(body.managed)&&body.managed.length<=3000);
  const managed=body.managed.map(p=>{
    requireValue(validEmail(p.address)&&/^[\w-]{1,160}$/.test(p.id));
    return {address:email(p.address),id:p.id};
  });
  const error=errText(body.error);
  if(body.remove&&!error&&!managed.length)await store.put(path,null);
  else await store.put(path,{title:text(body.title,300,true),active:!body.remove,revision:body.revision,managed,error,isFolder,checked:now,
    readers:isFolder?list(body.readers).map(email).filter(validEmail).slice(0,3000):[],
    checkAfter:now+(error?300000:isFolder?300000:6*3600000)});
  return {ok:true};
}

// One-time opt-in for the previously supplied Grade 10 folder. Never replace
// an existing, different binding or guess which class to use if multiple match.
async function enrollGradeTen(store,env){
  const folder=env.BIOBLING_DRIVE_GRADE_TEN;
  if(!folder||!env.BIOBLING_GRADE_TEN_FOLDER_ACCESS||env.BIOBLING_GRADE_TEN_FOLDER_ACCESS!==folder)return;
  const marker='drive/consents/g_'+fileId(folder);
  if(await store.get(marker))return;
  const classes=list(await store.get('catalog/classes'));
  const matches=classes.filter(c=>c.id!=='all'&&!c.archived&&/\blop\s*10\b/.test(String(c.name).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()));
  const current=list(await store.get('drive/sources')).find(s=>s.folder===folder);
  const room=current?matches.find(c=>String(c.id)===current.classId):matches.length===1?matches[0]:null;
  if(!room)return;
  const classId=String(room.id);
  const cfg=await store.get(cfgPath);
  if(!cfg?.folderAcl||[cfg.folders?.backup,cfg.folders?.playback,cfg.next?.backup,cfg.next?.playback].includes(folder))return;
  const sources=await store.transaction('drive/sources',rows=>{
    const key='c_'+id(classId),prior=rows?.[key];
    if(prior&&prior.folder!==folder||list(rows).some(s=>s.folder===folder&&s.classId!==classId))return rows;
    if(prior?.folderAccess)return rows;
    return {...rows,[key]:{...(prior||{name:room.name,folder,classId,baseline:true}),privateFolder:true,
      manageAccess:true,folderAccess:true,version:uidKey(),due:0,cursor:0}};
  });
  if(sources?.['c_'+classId]?.folderAccess&&sources['c_'+classId].folder===folder)await store.put(marker,true);
}
function sourceOverview(row,grants,accounts,classes){
  const state=grants?.['d_'+row.folder],roster=viewers(accounts,classes,{classId:row.classId});
  const synced=list(state?.readers);
  const {pageJobs,renderAttempts,...summary}=row;
  return {...summary,pendingPages:list(pageJobs).length,roster,folderStatus:row.folderAccess?{
    checked:state?.checked||0,warning:state?.error||'',readers:synced,
    managed:list(state?.managed).map(m=>m.address)
  }:null};
}
