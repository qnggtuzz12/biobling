import {HttpError,requireValue,object,id,list,canAccess,requireAdmin,httpsUrl} from './domain.mjs';

const unsupported='Không lấy được bản PDF từ Google. Hãy xuất PDF rồi chọn tệp trên máy, không cần mở quyền chia sẻ.';
const modified='Tài liệu đã thay đổi. Hãy tải lại danh sách rồi thử lại.';
const missing='Tài liệu đã đóng hoặc bạn không còn quyền xem.';
const maxSource=15*1024*1024;
const pagePath=key=>'documentPages/'+id(key);

// Google is contacted only during an explicit import by an approved instructor.
// Construct a known PDF endpoint; never relay arbitrary URLs, cookies or credentials.
export function exportUrl(raw){
  const url=new URL(httpsUrl(raw));
  const path=url.pathname, host=url.hostname;
  const bad=()=>{throw new HttpError(400,unsupported);};
  if(url.port)bad();
  let target;
  if(host==='docs.google.com'){
    const m=path.match(/^\/(document|presentation|spreadsheets)\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{3,200})(?:\/|$)/);
    if(!m)bad();
    target=new URL('https://docs.google.com/'+m[1]+'/d/'+m[2]+(m[1]==='presentation'?'/export/pdf':'/export?format=pdf'));
  }else if(host==='drive.google.com'){
    const file=path.match(/^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/)?.[1]||url.searchParams.get('id');
    if(!file||!/^[\w-]{3,200}$/.test(file))bad();
    target=new URL('https://drive.usercontent.google.com/download?export=download&id='+file);
  }else bad();
  const resource=url.searchParams.get('resourcekey');
  if(resource&&/^[\w-]{1,200}$/.test(resource))target.searchParams.set('resourcekey',resource);
  return target;
}
export async function importSource(raw,fetcher=fetch){
  let url=exportUrl(raw);
  const timeout=AbortSignal.timeout(25000);
  try{
    for(let hop=0;hop<5;hop++){
      const r=await fetcher(url.href,{method:'GET',redirect:'manual',credentials:'omit',signal:timeout});
      if([301,302,303,307,308].includes(r.status)){
        await r.body?.cancel();
        const next=new URL(r.headers.get('Location'),url);
        requireValue(next.protocol==='https:'&&!next.username&&!next.password&&!next.port&&
          (['drive.usercontent.google.com','docs.google.com'].includes(next.hostname)||
           next.hostname.endsWith('.googleusercontent.com')),unsupported);
        url=next;continue;
      }
      if(!r.ok||!r.body||Number(r.headers.get('Content-Length'))>maxSource){
        await r.body?.cancel();throw new HttpError(400,unsupported);
      }
      const reader=r.body.getReader();
      let total=0,carry=new Uint8Array(0),out=[];
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        total+=value.length;
        if(total>maxSource){await reader.cancel();throw new HttpError(413,'Tệp vượt 15 MB. Hãy chia nhỏ tài liệu.');}
        const bytes=new Uint8Array(carry.length+value.length);
        bytes.set(carry);bytes.set(value,carry.length);
        let i=0;
        if(!out.length&&bytes.length>=5&&String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-'){
          await reader.cancel();throw new HttpError(400,unsupported);
        }
        if(bytes.length>=5)for(;i+3<=bytes.length;){
          const end=i+Math.min(12288,Math.floor((bytes.length-i)/3)*3);
          out.push(btoa(String.fromCharCode(...bytes.subarray(i,end))));i=end;
        }
        carry=bytes.slice(i);
      }
      requireValue(total>5,unsupported);
      if(carry.length)out.push(btoa(String.fromCharCode(...carry)));
      return {pdf:out.join('')};
    }
  }catch(error){if(error instanceof HttpError)throw error;}
  throw new HttpError(400,unsupported);
}

export function documentForStudent(item){
  if(!item.documentKey)return item;
  const {id,type,title,note,classId,classIds,sessionId,sessionName,classSessionIds,deadline,createdAt,updatedAt,documentKey,pageCount,allowDownload}=item;
  return {id,type,title,note,classId,classIds,sessionId,sessionName,classSessionIds,deadline,createdAt,updatedAt,documentKey,pageCount,allowDownload:allowDownload===true};
}
export function validateMedia(row){
  if(!row.documentKey){
    requireValue(row.allowDownload===undefined&&row.pageCount===undefined,'Tài liệu chưa có bản đọc nội bộ.');
    httpsUrl(row.url);return;
  }
  id(row.documentKey);
  requireValue(row.type==='drive_doc'&&typeof row.allowDownload==='boolean'&&
    Number.isInteger(row.pageCount)&&row.pageCount>0&&row.pageCount<=120);
  if(row.url)httpsUrl(row.url);
}
export function guardCatalog(rows,previous){
  const byId=new Map(list(previous).map(m=>[String(m.id),m]));
  for(const m of rows){
    const old=byId.get(String(m.id));
    if(!m.documentKey&&!old?.documentKey)continue;
    requireValue(old?.documentKey===m.documentKey&&old.pageCount===m.pageCount&&
      old.allowDownload===m.allowDownload&&old.url===m.url,modified,409);
  }
}
export async function discardRemoved(store,previous,rows){
  const keep=new Set(rows.map(m=>m.documentKey));
  for(const m of list(previous)){
    if(m.documentKey&&!keep.has(m.documentKey)){
      // Pages are inaccessible once the catalog no longer references this version.
      try{await store.put(pagePath(m.documentKey),null);}catch{console.warn('Document cleanup deferred');}
    }
  }
}
export function validatePages(pages){
    requireValue(Array.isArray(pages)&&pages.length>=1&&pages.length<=120,'Hãy chọn PDF từ 1 đến 120 trang.');
    let size=0;
    for(const page of pages){
      requireValue(typeof page==='string'&&page.length>=32&&page.length<=1500000&&page.startsWith('/9j/')&&
        page.length%4===0&&!/[^A-Za-z0-9+/=]/.test(page),'Trang tài liệu không hợp lệ.');
      size+=page.length;
    }
    requireValue(size<=10000000,'Bản đọc quá lớn. Hãy chia nhỏ tài liệu.',413);
}
export async function savePages(store,pages){
  validatePages(pages);
  const documentKey=crypto.randomUUID();
  const data=Object.fromEntries(pages.map((p,i)=>['p'+(i+1),p]));
  if(store.putSilent)await store.putSilent(pagePath(documentKey),data);
  else await store.put(pagePath(documentKey),data);
  return {documentKey,pageCount:pages.length};
}
async function publish(store,body,validateCatalog){
  const {item,pages,editing}=body;
  requireValue(object(item)&&item.type==='drive_doc'&&typeof item.allowDownload==='boolean'&&typeof editing==='boolean');
  const mediaId=id(item.id);
  const current=await store.request('catalog/media');
  const rows=list(current.value);
  const old=rows.find(m=>String(m.id)===mediaId);
  requireValue(!old?.driveKey,'Không thể đổi video riêng tư thành tài liệu.');
  requireValue(editing?old&&(old.updatedAt||'')===body.expectedUpdatedAt&&(old.documentKey||'')===body.expectedKey:!old,modified,409);
  if(pages!==undefined){
    validatePages(pages);
  }else requireValue(old?.documentKey&&(old.url||'')===(item.url||''),'Hãy chọn bản PDF để tạo bản đọc mới.');
  const documentKey=pages?crypto.randomUUID():old.documentKey;
  const now=new Date().toISOString();
  const next={id:mediaId,type:'drive_doc',title:item.title,note:item.note||'',classId:item.classId,
    classIds:item.classIds,sessionId:item.sessionId,sessionName:item.sessionName,classSessionIds:item.classSessionIds,
    deadline:item.deadline||'',url:item.url||'',createdAt:old?.createdAt||now,updatedAt:now,
    documentKey,pageCount:pages?pages.length:old.pageCount,allowDownload:item.allowDownload};
  const after=old?rows.map(m=>m===old?next:m):[next,...rows];
  validateCatalog('media',after);
  // Never publish a half-uploaded version. A stale editor cannot replace a newer catalog.
  if(pages){
    const data=Object.fromEntries(pages.map((p,i)=>['p'+(i+1),p]));
    if(store.putSilent)await store.putSilent(pagePath(documentKey),data);
    else await store.put(pagePath(documentKey),data);
  }
  try{await store.put('catalog/media',after,current.etag);}
  catch(error){
    if(pages&&error.status===409)await discardRemoved(store,[next],[]);
    throw error;
  }
  if(old&&pages)await discardRemoved(store,[old],after);
  return {ok:true,documentKey,pageCount:next.pageCount};
}
export async function documents(path,body,user,store,validateCatalog){
  if(path==='/documents/source'||path==='/documents/publish'){
    requireAdmin(user);
    if(path==='/documents/source')return importSource(body.url);
    return publish(store,body,validateCatalog);
  }
  throw new HttpError(404,'Không tìm thấy tài liệu.');
}

// Only immutable JPEG bytes are reusable. Every read rechecks the live account,
// class, document version and policy first. A new PDF always gets a new UUID.
const hotPages=new Map();
const maxChars=3000000;
let pageChars=0;
async function pageImage(store,path){
  const database=store.env?.FIREBASE_DATABASE;
  if(!database)return store.get(path);
  const key=database+'|'+path,now=Date.now();
  const evict=k=>{pageChars-=hotPages.get(k).image.length;hotPages.delete(k);};
  for(const [k,entry] of hotPages)if(entry.until<=now)evict(k);
  const hit=hotPages.get(key);
  if(hit)return hit.image;
  const image=await store.get(path);
  if(typeof image==='string'&&image.length<=maxChars&&!hotPages.has(key)){
    while(pageChars+image.length>maxChars)evict(hotPages.keys().next().value);
    hotPages.set(key,{image,until:now+60000});
    pageChars+=image.length;
  }
  return image;
}

export async function readDocument(path,body,user,store,media){
  requireValue(path==='/documents/page'||path==='/documents/download','Không tìm thấy tài liệu.',404);
  const mediaId=id(body.id);
  const item=list(media).find(m=>String(m.id)===mediaId);
  requireValue(item?.type==='drive_doc'&&item.documentKey&&item.documentKey===body.documentKey&&canAccess(user,item),missing,403);
  return readAuthorizedPages(path,body,item,store);
}
// The caller has resolved the current item and checked membership or free publication.
export async function readAuthorizedPages(path,body,item,store){
  const base=pagePath(item.documentKey);
  if(path==='/documents/download'){
    requireValue(item.allowDownload===true,'Giảng viên chỉ cho phép xem tài liệu này trên BioBling.',403);
    const data=await store.get(base);
    const pages=Array.from({length:item.pageCount},(_,i)=>data?.['p'+(i+1)]);
    requireValue(pages.every(Boolean),missing,404);
    return {pages};
  }
  requireValue(Number.isInteger(body.page)&&body.page>=1&&body.page<=item.pageCount,'Số trang không hợp lệ.');
  const image=await pageImage(store,base+'/p'+body.page);
  requireValue(image,missing,404);
  return {image};
}
