import {driveScanDay,driveScanDue} from './drive-schedule.mjs';
import {fileRole,treeStatus,treeTask,reviewTree,processTree} from './free-tree.mjs';
import {requireValue,id,text,list,object} from './domain.mjs';
import {fileTitle,groups,storeFile,normalizeGroup,detectHsg,cleanTags} from './free-library.mjs';

import {reserveRender,retryState,clearAttempt,revision,stopped} from './render-guard.mjs';

const sourcePath='drive/freeSource';
const uuid=()=>crypto.randomUUID();
const folderId=x=>typeof x==='string'&&/^[\w-]{10,180}$/.test(x);
const types={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const validFile=f=>object(f)&&folderId(f.id)&&typeof f.name==='string'&&f.name.length<=255&&
  Object.hasOwn(types,f.type)&&f.name.toLowerCase().endsWith('.'+f.type)&&fileTitle(f.name);
const isAnswer=name=>fileRole(name)!=='main';

async function dedicated(store,cfg,folder){
  const classes=list(await store.get('drive/sources'));
  requireValue(![cfg?.folders?.backup,cfg?.folders?.playback,cfg?.next?.backup,cfg?.next?.playback,
    ...classes.map(c=>c.folder)].includes(folder),'Hãy chọn thư mục riêng cho kho miễn phí.');
}
export async function configureFree(store,body,cfg,owner,primary=false){
  const current=await store.get(sourcePath);
  const connected=!!cfg?.hash&&!!owner&&cfg.owner===owner;
  if(current?.tree&&!primary)requireValue(false,'Chỉ Gmail quản trị Drive được duyệt kho thư mục con.',403);
  if(['choose','approve','preview'].includes(body.action))return reviewTree(store,body,current);
  if(body.action==='status')return {connected,treeAvailable:primary,treeReady:primary&&connected&&!!cfg.freeTree,
    review:current?.tree?await treeStatus(store,current,body.revision):null,ready:connected&&!!cfg.freeReader,lastSeen:cfg?.lastSeen||0,
    source:current?{...current,group:normalizeGroup(current.group),pending:undefined,processing:!!current.pending,renderAttempts:undefined}:null};
  requireValue(['save','scan','remove'].includes(body.action));
  const version=uuid();
  if(body.action!=='remove')requireValue(connected&&cfg.freeReader,'Cập nhật Apps Script Google Drive trước khi đồng bộ.',409);
  if(body.action==='save'){
    if(body.tree)requireValue(primary&&cfg.freeTree,'Cập nhật Apps Script và sử dụng tài khoản quản trị Drive.',409);
    requireValue(folderId(body.folder)&&groups.includes(normalizeGroup(body.group))&&typeof body.published==='boolean'&&typeof body.allowDownload==='boolean');
    await dedicated(store,cfg,body.folder);
  }
  await store.transaction(sourcePath,old=>{
    requireValue((old?.version||'')===(body.version||''),'Cấu hình đã thay đổi. Hãy tải lại.',409);
    if(body.action==='remove')return null;
    if(body.action==='scan'){
      requireValue(old,'Chưa kết nối thư mục.');
      return {...old,version,due:0,pending:null,renderAttempts:null,failedId:null,error:'',scanning:false};
    }
    return {folder:body.folder,version,tags:cleanTags(body.tags===undefined&&old?.folder===body.folder?old.tags:body.tags),group:normalizeGroup(body.group),published:body.tree?false:body.published,allowDownload:body.allowDownload,
      tree:body.tree===true,shared:body.tree===true&&body.shared===true,
      due:0,lastScan:old?.folder===body.folder?old.lastScan||0:0,error:''};
  });
  return {ok:true};
}
export async function dueFree(store,now,cfg,env,capable=false){
  const src=await store.get(sourcePath);
  if(src?.tree)return capable?treeTask(store,src,now,cfg,env):undefined;
  if(src&&driveScanDue(src,now))return {folder:src.folder,version:src.version};
}

// Only the server renderer receives the short-lived, single-use job ID.
export async function claimRender(store,token){
  requireValue(typeof token==='string'&&/^[a-f0-9-]{36}$/.test(token),'Phiên không hợp lệ.',401);
  let pdf;
  await store.transaction('freeRender/'+id(token),job=>{
    requireValue(job?.until>Date.now()&&job.pdf,'Phiên tạo trang hết hạn.',410);
    pdf=job.pdf;return null;
  });
  return {pdf};
}
export async function renderDrivePDF(store,pdf){
  requireValue(typeof pdf==='string'&&pdf.startsWith('JVBERi0')&&pdf.length<=12000000,'Tệp quá lớn hoặc không phải PDF.');
  const token=uuid(),path='freeRender/'+token;
  await store.put(path,{pdf,until:Date.now()+90000});
  try{
    const res=await fetch('https://biobling.vercel.app/api/free-render',{method:'POST',redirect:'manual',
      headers:{Authorization:'Bearer '+token,'X-BioBling-Review':'1'},signal:AbortSignal.timeout(85000)});
    requireValue(res.ok,'Không chuyển được tệp sang bản xem trên web.',502);
    const data=await res.text();
    requireValue(data.length<=10001000,'Bản đọc quá lớn.');
    const pages=data.trim().split('\n');
    const trailer=pages.pop().split(' ');
    pages.containsKey=trailer.includes('key');pages.scanned=trailer.includes('scan');
    requireValue(trailer[0]==='END'&&Number(trailer[1])===pages.length,'Thiếu trang trong bản đọc.');
    return pages;
  }finally{await store.put(path,null);}
}
export async function processFree(store,b,cfg,now,render=renderDrivePDF,env={}){
  const source=await store.get(sourcePath);
  requireValue(source&&source.folder===b.folder&&source.version===b.version,'Nguồn đã thay đổi.',409);
  if(source.tree)return processTree(store,b,source,cfg,now,render,env);
  requireValue(!b.op.startsWith('freeTree'),'Nguồn đã thay đổi.',409);
  const update=patch=>store.transaction(sourcePath,old=>{
    requireValue(old&&old.version===source.version,'Nguồn đã thay đổi.',409);
    return {...old,...patch};
  });
  if(b.op==='freeFail'){
    await update({failedId:source.pending?.id||null,pending:null,error:text(b.error,250,true),lastScan:now,due:now+driveScanDay});
    return {ok:true};
  }
  await dedicated(store,cfg,b.folder);
  if(b.op==='freeScan'){
    requireValue(Array.isArray(b.files)&&b.files.length<=1500&&b.files.every(validFile));
    const seen=await store.get('drive/freeIndex')||{};
    const files=b.files.filter(f=>!isAnswer(f.name)&&!seen['f_'+f.id]);
    // A single failed file used to fall through to files[0] on every scan.
    const ready=files.filter(f=>retryState(source,f,now)==='ready');
    const file=ready.find(f=>f.id!==source.pending?.id&&f.id!==source.failedId)||ready[0];
    const blocked=files.find(f=>retryState(source,f,now)==='stopped');
    const pending=file?{id:file.id,name:file.name,type:file.type,...(revision(file)?{rev:revision(file)}:{})}:null;
    await update({pending,lastScan:now,due:now+driveScanDay,remaining:files.length,
      error:blocked?blocked.name.slice(0,100)+' · '+stopped:(!file&&files.length?'Đang chờ thử lại tệp lỗi.':'')});
    return {file:pending};
  }
  const f=source.pending;
  requireValue(b.op==='freeFile'&&f&&f.id===b.file&&validFile(f),'Tệp không nằm trong đợt đồng bộ.',409);
  const key='drive/freeIndex/f_'+f.id;
  const prior=await store.get(key);if(prior)return {ok:true};
  await reserveRender(store,sourcePath,f,now,row=>row.version===source.version&&
    row.pending?.id===f.id&&revision(row.pending)===revision(f));
  const pages=await render(store,f.type==='pdf'?b.data:b.converted);
  const main=await storeFile(store,{type:f.type,name:f.name,data:b.data,pages});
  const active=await store.get(sourcePath);
  requireValue(active?.version===source.version&&active.pending?.id===f.id&&revision(active.pending)===revision(f),'Nguồn đã thay đổi.',409);
  const code='free_'+uuid();
  // Index and publication share a single atomic update. There is one connector under the script lock.
  const row={code,main,tags:source.tags||[],title:fileTitle(f.name),kind:'essay',group:detectHsg(f.name,source.group)||normalizeGroup(source.group),description:'',preview:'',
    version:uuid(),published:source.published,allowDownload:source.allowDownload,updatedAt:now};
  await store.patch('',{[key]:code,['freeLibrary/'+code]:row});
  await store.transaction(sourcePath,row=>{
    if(row?.version!==source.version||row.pending?.id!==f.id||revision(row.pending)!==revision(f))return row;
    return {...clearAttempt(row,f),lastScan:now,error:'',pending:null,failedId:null,
      remaining:Math.max(0,row.remaining-1),added:(row.added||0)+1,due:now+driveScanDay};
  });
  return {ok:true};
}
