// BioBling • Chạy setupBioBling một lần trong dự án Apps Script riêng tư.
// Thêm dịch vụ Drive API v3 trước khi chạy. Không triển khai dưới dạng ứng dụng web.
// Mã ghép nối hết hạn sau 10 phút. Không chia sẻ dự án hoặc mã này.
const SETUP = __BB_PAIR__;
const ENDPOINT = 'https://biobling-api.biobling-secure-api.workers.dev/drive/bridge';
const fieldsBB = 'id,size,md5Checksum,modifiedTime,mimeType,name,trashed,parents,owners(emailAddress),permissions(id,type,role,emailAddress),appProperties,copyRequiresWriterPermission,capabilities(canCopy,canShare,canDownload,canListChildren)';

function setupBioBling(){
  verifyOwner_();
  if(typeof Drive==='undefined')throw Error('Trong Dịch vụ, bấm + rồi thêm Drive API v3.');
  if(!SETUP.options.foldersOnly)checkFolders_(SETUP.options);
  const props=PropertiesService.getUserProperties(),token=Utilities.getUuid()+Utilities.getUuid();
  callBB_({op:'connect',code:SETUP.code,reader:4},token);
  props.setProperty('BB_DRIVE',token);
  for(const job of ScriptApp.getProjectTriggers())if(job.getHandlerFunction()==='syncBioBling')ScriptApp.deleteTrigger(job);
  ScriptApp.newTrigger('syncBioBling').timeBased().everyMinutes(1).create();
  syncBioBling();
  console.log('Đã kết nối. Quay lại BioBling và bấm Kiểm tra.');
}
function verifyOwner_(){
  if(Session.getEffectiveUser().getEmail().trim().toLowerCase()!==SETUP.owner)throw Error('Đăng nhập đúng Gmail quản trị đã ghép với BioBling.');
}
function callBB_(message,token){
  const key=token||PropertiesService.getUserProperties().getProperty('BB_DRIVE');
  if(!key)throw Error('Cần chạy setupBioBling trước.');
  const response=UrlFetchApp.fetch(ENDPOINT,{method:'post',contentType:'application/json',followRedirects:false,
    muteHttpExceptions:true,headers:{Authorization:'Bearer '+key,...(['freeFile','freeTreeFile','classPage'].includes(message.op)?{'X-BioBling-Scan':'3'}:['access','scan','freeScan','freeTreeScan'].includes(message.op)?{'X-BioBling-Scan':'2'}:{})},payload:JSON.stringify({...message,owner:SETUP.owner})});
  if(response.getResponseCode()!==200){
    if(response.getResponseCode()===403&&!token&&!message.op.startsWith('free')){
      for(const job of ScriptApp.getProjectTriggers())if(job.getHandlerFunction()==='syncBioBling')ScriptApp.deleteTrigger(job);
    }
    if(message.op.startsWith('freeTree')){
      let messageText;
      try{messageText=JSON.parse(response.getContentText()).error;}catch{}
      throw Error('BB '+(messageText||'Chưa nhận được phản hồi khi quét Drive.'));
    }
    throw Error('BioBling chưa xác nhận kết nối. Kiểm tra mã ghép nối và máy chủ ('+response.getResponseCode()+').');
  }
  return JSON.parse(response.getContentText());
}
function bbCheck_(ok,message){if(!ok)throw Error('BB '+message);}
function safeMessage_(error){
  const msg=String(error.message||'');
  return msg.startsWith('BB ')?msg.slice(3,240):'Không đọc hoặc sao chép được tệp. Kiểm tra quyền chia sẻ cho Gmail quản trị, dung lượng Drive và dịch vụ Drive API v3.';
}
function meta_(key){return Drive.Files.get(key,{fields:fieldsBB});}
function owned_(file){
  return file&&!file.trashed&&file.owners&&file.owners.length===1&&file.owners[0].emailAddress.toLowerCase()===SETUP.owner;
}
function exclusive_(file){
  return owned_(file)&&file.permissions&&file.permissions.length===1&&file.permissions[0].role==='owner';
}
function privateFolder_(key){
  const folder=meta_(key);
  bbCheck_(exclusive_(folder)&&folder.mimeType==='application/vnd.google-apps.folder',
    'Chọn thư mục riêng tư thuộc Gmail quản trị. Kiểm tra cả quyền chia sẻ của thư mục cha.');
}
function checkFolders_(folders){
  bbCheck_(folders.backup!==folders.playback,'Cần hai thư mục khác nhau.');
  privateFolder_(folders.backup);privateFolder_(folders.playback);
}
function tagged_(key,kind,folder,known){
  bbCheck_(/^[a-f0-9-]{36}$/.test(key)&&/^[\w-]+$/.test(folder),'Mã công việc không hợp lệ.');
  const tag=key+'-'+kind;
  const result=known?meta_(known):(Drive.Files.list({q:"'"+folder+"' in parents and trashed=false and appProperties has { key='biobling' and value='"+tag+"' }",fields:'files('+fieldsBB+')',pageSize:2}).files||[])[0];
  if(result)bbCheck_(owned_(result)&&result.appProperties&&result.appProperties.biobling===tag&&result.parents.includes(folder),
    'Bản sao đã chuyển thư mục hoặc thay đổi chủ sở hữu. Kiểm tra trên Drive.');
  return result;
}
function original_(job,folder){
  privateFolder_(folder);
  let file=tagged_(job.key,'backup',folder);
  if(!file){
    const parts=[];
    for(let i=0;i<job.parts;i++)parts.push(callBB_({op:'read',key:job.key,part:i}).data);
    const bytes=Utilities.base64Decode(parts.join(''));
    const digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(n=>('0'+(n&255).toString(16)).slice(-2)).join('');
    bbCheck_(digest===job.digest&&bytes.length===job.size,'Bản sao khác tệp gốc. Hệ thống sẽ thử lại.');
    const type=job.kind==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const name=job.title.replace(/\.(pdf|docx)$/i,'')+'.'+job.kind;
    file=Drive.Files.create({name,mimeType:type,parents:[folder],appProperties:{biobling:job.key+'-backup'}},
      Utilities.newBlob(bytes,type,name),{fields:fieldsBB+',sha256Checksum'});
  }
  bbCheck_(exclusive_(file),'Bản sao không còn riêng tư.');
  const saved=Drive.Files.get(file.id,{fields:'sha256Checksum,size'});
  bbCheck_(saved.sha256Checksum===job.digest&&Number(saved.size)===job.size,'Drive chưa xác nhận đủ dữ liệu tệp.');
  return file.id;
}
function sourceFiles_(folder,onlyFolders){
  bbCheck_(/^[\w-]{10,180}$/.test(folder),'Mã thư mục sai.');
  const all=[];
  let pageToken;
  do{
    const q="'"+folder+"' in parents and trashed=false and mimeType"+(onlyFolders?'=':'!=')+"'application/vnd.google-apps.folder'";
    const options={q,pageSize:1000,fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,appProperties,md5Checksum,modifiedTime)'};
    if(pageToken)options.pageToken=pageToken;
    const result=Drive.Files.list(options);
    bbCheck_(!result.incompleteSearch,'Drive chưa trả đủ thư mục. Hệ thống sẽ thử lại.');
    for(const f of result.files||[])if(!(f.appProperties&&f.appProperties.biobling))all.push(f);
    bbCheck_(all.length<=1500,'Quá nhiều mục trong một thư mục.');
    pageToken=result.nextPageToken;
  }while(pageToken);
  return all;
}
function driveBytes_(file,exportPDF){
  const url='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(file)+
    (exportPDF?'/export?mimeType=application%2Fpdf':'?alt=media');
  const response=UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}});
  return response.getBlob();
}
function freePayload_(f,meta,pagesOnly=false){
    bbCheck_(Number(meta.size)<=6291456,'Tệp vượt 6 MB. Hãy giảm dung lượng hoặc chuyển ra ngoài thư mục.');
    const blob=driveBytes_(f.id,false).setName(f.name).setContentType(meta.mimeType);
    const payload=pagesOnly&&f.type==='docx'?{}:{data:Utilities.base64Encode(blob.getBytes())};
    if(f.type==='docx'){
      const tmp=Drive.Files.create({name:'BioBling - bản chuyển đổi tạm',mimeType:'application/vnd.google-apps.document',
        appProperties:{biobling:'free-temp'}},blob,{fields:'id'});
      try{
        payload.converted=Utilities.base64Encode(driveBytes_(tmp.id,true).getBytes());
        bbCheck_(payload.converted.length<=12000000,'Bản PDF chuyển đổi quá lớn.');
      }finally{Drive.Files.update({trashed:true},tmp.id,null,{fields:'id'});}
    }
    return payload;
}
// Free-library review is read-only on the source. Never follow shortcuts or change its ACL.
function reviewFolder_(meta,link){
  bbCheck_(meta&&!meta.trashed&&meta.mimeType==='application/vnd.google-apps.folder'&&
    !link.blocked.includes(meta.id)&&!(meta.appProperties&&meta.appProperties.biobling)&&
    (link.shared?meta.capabilities&&meta.capabilities.canListChildren:exclusive_(meta)),
    'Kiểm tra quyền đọc thư mục. Nếu thư mục được chia sẻ, hãy bật tùy chọn đọc nguồn chia sẻ.');
}
function checkReviewPath_(parent,link){
  let found=false;
  const visited=new Set();
  while(parent){
    bbCheck_(!visited.has(parent)&&visited.size<40&&!link.blocked.includes(parent),'Thư mục thuộc kho lớp hoặc kho sao lưu.');
    visited.add(parent);
    const m=meta_(parent);
    if(!found)reviewFolder_(m,link);
    if(parent===link.folder)found=true;
    parent=(m.parents||[])[0];
  }
  bbCheck_(found,'Tệp đã được chuyển khỏi nguồn.');
}
function reviewFiles_(link){
  checkReviewPath_(link.folder,link);
  const folders=[{id:link.folder,name:'',depth:0}],files=[],seen=new Set();
  const types={'application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'};
  let ignored=0;
  for(let i=0;i<folders.length;i++){
    const dir=folders[i];
    if(seen.has(dir.id))continue;
    seen.add(dir.id);
    let pageToken;
    do{
      const args={q:"'"+dir.id+"' in parents and trashed=false",pageSize:1000,
        fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,parents,size,md5Checksum,modifiedTime,appProperties,capabilities(canDownload,canListChildren))'};
      if(pageToken)args.pageToken=pageToken;
      const result=Drive.Files.list(args);
      bbCheck_(!result.incompleteSearch,'Drive chưa trả đủ thư mục, hãy quét lại.');
      for(const f of result.files||[]){
        if(link.blocked.includes(f.id)||f.appProperties&&f.appProperties.biobling||
          /\b(private|rieng tu|noi bo|khong dang)\b/.test(f.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/[_-]/g,' '))){
          ignored++;continue;
        }
        if(f.mimeType==='application/vnd.google-apps.folder'){
          if(dir.depth>=7||!f.capabilities?.canListChildren){ignored++;continue;}
          if(!link.shared&&!exclusive_(meta_(f.id))){ignored++;continue;}
          folders.push({id:f.id,name:f.name.slice(0,255),depth:dir.depth+1});
          bbCheck_(folders.length<=251,'Tối đa 250 thư mục con mỗi nguồn. Hãy chọn nhóm đề nhỏ hơn.');
          continue;
        }
        const type=types[f.mimeType];
        if(!type||f.name.length>255||!f.name.toLowerCase().endsWith('.'+type)){ignored++;continue;}
        files.push({id:f.id,name:f.name,type,parent:dir.id,folderName:dir.name,size:Number(f.size||0),
          rev:f.md5Checksum||f.modifiedTime,blocked:!f.capabilities?.canDownload});
        bbCheck_(files.length<=1500,'Tối đa 1.500 tệp, hãy chọn một nhóm nhỏ hơn.');
      }
      pageToken=result.nextPageToken;
    }while(pageToken);
  }
  return {files,folders:seen.size-1,ignored};
}
function syncFreeTree_(task){
  const link={version:task.version,folder:task.folder},start=Date.now();
  let job=task.file;
  if(!job){
    try{
      callBB_({...link,op:'freeTreeStart'});
      job=callBB_({...link,op:'freeTreeScan',...reviewFiles_(task)}).file;
    }catch(e){callBB_({...link,op:'freeTreeFail',error:safeMessage_(e)});return;}
  }
  for(let i=0;job&&i<6&&Date.now()-start<100000;i++){
    const work={...link,treeKey:job.treeKey,token:job.token,file:job.id,rev:job.rev};
    try{
      const meta=meta_(job.id);
      bbCheck_(!meta.trashed&&meta.parents?.includes(job.parent)&&meta.name===job.name&&
        (meta.md5Checksum||meta.modifiedTime)===job.rev,'Tệp đã thay đổi, bấm Đồng bộ ngay để kiểm tra lại.');
      bbCheck_(meta.capabilities?.canDownload&&(task.shared||exclusive_(meta)),'Tệp không cho phép đọc hoặc tải.');
      checkReviewPath_(job.parent,task);
      const upload=freePayload_(job,meta);
      job=callBB_({...work,...upload,op:'freeTreeFile'}).file;
    }catch(e){
      job=callBB_({...work,op:'freeTreeFail',error:safeMessage_(e)}).file;
    }
  }
}

function syncFreeSource_(link){
  if(link.tree)return syncFreeTree_(link);
  try{
    privateFolder_(link.folder);
    const types={'application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'};
    const files=sourceFiles_(link.folder,false).map(f=>({id:f.id,name:f.name,type:types[f.mimeType],rev:f.md5Checksum||f.modifiedTime||''}))
      .filter(f=>f.type&&f.name.length<=255&&f.name.toLowerCase().endsWith('.'+f.type));
    const selected=callBB_({...link,op:'freeScan',files}).file;
    if(!selected)return;
    const f=files.find(item=>item.id===selected.id);
    bbCheck_(f&&f.name===selected.name&&f.type===selected.type,'Tệp đã thay đổi.');
    const meta=meta_(f.id);
    bbCheck_((!selected.rev||selected.rev===(meta.md5Checksum||meta.modifiedTime))&&exclusive_(meta)&&meta.parents.includes(link.folder)&&meta.name===f.name&&types[meta.mimeType]===f.type,
      'Tệp cần thuộc Gmail quản trị và chỉ chia sẻ riêng tư.');
    callBB_({...link,op:'freeFile',file:f.id,...freePayload_(f,meta)});
  }catch(err){callBB_({...link,op:'freeFail',error:safeMessage_(err)});}
}
function classPageMeta_(job,folders){
  const folderType='application/vnd.google-apps.folder';
  const clean=(s,n)=>String(s||'').slice(0,280).normalize('NFC').replace(/[\x00-\x1f]+/g,' ').trim().slice(0,n);
  let parent='';
  for(const id of [job.folder,job.parent,job.sub,job.id].filter(Boolean)){
    const m=meta_(id);
    bbCheck_(m.id===id&&!m.trashed&&id!==folders.backup&&id!==folders.playback&&
      !m.appProperties?.biobling&&(!parent||m.parents?.includes(parent)),'Tệp không còn thuộc thư mục lớp.');
    if(id===job.id){
      const mime=job.type==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      bbCheck_(m.mimeType===mime&&clean(m.name,280)===job.name,'Tên hoặc định dạng tệp đã thay đổi.');
      return m;
    }
    bbCheck_(m.mimeType===folderType&&(id!==job.parent||clean(m.name,260)===job.topic)&&
      (id!==job.sub||/^\d{1,3}$/.test(m.name)),'Thư mục buổi học đã thay đổi.');
    parent=id;
  }
  throw Error('Thiếu tệp lớp học.');
}
function syncClassPage_(job,folders){
  const message={op:'classPage',file:job.id,folder:job.folder,classId:job.classId,version:job.version,token:job.token};
  try{
    const meta=classPageMeta_(job,folders);
    bbCheck_(!job.rev||job.rev===(meta.md5Checksum||meta.modifiedTime),'Tệp vừa thay đổi.');
    const payload=freePayload_(job,meta,true);
    const check=classPageMeta_(job,folders);
    bbCheck_(check.modifiedTime===meta.modifiedTime&&check.md5Checksum===meta.md5Checksum,'Tệp vừa thay đổi.');
    message.pdf=job.type==='docx'?payload.converted:payload.data;
  }catch(e){message.error=safeMessage_(e);}
  callBB_(message);
}
function scanSource_(link,folders,ready=true){
  let report={};
  try{
    const root=meta_(link.folder);
    bbCheck_(!root.trashed&&root.mimeType==='application/vnd.google-apps.folder'&&
      link.folder!==folders.playback&&link.folder!==folders.backup,'Chọn thư mục lớp còn hoạt động, tách khỏi kho riêng.');
    const groups=[];
    let count=0;
    for(const folder of sourceFiles_(root.id,true)){
      if(folder.id===folders.backup||folder.id===folders.playback)continue;
      const files=sourceFiles_(folder.id,false).map(f=>({
        id:f.id,name:f.name.slice(0,280),mime:f.mimeType,rev:f.md5Checksum||f.modifiedTime||''
      }));
      for(const sub of sourceFiles_(folder.id,true)){
        if(!/^\d{1,3}$/.test(sub.name)||sub.id===folders.backup||sub.id===folders.playback)continue;
        for(const f of sourceFiles_(sub.id,false))files.push({id:f.id,name:f.name.slice(0,280),mime:f.mimeType,rev:f.md5Checksum||f.modifiedTime||'',sub:sub.id,subName:sub.name});
      }
      count+=files.length;bbCheck_(count<=1500,'Lớp có quá 1.500 tệp. Hãy giảm số tệp để tiếp tục.');
      groups.push({id:folder.id,title:folder.name.slice(0,280),files});
    }
    bbCheck_(groups.length,'Không thấy thư mục buổi học. Hãy chọn thư mục chứa các thư mục Buổi 1, Buổi 2…');
    if(!ready&&groups.some(g=>g.files.some(f=>/\.(pdf|docx)$/i.test(f.name)||['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(f.mime))))
      throw Error('BB Cập nhật máy chủ BioBling trước khi nhập PDF và Word.');
    report={name:root.name,groups};
  }catch(e){report={error:safeMessage_(e)};}
  callBB_({...link,...report,op:'scan'});
}
function syncVideo_(job,folders){
  const acl=job.remove?[]:job.to;
  let video=tagged_(job.key,'play',job.folder,job.file);
  if(!job.remove){
    privateFolder_(job.folder);
    if(!job.archive){
      privateFolder_(folders.backup);
      let archived=tagged_(job.key,'backup',folders.backup);
      if(!archived){
        const source=meta_(job.source);
        bbCheck_(!source.trashed&&source.mimeType.startsWith('video/')&&source.owners&&source.owners.length===1&&
          source.owners[0].emailAddress.toLowerCase()===job.uploader&&source.capabilities.canCopy&&
          !(source.appProperties&&source.appProperties.biobling),'Video phải do người đăng sở hữu và cấp quyền sao chép cho Gmail quản trị.');
        archived=Drive.Files.copy({name:source.name,parents:[folders.backup],appProperties:{biobling:job.key+'-backup'}},source.id,{fields:fieldsBB});
      }
      bbCheck_(exclusive_(archived),'Thư mục sao lưu phải riêng tư.');
      job.archive=archived.id;
    }
    if(!video){
      const source=meta_(job.archive);
      bbCheck_(exclusive_(source)&&source.appProperties.biobling===job.key+'-backup','Bản sao dự phòng không hợp lệ.');
      video=Drive.Files.copy({name:job.title,parents:[job.folder],copyRequiresWriterPermission:true,
        writersCanShare:false,appProperties:{biobling:job.key+'-play'}},source.id,{fields:fieldsBB});
      bbCheck_(exclusive_(video),'Bản phát mới đang có quyền chia sẻ ngoài lớp.');
    }
  }
  if(!video&&job.remove)return;
  job.file=video.id;
  bbCheck_(video.permissions&&video.capabilities.canShare,'Không xem được quyền của bản phát.');
  const existing=new Map(),desired=new Set(acl);
  for(const p of video.permissions){
    if(p.role==='owner')continue;
    bbCheck_(p.type==='user'&&p.role==='reader'&&p.emailAddress,'Bản phát có quyền chia sẻ khác. Hãy gỡ nhóm, người chỉnh sửa hoặc quyền công khai.');
    existing.set(p.emailAddress.toLowerCase(),p.id);
  }
  // Only this app's dedicated playback copies are managed. Never touch the source or archive ACL.
  for(const [address,permission] of existing)if(!desired.has(address))Drive.Permissions.remove(video.id,permission);
  if(job.remove)return;
  if(!video.copyRequiresWriterPermission){
    video=Drive.Files.update({copyRequiresWriterPermission:true,writersCanShare:false},video.id,null,{fields:fieldsBB});
    bbCheck_(video.copyRequiresWriterPermission,'Drive chưa tắt quyền tải video.');
  }
  for(const address of desired)if(address!==SETUP.owner&&!existing.has(address))
    Drive.Permissions.create({type:'user',role:'reader',emailAddress:address},video.id,{sendNotificationEmail:false,fields:'id'});
}
function syncBioBling(){
  verifyOwner_();
  const lock=LockService.getScriptLock();if(!lock.tryLock(500))return;
  try{
    const started=Date.now();
    const tasks=callBB_({op:'poll',reader:4,freeReader:true,freeTree:true,classPages:true});
    if(tasks.next){
      let error='';
      try{checkFolders_(tasks.next);}catch(e){error=safeMessage_(e);}
      callBB_({op:'checked',version:tasks.next.version,error});return;
    }
    syncAccess_(tasks.access);
    for(const job of tasks.videos){
      let error='';
      try{syncVideo_(job,tasks.folders);}catch(e){error=safeMessage_(e);}
      callBB_({op:'synced',key:job.key,revision:job.revision,remove:job.remove,folder:job.folder,
        title:job.title,file:job.file,archive:job.archive,retry:tasks.retry,error});
    }
    for(const job of tasks.files){
      let file='',error='';
      try{file=original_(job,tasks.folders.backup);}catch(e){error=safeMessage_(e);}
      callBB_({op:'stored',key:job.key,file,retry:tasks.retry,error});
    }
    if(tasks.source)scanSource_(tasks.source,tasks.folders,Array.isArray(tasks.classPages));
    for(const job of tasks.classPages||[]){
      if(Date.now()-started>220000)break;
      syncClassPage_(job,tasks.folders||{});
    }
    if(tasks.freeSource)syncFreeSource_(tasks.freeSource);
  }finally{lock.releaseLock();}
}

function folderPermissions_(id){
  let token;
  const permissions=[];
  do{
    const params={fields:'nextPageToken,permissions(id,type,role,emailAddress,deleted)',pageSize:100};
    if(token)params.pageToken=token;
    const result=Drive.Permissions.list(id,params);
    for(const p of result.permissions||[])if(!p.deleted)permissions.push(p);
    token=result.nextPageToken;
  }while(token);
  return permissions;
}
function syncReaders_(job){
  const item=meta_(job.file);
  bbCheck_(owned_(item)&&item.capabilities.canShare,
    'Gmail quản trị phải sở hữu và có quyền chia sẻ mục này.');
  if(job.isFolder){
    bbCheck_(item.mimeType==='application/vnd.google-apps.folder'&&
      job.file!==SETUP.options.backup&&job.file!==SETUP.options.playback,'Sai thư mục lớp.');
    item.permissions=folderPermissions_(job.file);
  }else bbCheck_(item.permissions&&item.mimeType!=='application/vnd.google-apps.folder','Không đọc được quyền tệp.');
  const desired=new Set(job.to),existing=new Map(),byId=new Map();
  for(const p of item.permissions){
    if(p.emailAddress)existing.set(p.emailAddress.toLowerCase(),p);
    byId.set(p.id,p);
  }
  // A manual grant already present on the file is never entered in managed.
  for(const entry of job.managed.slice()){
    const p=byId.get(entry.id);
    const ours=p&&p.type==='user'&&p.role==='reader'&&p.emailAddress&&p.emailAddress.toLowerCase()===entry.address;
    if(ours&&desired.has(entry.address))continue;
    if(ours)Drive.Permissions.remove(job.file,entry.id);
    job.managed.splice(job.managed.indexOf(entry),1);
  }
  if(job.remove)return;
  if(!job.isFolder){
    const parent=meta_(job.parent);
    bbCheck_(!parent.trashed&&parent.parents&&parent.parents.includes(job.root)&&
      item.parents&&item.parents.includes(job.sub||job.parent)&&!(item.appProperties&&item.appProperties.biobling),
      'Tệp đã đổi vị trí. Hãy quét lại thư mục.');
    if(job.sub){
      const sub=meta_(job.sub);
      bbCheck_(!sub.trashed&&sub.parents&&sub.parents.includes(job.parent),'Thư mục con đã thay đổi.');
    }
  }
  const broad=item.permissions.some(p=>p.type==='anyone'||p.type==='domain'||p.type==='group');
  let failed=0;
  for(const address of desired){
    if(address===SETUP.owner||existing.has(address))continue;
    try{
      const p=Drive.Permissions.create({type:'user',role:'reader',emailAddress:address},job.file,
        {sendNotificationEmail:false,fields:'id'});
      job.managed.push({id:p.id,address});
    }catch(e){failed++;}
  }
  if(job.isFolder){
    const current=folderPermissions_(job.file);
    job.readers=current.filter(p=>p.type==='user'&&p.emailAddress&&desired.has(p.emailAddress.toLowerCase())).map(p=>p.emailAddress.toLowerCase());
    bbCheck_(job.readers.length===desired.size,'Một số Gmail chưa hiện trong Drive. Hệ thống sẽ kiểm tra lại.');
  }
  bbCheck_(!failed,'Chưa cấp được quyền cho '+failed+' Gmail. Hệ thống sẽ thử lại.');
  bbCheck_(!broad,'Đã xử lý Gmail nhưng tệp còn chia sẻ rộng. Chọn Bị hạn chế trên Drive rồi quét lại.');
}
function syncAccess_(jobs){
  const props=PropertiesService.getUserProperties();
  for(const job of jobs||[]){
    const key='BB_pending_'+job.file;
    const pending=props.getProperty(key);
    if(pending)job.managed=JSON.parse(pending);
    let error='';
    try{syncReaders_(job);}catch(e){error=String(e.message||'').startsWith('BB ')?safeMessage_(e):'Chưa đồng bộ được quyền xem. Kiểm tra chủ sở hữu, quyền chia sẻ và hạn mức Drive.';}
    const grants=JSON.stringify(job.managed);
    if(grants.length<7800)props.setProperty(key,grants);
    callBB_({op:'access',file:job.file,isFolder:!!job.isFolder,readers:job.readers||[],remove:!!job.remove,revision:job.revision,title:job.title,managed:job.managed,error});
    props.deleteProperty(key);
  }
}
