import {assigned,id,list,object,requireValue} from './domain.mjs';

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
      else rows[key]={...row,due:0,version:uuid(),...(['secure','folder'].includes(body.action)?{privateFolder:true,manageAccess:true,folderAccess:body.action==='folder',cursor:0}:{})};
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
  const row=list(await store.get(importPath)).filter(s=>s.due<=now&&!!s.privateFolder===viaAccount).sort((a,b)=>a.due-b.due)[0];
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
function classify(groups,media,sessions,seen,row,sourceId,now,cfg){
  const {classId}=row;
  const counts={videos:0,documents:0,added:0,newSessions:0,ignored:0,issues:[]};
  const issue=msg=>{counts.ignored++;if(counts.issues.length<6)counts.issues.push(clean(msg,180));};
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
  const links=[],added={},stamp=new Date(now).toISOString();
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
      if(!kind){issue('Chưa hỗ trợ · '+clean(f.name));continue;}
      if(kind==='Video')counts.videos++;else counts.documents++;
      if(row.manageAccess)links.push({file:f.id,parent:g.id,sub:f.sub||''});
      const fileKey='f_'+f.id;
      if(seen?.[fileKey]||added[fileKey])continue;
      if(row.baseline||used.has(f.id)){added[fileKey]=true;continue;}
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
  return {added,counts,links};
}
// One conditional catalog write keeps the session and its materials together.
export async function importClass(store,body,cfg,now,sourceId){
  const classId=id(body.classId),path=importPath+'/c_'+classId;
  const row=await store.get(path);
  if(!row||!!row.privateFolder!==(body.op==='scan')||row.version!==body.version||row.folder!==body.folder)return {ignored:true};
  const save=async report=>store.transaction(path,latest=>{
    if(!latest||latest.version!==row.version)return latest;
    return {...latest,...report,lastScan:now,due:now+300000};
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
  const {added,counts,links}=classify(body.groups,media,sessions,seen,row,sourceId,now,cfg);
  if((await store.get(path))?.version!==row.version)return {ignored:true};
  if(counts.added){
    await store.put('catalog',{...catalog,media,sessions},current.etag);
  }
  // Remember even removed links. A later scan never resurrects a teacher's deletion.
  if(Object.keys(added).length)await store.patch(history,added);
  if(row.manageAccess)await store.put('drive/sourceFiles/c_'+classId,{folder:row.folder,links});
  await save({...counts,baseline:!!row.baseline&&!!(body.cursor||body.warning),error:body.warning?clean(body.warning):'',cursor:body.cursor||0,name:room.name,folderName:clean(body.name),total:(row.total||0)+counts.added});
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
