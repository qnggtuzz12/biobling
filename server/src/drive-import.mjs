import {driveScanDay,driveScanDue} from './drive-schedule.mjs';
import {savePages,discardRemoved} from './documents.mjs';
import {contentVersion} from './conditional.mjs';
import {renderDrivePDF} from './free-drive.mjs';
import {assigned,id,list,object,requireValue} from './domain.mjs';

import {reserveRender,retryState,clearAttempt,revision,stopped} from './render-guard.mjs';

const uuid=()=>crypto.randomUUID();
const folderId=x=>typeof x==='string'&&/^[\w-]{10,180}$/.test(x);
const clean=(s,n=260)=>String(s||'').normalize('NFC').replace(/[\x00-\x1f]+/g,' ').trim().slice(0,n);
const numberOf=title=>{
  const plain=clean(title).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_:.\-]+/g,' ');
  const m=plain.trim().match(/^(?:(?:buoi|tiet|session|b)\s*(?:so\s*)?|)(\d{1,4})(?=\s|$)/);
  return m?Number(m[1]):0;
};
export const documentKinds=new Map([
  ['application/pdf','PDF'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document','Word'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation','PowerPoint'],
  ['application/msword','Word'],['application/vnd.ms-powerpoint','PowerPoint'],
  ['application/vnd.google-apps.document','Google Docs'],['application/vnd.google-apps.presentation','Google Slides']
]);
const excluded=name=>/(^|[^a-z0-9])(dap[\W_]*an|answer[\W_]*key|rieng[\W_]*tu|private)([^a-z0-9]|$)/.test(clean(name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d'));
const kindOf=mime=>/^video\/[\w+.-]+$/.test(mime)?'Video':documentKinds.get(mime);
const importPath='drive/sources';
const reserved=(cfg,value)=>[cfg.folders?.backup,cfg.folders?.playback,cfg.next?.backup,cfg.next?.playback].includes(value);
export async function configureSource(store,body,owner){
  const cfg=await store.get('drive/setup')||{};
  if(body.folderAccess||body.action==='folder'){
    requireValue(cfg?.folderAcl&&cfg.hash&&cfg.owner===owner,'Cập nhật mã Apps Script để đồng bộ quyền thư mục.',409);
    requireValue(body.confirmFolder===true&&body.manageAccess===true&&body.privateFolder===true,'Cần xác nhận chia sẻ toàn bộ thư mục.');
  }
  if(body.manageAccess||body.action==='secure')requireValue(cfg?.accessReader&&cfg.hash&&cfg.owner===owner,'Kết nối Drive riêng tư bằng mã mới trước khi đồng bộ Gmail.',409);
  if(body.privateFolder)requireValue(cfg?.hash&&cfg.owner===owner&&cfg.folderReader,'Cập nhật kết nối Apps Script trước.',409);
  const classId=id(body.classId);
  const key='c_'+classId;
  if(['remove','scan','secure','folder'].includes(body.action)){
    await store.transaction(importPath,rows=>{
      const row=rows?.[key];
      requireValue(row&&row.version===body.version,'Liên kết lớp đã thay đổi. Hãy kiểm tra lại.',409);
      if(body.action==='remove')delete rows[key];
      else rows[key]={...row,due:0,pageJobs:null,renderAttempts:null,pageError:'',version:uuid(),...(['secure','folder'].includes(body.action)?{privateFolder:true,manageAccess:true,folderAccess:body.action==='folder',cursor:0}:{})};
      return rows;
    });
    return {ok:true};
  }
  requireValue(!body.manageAccess||body.privateFolder===true,'Cần dùng quét riêng tư.');
  requireValue(body.action==='add'&&folderId(body.folder),'Dán liên kết thư mục riêng của lớp.');
  requireValue(!reserved(cfg,body.folder),'Không chọn kho sao lưu hoặc thư mục bản phát.');
  const room=list(await store.get('catalog/classes')).find(c=>String(c.id)===classId);
  requireValue(room&&classId!=='all','Hãy chọn một lớp hiện có.');
  await store.transaction(importPath,rows=>{
    const sources=list(rows);
    requireValue(!rows?.[key],'Lớp đã có thư mục. Ngắt liên kết cũ trước khi thay thế.',409);
    requireValue(!sources.some(s=>s.folder===body.folder),'Thư mục này đã được liên kết với một lớp khác.',409);
    requireValue(sources.length<100,'Đã đạt giới hạn số lớp liên kết.');
    return {...rows,[key]:{classId,name:room.name,folder:body.folder,version:uuid(),due:0,privateFolder:body.privateFolder===true,manageAccess:body.manageAccess===true,baseline:body.onlyNew===true,folderAccess:body.folderAccess===true}};
  });
  return {ok:true};
}
export async function dueSource(store,now,viaAccount=true){
  const row=list(await store.get(importPath)).filter(s=>driveScanDue(s,now)&&!!s.privateFolder===viaAccount).sort((a,b)=>a.due-b.due)[0];
  if(row)return {folder:row.folder,version:row.version,classId:row.classId};
}
function makeTitle(f,topic,kind){
  const label=clean(f.name,270).replace(/\.(mp4|m4v|mov|mkv|webm|avi|pdf|docx?|pptx?)$/i,'').replace(/_+/g,' ').replace(/\s+/g,' ');
  if(kind==='Video'&&/^[a-z]{3}-[a-z]{4}-[a-z]{3}(?:\s|$)/i.test(label))return topic;
  return label||topic;
}
function sourceLink(f){
  const doc=f.mime==='application/vnd.google-apps.document',slide=f.mime==='application/vnd.google-apps.presentation';
  const base=doc||slide?'https://docs.google.com/'+(doc?'document':'presentation')+'/d/'+f.id+'/edit':'https://drive.google.com/file/d/'+f.id+'/view';
  return base;
}
function classLink(item,classId){
  const targets=assigned(item);
  return item.type==='drive_doc'&&!item.documentKey&&!item.driveKey&&targets.length===1&&targets[0]===classId;
}
function classify(groups,media,sessions,seen,row,sourceId,now,cfg){
  const {classId}=row;
  const counts={videos:0,documents:0,added:0,newSessions:0,ignored:0,issues:[]};
  const issue=msg=>{counts.ignored++;if(counts.issues.length<6)counts.issues.push(clean(msg,180));};
  const legacy=new Map(media.filter(m=>classLink(m,classId)).map(m=>[sourceId(m.url),m.id]));
  const used=new Set(media.filter(m=>assigned(m).some(k=>k==='all'||k===classId)).map(m=>sourceId(m.url)));
  const rooms=new Map(),numbers=new Map();
  for(const s of sessions.filter(s=>String(s.classId)===classId)){
    const n=numberOf(s.title);
    rooms.set(n,[...(rooms.get(n)||[]),s]);
  }
  for(const g of groups){
    requireValue(object(g)&&Array.isArray(g.files)&&folderId(g.id));
    const n=numberOf(g.title);numbers.set(n,(numbers.get(n)||0)+1);
  }
  const pending=new Map(),links=[],added={},stamp=new Date(now).toISOString();
  for(const g of groups.slice().sort((a,b)=>numberOf(a.title)-numberOf(b.title))){
    const n=numberOf(g.title),topic=clean(g.title);
    if(!n||reserved(cfg,g.id)){issue('Bỏ qua thư mục không xác định buổi · '+topic);continue;}
    if(numbers.get(n)>1||rooms.get(n)?.length>1){issue('Trùng số buổi '+n+'. Hãy đổi tên để phân biệt.');continue;}
    let session=rooms.get(n)?.[0];
    for(const f of g.files){
      requireValue(object(f)&&folderId(f.id));
      if(excluded(f.name)||excluded(topic)||excluded(f.subName)){issue('Bỏ qua tệp đáp án hoặc riêng tư · '+clean(f.name));continue;}
      if(f.sub)requireValue(folderId(f.sub)&&!reserved(cfg,f.sub));
      const kind=kindOf(f.mime);
      const type=f.mime==='application/pdf'||/\.pdf$/i.test(f.name)?'pdf':
        f.mime==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'||/\.docx$/i.test(f.name)?'docx':'';
      if(!kind){issue('Chưa hỗ trợ · '+clean(f.name));continue;}
      if(kind==='Video')counts.videos++;else counts.documents++;
      if(row.manageAccess)links.push({file:f.id,parent:g.id,sub:f.sub||''});
      const fileKey='f_'+f.id;
      const previous=type&&legacy.get(f.id);
      if(!previous&&(seen?.[fileKey]||added[fileKey]))continue;
      if(!previous&&(row.baseline||used.has(f.id))){added[fileKey]=true;continue;}
      // No catalog entry or browser URL until all protected pages exist.
      if(type){
        const state=retryState(row,f,now);
        if(state!=='ready'){
          if(state==='stopped')issue(clean(f.name,100)+' · '+stopped);
          continue;
        }
        pending.set(f.id,{rev:revision(f),previous:previous||null,id:f.id,parent:g.id,sub:f.sub||'',topic,type,title:makeTitle(f,topic,kind),
          name:clean(f.name,280),token:uuid(),until:now+1800000});
        continue;
      }
      if(media.length>=1500||(!session&&sessions.length>=1500)){issue('Kho học liệu đã đạt giới hạn.');continue;}
      if(!session){
        session={id:'ses_'+uuid(),classId,title:topic,createdAt:stamp};
        sessions.push(session);counts.newSessions++;
      }
      const video=kind==='Video';
      media.push({id:'med_'+uuid(),type:video?'drive_video':'drive_doc',classId,classIds:[classId],
        sessionId:session.id,sessionName:session.title,classSessionIds:{[classId]:session.id},
        title:makeTitle(f,topic,kind),url:sourceLink(f),
        note:'',deadline:'',createdAt:stamp,updatedAt:stamp,folderFormat:kind});
      counts.added++;used.add(f.id);added[fileKey]=true;
    }
  }
  return {added,counts,links,pending};
}
// One conditional catalog write keeps the session and its materials together.
export async function importClass(store,body,cfg,now,sourceId){
  const classId=id(body.classId),path=importPath+'/c_'+classId;
  const row=await store.get(path);
  if(!row||!!row.privateFolder!==(body.op==='scan')||row.version!==body.version||row.folder!==body.folder)return {ignored:true};
  const save=async report=>store.transaction(path,latest=>{
    if(!latest||latest.version!==row.version)return latest;
    return {...latest,...report,lastScan:now,due:now+(report.cursor>0?60_000:driveScanDay)};
  });
  if(body.error){await save({error:clean(body.error)});return {ok:false};}
  if(reserved(cfg,row.folder)){await save({error:'Thư mục trùng với kho riêng.'});return {ok:false};}
  requireValue(Array.isArray(body.groups)&&body.groups.length<=1500);
  const history='drive/importHistory/c_'+classId;
  const [current,seen]=await Promise.all([store.request('catalog'),store.get(history)]);
  const catalog=current.value||{};
  const room=list(catalog.classes).find(c=>String(c.id)===classId);
  if(!room){await save({error:'Lớp đã bị xóa. Hãy ngắt liên kết thư mục.'});return {ok:false};}
  const media=list(catalog.media),sessions=list(catalog.sessions);
  const {added,counts,links,pending}=classify(body.groups,media,sessions,seen,row,sourceId,now,cfg);
  if((await store.get(path))?.version!==row.version)return {ignored:true};
  if(counts.added){
    await store.put('catalog',{...catalog,media,sessions},current.etag);
  }
  // Remember even removed links. A later scan never resurrects a teacher's deletion.
  if(Object.keys(added).length)await store.patch(history,added);
  if(row.manageAccess)await store.put('drive/sourceFiles/c_'+classId,{folder:row.folder,links});
  const pendingList=[...pending.values()];
  // Preserve jobs from earlier public listing batches and rotate past broken files.
  const queue=list(row.pageJobs).filter(j=>j.until>now&&retryState(row,j,now)==='ready'&&
    (!pending.has(j.id)||revision(j)===revision(pending.get(j.id)))&&(j.previous||!seen?.['f_'+j.id])&&
    (pending.has(j.id)||!row.privateFolder&&!body.groups.some(g=>g.id===j.parent&&g.files.length)));
  const queued=new Set(queue.map(j=>j.id));
  const fresh=pendingList.filter(j=>!queued.has(j.id));
  if(fresh.length){
    const start=(row.pageCursor||0)%fresh.length;
    queue.push(...fresh.slice(start),...fresh.slice(0,start));
  }
  const pageJobs=queue.slice(0,12);
  await save({...counts,pageJobs,pageCursor:(row.pageCursor||0)+Math.max(0,pageJobs.length-queued.size),baseline:!!row.baseline&&!!(body.cursor||body.warning),error:body.warning?clean(body.warning):'',cursor:body.cursor||0,name:room.name,folderName:clean(body.name),total:(row.total||0)+counts.added});
  return {ok:true,...counts};
}
// Read anonymous, visible listing labels only. Never fetch a file or relay credentials.
// Abort instead of guessing when the public Drive view has changed or is incomplete.
function decode(s){
  return s.replace(/&(?:amp|quot|lt|gt|apos|#\d+|#x[0-9a-f]+);/gi,entity=>{
    if(entity[1]==='#'){
      const n=Number(entity.slice(2,-1).replace(/^x/i,'0x'));
      return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';
    }
    return {'&amp;':'&','&quot;':'"','&lt;':'<','&gt;':'>','&apos;':"'"}[entity]||entity;
  });
}
const labels=[
  ['Shared folder','folder'],['Folder','folder'],['Video','video/mp4'],['Microsoft Word','application/msword'],
  ['Microsoft PowerPoint','application/vnd.ms-powerpoint'],['PDF','application/pdf'],['Google Docs','application/vnd.google-apps.document'],
  ['Google Slides','application/vnd.google-apps.presentation']
];
export function publicRows(html){
  const title=decode(html.match(/<title>([^<]*)<\/title>/i)?.[1]||'').replace(/ - Google Drive$/,'');
  const count=Number(html.match(/aria-rowcount="(\d+)"/)?.[1]);
  const entries=new Map();
  for(const m of html.matchAll(/<div [^<>]{0,230}?\bdata-id="([\w-]{10,180})"[^<>]{0,460}?\bdata-tooltip="([^"]{1,2400})"/g)){
    const label=decode(m[2]),tag=labels.find(([t])=>label.endsWith(' '+t));
    const name=(tag?label.slice(0,-tag[0].length-1):label).trim();
    entries.set(m[1],{id:m[1],name,mime:tag?.[1]||'unknown'});
  }
  requireValue(title&&Number.isFinite(count)&&count===entries.size,'Drive chưa trả đủ danh sách. Kiểm tra quyền xem hoặc dùng Apps Script để đọc thư mục.');
  return {title,files:[...entries.values()]};
}
async function listing(folder){
  requireValue(folderId(folder));
  const res=await fetch('https://drive.google.com/drive/folders/'+folder+'?hl=en',{
    redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(18000),headers:{Accept:'text/html'}
  });
  requireValue(res.status===200&&res.headers.get('content-type')?.includes('text/html'),
    'Không đọc được thư mục bằng liên kết. Kiểm tra quyền xem hoặc dùng Apps Script.');
  return publicRows(await res.text());
}
export async function syncFolders(store,sourceId,read=listing,now=Date.now()){
  const next=await dueSource(store,now,false);
  if(!next)return;
  const cfg=await store.get('drive/setup')||{};
  const apply=result=>importClass(store,{...next,...result},cfg,now,sourceId);
  try{
    const source=await store.get(importPath+'/c_'+next.classId);
    if(source?.version!==next.version)return;
    const root=await read(next.folder);
    const all=root.files.filter(f=>f.mime==='folder'&&!reserved(cfg,f.id)&&numberOf(f.name));
    if(!all.length)return apply({error:'Chưa tìm thấy thư mục Buổi 1, Buổi 2… bên trong lớp.'});
    all.sort((a,b)=>numberOf(b.name)-numberOf(a.name));
    const start=source.cursor<all.length?source.cursor||0:0;
    const groups=all.map(f=>({title:f.name,id:f.id,files:[]}));
    const batch=groups.slice(start,start+24);
    const failed=[];let children=0;
    for(let index=0;index<batch.length;index+=4){
      await Promise.all(batch.slice(index,index+4).map(async group=>{
        try{
          const entries=(await read(group.id)).files;
          group.files=entries.filter(f=>f.mime!=='folder');
          for(const child of entries.filter(f=>f.mime==='folder'&&/^\d{1,3}$/.test(f.name)&&!reserved(cfg,f.id))){
            if(++children>6){failed.push(group.title);break;}
            const nested=await read(child.id);
            for(const f of nested.files)if(f.mime!=='folder')group.files.push({...f,sub:child.id,subName:child.name});
          }
        }
        catch{failed.push(group.title);}
      }));
    }
    const cursor=start+batch.length<all.length?start+batch.length:0;
    const warning=failed.length?'Không đọc được '+failed.length+' buổi · '+failed.slice(0,3).join(', '):'';
    return apply({groups,name:root.title,warning,cursor});
  }catch(e){
    return apply({error:e.status===400?e.message:'Tạm thời chưa đọc được danh sách trên Drive. Hệ thống sẽ thử lại.'});
  }
}

// The paired Apps Script alone sees Drive identifiers. Never accept a target
// class, title, or file from the browser in place of a validated scan record.
export async function dueClassPages(store,now){
  return list(await store.get(importPath)).sort((a,b)=>(a.lastPage||0)-(b.lastPage||0))
    .flatMap(row=>list(row.pageJobs).filter(j=>j.until>now&&retryState(row,j,now)==='ready').map(job=>({
      ...job,classId:row.classId,folder:row.folder,version:row.version
    }))).slice(0,2);
}

export async function finishClassPage(store,b,cfg,now,sourceId,render=renderDrivePDF){
  const classId=id(b.classId),path=importPath+'/c_'+classId;
  const getJob=row=>row&&row.version===b.version&&row.folder===b.folder&&
    list(row.pageJobs).find(j=>j.token===b.token&&j.id===b.file&&j.until>now);
  const prior=await store.get(path),job=getJob(prior);
  if(!job)return {ignored:true};
  const history='drive/importHistory/c_'+classId+'/f_'+job.id;
  const finish=async(error='')=>{
    await store.transaction(path,row=>{
      if(!getJob(row))return row;
      if(!error)clearAttempt(row,job);
      const message=error&&retryState(row,job,now)==='stopped'?stopped:error;
      return {...row,lastPage:now,pageJobs:list(row.pageJobs).filter(j=>j.token!==job.token),
        pageError:message?clean(job.title+' · '+message,240):row.pageError?.startsWith(job.title+' · ')?'':row.pageError||''};
    });
    return {ok:!error};
  };
  if(!job.previous&&await store.get(history))return finish();
  if([b.folder,job.parent,job.sub].filter(Boolean).some(k=>reserved(cfg,k)))return finish('Thư mục không hợp lệ.');
  if(b.error)return finish(clean(b.error,180));
  // A previous catalog write may have succeeded just before history was saved.
  const mediaId='med_'+await contentVersion([classId,job.id]);
  const existing=job.previous||prior?.renderAttempts?.['f_'+job.id]?
    list(await store.get('catalog/media')):[];
  const linked=m=>m.id===job.previous&&classLink(m,classId)&&sourceId(m.url)===job.id;
  if(job.previous&&!existing.some(linked))return finish();
  if(!job.previous&&existing.some(m=>m.id===mediaId)){
    await store.put(history,true);
    return finish();
  }
  await reserveRender(store,path,job,now,getJob);
  let pages;
  try{pages=await render(store,b.pdf);}
  catch{return finish('Chưa tạo được bản đọc. Kiểm tra định dạng, kích thước và số trang.');}
  const current=await store.request('catalog'),catalog=current.value||{};
  const media=list(catalog.media),sessions=list(catalog.sessions);
  if(!list(catalog.classes).some(c=>String(c.id)===classId))return finish('Lớp đã bị xóa.');
  const stamp=new Date(now).toISOString();
  let draft,index=-1;
  if(job.previous){
    // Replace only the still-matching link. Preserve teacher edits and session placement.
    index=media.findIndex(linked);
    if(index<0)return finish();
    draft=media[index];
  }else{
    if(media.some(m=>m.id===mediaId||sourceId(m.url)===job.id&&assigned(m).some(c=>c===classId||c==='all'))){
      await store.put(history,true);return finish();
    }
    const matches=sessions.filter(r=>String(r.classId)===classId&&numberOf(r.title)===numberOf(job.topic));
    if(matches.length>1||media.length>=1500||(!matches.length&&sessions.length>=1500))return finish('Kiểm tra số buổi hoặc giới hạn học liệu.');
    const session=matches[0]||{id:'ses_'+uuid(),classId,title:job.topic,createdAt:stamp};
    if(!matches.length)sessions.push(session);
    draft={id:mediaId,classId,classIds:[classId],type:'drive_doc',title:job.title,note:'',deadline:'',
      createdAt:stamp,sessionId:session.id,sessionName:session.title,classSessionIds:{[classId]:session.id}};
  }
  if(!getJob(await store.get(path))||(!job.previous&&await store.get(history)))return {ignored:true};
  const file=await savePages(store,pages);
  const item={...draft,...file,url:'',allowDownload:false,updatedAt:stamp};
  media[index<0?media.length:index]=item;
  if(!getJob(await store.get(path))){
    await discardRemoved(store,[item],[]);return {ignored:true};
  }
  try{await store.put('catalog',{...catalog,media,sessions},current.etag);}
  catch(error){
    if(error.status===409)await discardRemoved(store,[item],[]);
    throw error;
  }
  await store.put(history,true);
  return finish();
}
