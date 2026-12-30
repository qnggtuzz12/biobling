import {driveScanDay,driveScanDue} from './drive-schedule.mjs';
import {object,requireValue,list,id,text} from './domain.mjs';
import {contentVersion} from './conditional.mjs';
import {groups,fileTitle,storeFile,normalizeGroup,detectHsg,cleanTags} from './free-library.mjs';
import {readAuthorizedPages} from './documents.mjs';

const uuid=()=>crypto.randomUUID();
const conflict='Danh sách đã thay đổi. Hãy cập nhật trạng thái.';
const valid=s=>typeof s==='string'&&/^[\w-]{10,180}$/.test(s);
const fold=s=>s.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d')
  .replace(/[^a-z0-9]+/g,' ').trim();
const answer=/\b(?:dap an|dapan|barem|hdc|huong dan cham|huong dan giai|loi giai|answer(?:s| key)?|key|d a|da(?! nang\b))\b/;
const privateName=s=>/\b(?:private|rieng tu|noi bo|khong dang)\b/.test(fold(s));
export function fileRole(name){
  const s=fold(name.replace(/\.[^.]+$/,''));
  if(privateName(name)||/\b(?:cau truc|ma tran|dac ta|phu luc|thong bao)\b/.test(s))return 'extra';
  if(answer.test(s))return /\bde (?:va |kem |co |thi )?(?:hdc|huong dan|dap an|loi giai|barem|da)\b/.test(s)?'combined':'answer';
  return 'main';
}
function classify(title,fallback){
  const s=fold(title);
  const hsg=detectHsg(s,fallback);
  if(hsg)return hsg;
  if(/\b(?:vao 10|chuyen sinh|chuyen khtn|tuyen sinh 10)\b/.test(s))return groups[3];
  if(/\b(?:thpt|tot nghiep|lop 12)\b/.test(s))return groups[0];
  return normalizeGroup(fallback);
}
const stamp=f=>f.id+'@'+f.rev;
const reviewPath='drive/freeReview';
const pathFor=src=>reviewPath+'/r_'+src.folder;
const getRows=state=>Object.values(state?.rows||{});
const files=r=>Object.values(r.files||{});
const lookup=(r,key)=>r.files?.['f_'+key];
const jobFor=r=>[lookup(r,r.main),lookup(r,r.answer)].find(f=>f&&!f.asset);
const remaining=state=>getRows(state).filter(r=>r.phase==='queued').length;
const invalidChoice=f=>!f||f.size<=0||f.size>6291456||f.blocked;
function choose(row,main,solution){
  const a=lookup(row,main),b=solution?lookup(row,solution):null;
  requireValue(!invalidChoice(a)&&['main','combined'].includes(a.role),'Chọn một tệp đề có thể đọc.');
  requireValue(!solution||(!invalidChoice(b)&&b.role==='answer'&&a.role!=='combined'),'Đáp án không hợp lệ.');
  row.main=a.id;row.answer=b?.id||'';row.error='';row.reviewed=true;
  row.phase=jobFor(row)?'queued':'ready';
  row.token=uuid();
}
export async function blockFolders(store,cfg,env={}){
  const classes=list(await store.get('drive/sources'));
  return [...new Set([cfg?.folders?.backup,cfg?.folders?.playback,cfg?.next?.backup,cfg?.next?.playback,
    env.BIOBLING_DRIVE_GRADE_TEN,env.BIOBLING_DRIVE_SOURCE,...classes.map(c=>c.folder)].filter(Boolean))];
}
function cleanFile(f,blocked){
  requireValue(object(f)&&valid(f.id)&&valid(f.parent)&&!blocked.has(f.parent)&&['docx','pdf'].includes(f.type)&&
    typeof f.rev==='string'&&/^[\w.:+-]{1,100}$/.test(f.rev)&&Number.isSafeInteger(f.size)&&f.size>=0);
  const name=text(f.name,255,true);
  requireValue(name.toLowerCase().endsWith('.'+f.type));
  return {id:f.id,name,type:f.type,rev:f.rev,size:f.size,parent:f.parent,role:fileRole(name),blocked:!!f.blocked};
}
function byName(a,b){return a.name.localeCompare(b.name,'vi',{numeric:true})||a.id.localeCompare(b.id);}
export async function planTree(src,entries,excluded=[],previous={},library={},legacy={}){
  requireValue(Array.isArray(entries)&&entries.length<=1500,'Thư mục quá lớn, hãy chọn một nhóm đề nhỏ hơn.');
  const blocked=new Set(excluded),seen=new Set(),buckets=new Map(),cached=new Map(),indexed=new Map();
  for(const r of getRows(previous))for(const f of files(r))if(f.asset)cached.set(stamp(f),f.asset);
  for(const r of list(library))if(r.treeKey)indexed.set(r.treeKey,r);
  let ignored=0;
  for(const raw of entries){
    const f=cleanFile(raw,blocked);
    if(seen.has(f.id)||privateName(f.name)||privateName(String(raw.folderName||''))){ignored++;continue;}
    seen.add(f.id);
    if(f.role==='extra'){ignored++;continue;}
    const flat=f.parent===src.folder;
    if(!flat&&fileRole(String(raw.folderName||''))==='answer'&&f.role==='main')f.role='answer';
    const stem=fold(f.name.replace(/\.[^.]+$/,'')).replace(answer,'').replace(/\b(?:de thi|de|biobling)\b/g,'').replace(/\s+/g,' ').trim();
    const key=flat?'file_'+(stem||f.id):'dir_'+f.parent;
    if(!buckets.has(key))buckets.set(key,{title:flat?'':text(raw.folderName,255,true).slice(0,160),candidates:[]});
    const bucket=buckets.get(key);
    if(flat&&f.role==='main')bucket.title=fileTitle(f.name);
    if(cached.has(stamp(f)))f.asset=cached.get(stamp(f));
    bucket.candidates.push(f);
  }
  const rows={},copies=new Map();
  for(const [key,{candidates}] of buckets)for(const f of candidates){
    if(!/^[a-f0-9]{32}$/i.test(f.rev))continue;
    if(!copies.has(f.rev))copies.set(f.rev,new Set());
    copies.get(f.rev).add(key);
  }
  for(const [key,bucket] of buckets){
    const all=bucket.candidates.sort(byName);
    const main=all.filter(f=>f.role==='main'),answers=all.filter(f=>f.role==='answer');
    const combined=all.filter(f=>f.role==='combined');
    const title=bucket.title||fileTitle(all[0].name);
    const treeKey=await contentVersion(key.startsWith('dir_')?key:[src.folder,key]);
    const fingerprint=await contentVersion([title,all.map(f=>[stamp(f),f.name,f.blocked])]);
    const old=previous.rows?.['r_'+treeKey],existing=indexed.get(treeKey)||main.map(f=>library[legacy['f_'+f.id]]).find(Boolean);
    const same=old?.fingerprint===fingerprint;
    const notes=[];
    if(/\b(thieu trang|mat trang|chua scan|khong day du)\b/.test(fold(title)))notes.push('Có thể thiếu trang');
    if(main.length>1)notes.push('Nhiều bản đề');
    if(answers.length>1)notes.push('Nhiều đáp án');
    if(!main.length)notes.push(combined.length?'Đề gộp lời giải':'Thiếu đề');
    if(all.some(f=>f.size>6291456))notes.push('Có tệp vượt 6 MB');
    if(all.some(f=>f.blocked||!f.size))notes.push('Có tệp không đọc được');
    if(all.some(f=>/\b(thieu trang|mat trang|chua scan|ban khac)\b/.test(fold(f.name))))notes.push('Kiểm tra phiên bản');
    const unique=all.filter(f=>!invalidChoice(f)&&f.rev.length>=32);
    if(unique.some(f=>copies.get(f.rev)?.size>1))notes.push('Trùng tệp với thư mục khác');
    if(new Set(unique.map(f=>f.rev)).size<unique.length)notes.push('Có bản trùng');
    const paperName=main.length===1?main[0].name:combined.length===1?combined[0].name:'';
    const detected=detectHsg(paperName+' '+title,src.group);
    const r={treeKey,fingerprint,title,tags:existing?(existing.tags||[]):(src.tags||[]),group:detected||classify(title,src.group),notes,phase:'review',token:uuid(),
      files:Object.fromEntries(all.map(f=>['f_'+f.id,f])),code:existing?.code||'',base:existing?.version||''};
    if(answers.length===1&&!invalidChoice(answers[0]))r.answer=answers[0].id;
    if(main.length===1&&!invalidChoice(main[0]))r.main=main[0].id;
    if(existing&&(existing.removed||!existing.treeKey||existing.treeFingerprint===fingerprint)){
      r.phase=existing.removed?'removed':existing.published?'published':'draft';
      r.main=existing.treeMain||main[0]?.id||'';r.answer=existing.treeAnswer||'';
    }else if(same&&old.main&&old.reviewed){
      choose(r,old.main,old.answer);
      if(old.phase==='error'){r.phase='error';r.error=old.error;}
    }else if(main.length===1&&answers.length<=1&&!invalidChoice(main[0])&&(!answers.length||!invalidChoice(answers[0]))&&
        notes.every(note=>['Có tệp vượt 6 MB','Có tệp không đọc được'].includes(note))){
      choose(r,main[0].id,answers[0]?.id);
      r.reviewed=false;
      if(same&&old.phase==='error'){r.phase='error';r.error=old.error;}
    }
    if(same&&old.phase===r.phase&&old.base===r.base&&old.main===r.main&&old.answer===r.answer)r.token=old.token;
    if(existing&&existing.treeFingerprint!==fingerprint&&existing.treeKey)notes.push('Có bản cập nhật');
    if(existing?.group)r.group=normalizeGroup(existing.group);
    if(existing&&!existing.treeKey)r.phase='linked';
    rows['r_'+treeKey]=r;
  }
  return {rows,ignored};
}
function item(r){
  const notes=[...(r.notes||[])],a=lookup(r,r.main)?.asset,b=lookup(r,r.answer)?.asset;
  if(a?.containsKey)notes.push('Phát hiện lời giải trong đề');
  if(a?.scanned)notes.push('Bản quét, cần kiểm tra');
  if(b?.scanned)notes.push('Đáp án dạng ảnh');
  return {treeKey:r.treeKey,token:r.token,title:r.title,tags:r.tags||[],group:normalizeGroup(r.group),phase:r.phase,notes,existing:!!r.code,
    main:r.main||'',answer:r.answer||'',error:r.error||'',files:files(r).map(f=>({
      id:f.id,name:f.name,role:f.role,disabled:!!invalidChoice(f),pages:f.asset?.pageCount||0,size:f.size
    }))};
}
function next(state){
  const r=getRows(state).find(r=>r.phase==='queued');
  const f=r&&jobFor(r);
  if(!f)return null;
  return {id:f.id,parent:f.parent,name:f.name,rev:f.rev,type:f.type,treeKey:r.treeKey,token:r.token};
}
export async function treeStatus(store,src,known){
  const state=await store.get(pathFor(src));
  if(!state||state.version!==src.version)return null;
  const count=getRows(state).length;
  return {revision:state.revision,count,ignored:state.ignored||0,remaining:remaining(state),
    folders:state.folders||0,items:known===state.revision?undefined:getRows(state).map(item)};
}
export async function treeTask(store,src,now,cfg,env){
  const state=await store.get(pathFor(src));
  const file=state?.version===src.version?next(state):null;
  if(!file&&!driveScanDue(src,now))return;
  const blocked=await blockFolders(store,cfg,env);
  return {tree:true,folder:src.folder,version:src.version,shared:src.shared===true,blocked,file};
}

function current(state,src,b){
  requireValue(state&&state.version===src.version,conflict,409);
  const row=state.rows?.['r_'+id(b.treeKey)];
  requireValue(row&&row.token===b.token,conflict,409);
  return row;
}
async function wake(store,src,patch){
  await store.transaction('drive/freeSource',old=>{
    requireValue(old?.version===src.version,conflict,409);
    return {...old,...patch};
  });
}
export async function reviewTree(store,b,src){
  requireValue(src?.tree===true&&src.version===b.version,conflict,409);
  const path=pathFor(src);
  if(b.action==='choose'){ // Only IDs in this folder can be paired.
    await store.transaction(path,s=>{
      const r=current(s,src,b);
      requireValue(['review','error','ready','queued'].includes(r.phase));
      choose(r,id(b.main),b.answer?id(b.answer):'');
      s.revision=uuid();return s;
    });
    return {ok:true};
  }
  const state=await store.get(path);
  if(b.action==='preview'){
    const r=current(state,src,b);
    const f=lookup(r,id(b.file));
    requireValue(f?.asset,'Chưa có bản đọc.',404);
    return readAuthorizedPages('/documents/page',b,f.asset,store);
  }
  requireValue(b.action==='approve'&&Array.isArray(b.items)&&b.items.length>0&&b.items.length<=100&&typeof b.publish==='boolean');
  const unique=new Set(),batch=b.items.map(p=>{
    const r=current(state,src,p);
    requireValue(!unique.has(r.treeKey)&&groups.includes(normalizeGroup(p.group))&&
      (r.phase==='ready'&&!jobFor(r)||r.phase==='draft'&&b.publish&&r.code),conflict,409);
    unique.add(r.treeKey);
    requireValue(!r.code||b.publish,'Chọn đăng cập nhật để thay thế bản đã có.');
    return {r,p,tags:cleanTags(p.tags===undefined?r.tags:p.tags),code:r.code||'free_'+uuid(),version:uuid()};
  });
  // One conditional write for the whole batch. Never replace a teacher's concurrent edits.
  await store.transaction('freeLibrary',lib=>{
    lib??={};
    const known=new Set(list(lib).map(x=>x.treeKey));
    for(const {r,p,tags,code,version} of batch){
      const old=lib[code];
      requireValue(r.code?old?.treeKey===r.treeKey&&old.version===r.base&&!old.removed:!known.has(r.treeKey)&&!old,conflict,409);
      if(r.phase==='draft'){
        lib[code]={...old,tags:p.tags===undefined?old.tags||[]:tags,group:normalizeGroup(old.group),published:true,version,updatedAt:Date.now()};continue;
      }
      const row={...old,code,tags:old&&p.tags===undefined?old.tags||[]:tags,title:old?.title||r.title,group:normalizeGroup(p.group),description:old?.description||'',preview:old?.preview||'',
        kind:'essay',published:b.publish,allowDownload:old?.allowDownload??src.allowDownload===true,
        treeKey:r.treeKey,treeFingerprint:r.fingerprint,treeMain:r.main,treeAnswer:r.answer||'',
        main:lookup(r,r.main).asset,version,updatedAt:Date.now()};
      if(r.answer)row.answer=lookup(r,r.answer).asset;
      else delete row.answer;
      delete row.imageId;
      lib[code]=row;
    }
    return lib;
  });
  await store.transaction(path,s=>{
    if(s?.version!==src.version)return s;
    for(const {r,tags,code,version} of batch){
      const row=s.rows?.['r_'+r.treeKey];
      if(row?.fingerprint!==r.fingerprint)continue;
      row.tags=tags;row.phase=b.publish?'published':'draft';row.code=code;row.base=version;row.token=uuid();
    }
    s.revision=uuid();return s;
  });
  return {ok:true,count:batch.length};
}

export async function processTree(store,b,src,cfg,now,render,env){
  requireValue(src?.tree&&src.folder===b.folder&&src.version===b.version,conflict,409);
  const path=pathFor(src),blocked=await blockFolders(store,cfg,env);
  if(b.op==='freeTreeFail'&&!b.treeKey){
    await wake(store,src,{error:text(b.error,250,true),due:now+driveScanDay,scanning:false});
    return {ok:true};
  }
  requireValue(!blocked.includes(src.folder),'Thư mục trùng với nguồn của lớp.');
  if(b.op==='freeTreeStart'){
    await wake(store,src,{scanning:true,started:now,error:'',due:now+driveScanDay});
    return {ok:true};
  }
  if(b.op==='freeTreeScan'){
    const [prior,library,legacy]=await Promise.all([store.get(path),store.get('freeLibrary'),store.get('drive/freeIndex')]);
    const scan=await planTree(src,b.files,blocked,prior||{},library||{},legacy||{});
    const state={...scan,version:src.version,revision:uuid(),folders:Number(b.folders)||0,ignored:scan.ignored+(Number(b.ignored)||0)};
    requireValue((await store.get('drive/freeSource'))?.version===src.version,conflict,409);
    await store.transaction(path,old=>{
      requireValue(old?.revision===prior?.revision,conflict,409);
      return state;
    });
    await wake(store,src,{scanning:false,lastScan:now,due:now+driveScanDay,error:''});
    return {file:next(state)};
  }
  requireValue(['freeTreeFile','freeTreeFail'].includes(b.op));
  const state=await store.get(path);
  const row=current(state,src,b),f=jobFor(row);
  requireValue(row.phase==='queued'&&f&&f.id===b.file&&!blocked.includes(f.parent),conflict,409);
  let asset,error;
  if(b.op==='freeTreeFile'){
    requireValue(f.rev===b.rev,conflict,409);
    // A second delivery of the same token must not start a parallel render.
    // Limit the lease to the job and allow recovery after a disconnected client.
    const lease=uuid();
    const locked=await store.transaction(path+'/rows/r_'+id(b.treeKey),pending=>{
      requireValue(pending?.token===b.token&&pending.phase==='queued',conflict,409);
      if(pending.renderToken===b.token&&pending.renderUntil>now)return pending;
      return {...pending,renderToken:b.token,renderUntil:now+180000,lease};
    });
    // A 409 would make Apps Script report failure for the active job.
    if(locked.lease!==lease)return {file:null};
    const pages=await render(store,f.type==='pdf'?b.data:b.converted);
    asset=await storeFile(store,{...f,data:b.data,pages});
    if(pages.containsKey)asset.containsKey=true;
    if(pages.scanned)asset.scanned=true;
  }else error=text(b.error,250,true);
  requireValue((await store.get('drive/freeSource'))?.version===src.version,conflict,409);
  const updated=await store.transaction(path,s=>{
    const r=current(s,src,b);
    if(asset){
      lookup(r,b.file).asset=asset;
      r.phase=jobFor(r)?'queued':'ready';
    }else{r.error=error;r.phase='error';}
    delete r.renderToken;delete r.renderUntil;delete r.lease;
    r.token=uuid();s.revision=uuid();return s;
  });
  return {file:next(updated)};
}
