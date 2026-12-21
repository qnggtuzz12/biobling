import {admin,id,object,text,requireAdmin,requireValue,list,HttpError} from './domain.mjs';
import {savePages,readAuthorizedPages} from './documents.mjs';
import {cleanPaper} from './word.mjs';

// Tags belong to the document, independently of its category or quiz topics.
export function cleanTags(values=[]){
  requireValue(Array.isArray(values)&&values.length<=10,'Mỗi tài liệu có tối đa 10 tag.');
  const unique=new Map();
  for(const value of values){
    requireValue(typeof value==='string'&&value.length<=100&&!/[\p{Cc}\p{Cf}]/u.test(value),'Tag không hợp lệ.');
    const label=value.normalize('NFC').trim().replace(/\s+/g,' ');
    requireValue(label.length>0&&label.length<=40,'Tag cần từ 1 đến 40 ký tự.');
    const key=label.toLowerCase();
    if(!unique.has(key))unique.set(key,label);
  }
  return [...unique.values()];
}
export const groups=['THPT 9+','HSG Tỉnh THCS','HSG Tỉnh THPT','Chuyên Sinh'];
export const normalizeGroup=value=>value==='HSG Tỉnh'?groups[1]:value;
export function detectHsg(name,fallback){
  const s=String(name||'').normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
    .replace(/đ/g,'d').replace(/[^a-z0-9]+/g,' ').trim();
  if(!/\b(?:hsg|hoc sinh gioi|olympic)(?=\b|tinh|thpt|thcs|lop|1[012])/.test(s))return '';
  if(/\b(?:vao|tuyen sinh) (?:lop )?10\b/.test(s)&&/\bchuyen\b/.test(s))return groups[3];
  if(/(?:lop|khoi|hsg|tinh)\s*(?:1[012])\b/.test(s))return groups[2];
  if(/(?:lop|khoi|hsg|tinh)\s*[6-9]\b/.test(s))return groups[1];
  if(/thcs\b|\btrung hoc co so\b/.test(s))return groups[1];
  if(/thpt\b|\btrung hoc pho thong\b|\bhsg (?:tinh )?(?:mon )?(?:sinh |sinh hoc )?1[012]\b/.test(s))return groups[2];
  return fallback===groups[2]?groups[2]:groups[1];
}
const key=code=>'freeLibrary/'+id(code);
const available=r=>r?.published===true&&!r.removed;
export function fileTitle(name){
  return name.replace(/\.(pdf|docx)$/i,'').replace(/_+|[-–—]{2,}|(?<!\d)-|-(?!\d)/g,' ').replace(/\s+/g,' ').trim().slice(0,160);
}
function card(row,manage=false){
  const {code,title,group,kind,description='',preview='',questions,minutes,updatedAt}=row;
  const file=f=>f?{type:f.type,size:f.size,...(manage?{name:f.name}:{})}:null;
  return {code,title,tags:row.tags||[],group:normalizeGroup(group),kind,description,preview,questions,minutes,updatedAt,
    hasImage:!!row.imageId,hasPdf:!!row.pdfId,hasRubric:!!(row.answer||row.rubricId),hasExam:!!row.examId,
    main:file(row.main),answer:file(row.answer),allowDownload:row.allowDownload??!row.main};
}
export async function storeFile(store,f){
  requireValue(object(f)&&['pdf','docx'].includes(f.type),'Chọn tệp Word (.docx) hoặc PDF.');
  const name=text(f.name,255,true),data=f.data;
  requireValue(name.toLowerCase().endsWith('.'+f.type)&&typeof data==='string'&&data.length<=8388608&&
    data.length%4===0&&data.startsWith(f.type==='pdf'?'JVBERi0':'UEsDB')&&!/[^A-Za-z0-9+/=]/.test(data),
    'Sai định dạng tệp hoặc tệp vượt quá 6 MB.');
  const size=data.length*3/4-(data.endsWith('==')?2:data.endsWith('=')?1:0);
  const pages=await savePages(store,f.pages);
  try{
    const path='freeResources/'+pages.documentKey;
    if(store.putSilent)await store.putSilent(path,data);else await store.put(path,data);
    return {...pages,name,type:f.type,size};
  }catch(e){await store.put('documentPages/'+pages.documentKey,null);throw e;}
}
async function staged(store,uid,ref){
  const record=await store.get('freeStage/'+id(ref));
  requireValue(record?.uid===uid&&record.until>Date.now(),'Tệp hết hạn, hãy chọn lại.',409);
  return record.file;
}
export async function discardExpiredUploads(store,now){
  const stages=Object.entries(await store.get('freeStage')||{}).filter(([,s])=>s?.until<now-3600000).slice(0,12);
  if(!stages.length)return;
  const used=new Set(list(await store.get('freeLibrary')).flatMap(row=>[row.main?.documentKey,row.answer?.documentKey]));
  const patch={};
  for(const [ref,stage] of stages){
    patch['freeStage/'+id(ref)]=null;
    const doc=stage.file?.documentKey;
    if(doc&&!used.has(doc)){
      patch['documentPages/'+id(doc)]=null;
      patch['freeResources/'+id(doc)]=null;
    }
  }
  await store.patch('',patch);
}
async function setCover(store,row,enabled){
  delete row.imageId;
  if(!enabled)return;
  requireValue(row.main?.type==='pdf','Chỉ bật trang đầu với PDF.');
  const image=await store.get('documentPages/'+id(row.main.documentKey)+'/p1');
  requireValue(image,'Chưa tạo được trang đầu.');
  row.imageId=await upload(store,'freePreviews','data:image/jpeg;base64,'+image);
}
// This is the complete anonymous API. Never serialize a full database record here.
export async function browse(store,code){
  if(code!==null){
    const row=await store.get(key(code));
    requireValue(available(row)&&row.imageId,'Không có bản xem trước.',404);
    return {image:await store.get('freePreviews/'+id(row.imageId))};
  }
  return {items:list(await store.get('freeLibrary')).filter(available).map(r=>card(r))};
}
export async function freeExam(store,code){
  const row=await store.get(key(code));
  requireValue(available(row)&&row.kind==='quiz','Đề không còn mở.',403);
  const exam=await store.get('freeResources/'+id(row.examId));
  requireValue(exam?.scope==='free'&&exam.code===code,'Đề không còn mở.',403);
  return {...exam,title:row.title};
}
export async function freeActive(store,exam){
  const row=await store.get(key(exam.code));
  return available(row)&&row.examId===exam.wordId;
}

async function upload(store,folder,content){
  const ref=crypto.randomUUID();
  await store.put(folder+'/'+ref,content);
  return ref;
}
export async function freeAction(path,b,user,store,validateExam){
  if(['/free/resource','/free/read','/free/page'].includes(path)){
    const row=await store.get(key(b.code));
    requireValue(available(row),'Tài liệu không còn mở.',403);
    const f=b.part==='pdf'?row.main:b.part==='rubric'?row.answer:null;
    requireValue(['pdf','rubric'].includes(b.part));
    if(path!=='/free/resource'){
      requireValue(f?.documentKey,'Tệp không còn trong kho.',404);
      if(path==='/free/read')return {documentKey:f.documentKey,pageCount:f.pageCount,type:f.type,allowDownload:row.allowDownload===true};
      requireValue(b.documentKey===f.documentKey,'Tài liệu đã thay đổi, hãy mở lại.',403);
      return readAuthorizedPages('/documents/page',b,f,store);
    }
    requireValue(row.allowDownload===true||(row.allowDownload===undefined&&!row.main),'Tài liệu này chỉ được xem trên web.',403);
    if(f){
      requireValue(f.documentKey===b.documentKey,'Tài liệu đã thay đổi.',409);
      const data=await store.get('freeResources/'+id(f.documentKey));
      requireValue(typeof data==='string','Không tìm thấy tệp.',404);
      return {data,type:f.type,name:f.name};
    }
    const ref=b.part==='pdf'?row.pdfId:b.part==='rubric'?row.rubricId:null;
    requireValue(ref,'Chưa có tệp này.',404);
    const pdf=await store.get('freeResources/'+id(ref));
    requireValue(typeof pdf==='string','Không tìm thấy tệp.',404);
    return {pdf};
  }
  requireAdmin(user);
  if(path==='/free/upload'){
    const file=await storeFile(store,b);
    const ref=crypto.randomUUID();
    await store.put('freeStage/'+ref,{file,uid:user.uid,until:Date.now()+86400000});
    return {ref};
  }
  if(path==='/free/legacy'){
    const row=await store.get(key(b.code));
    requireValue(row&&!row.removed&&row.version===b.version,'Tài liệu đã thay đổi.',409);
    const ref=b.part==='pdf'?row.pdfId:b.part==='rubric'?row.rubricId:null;
    requireValue(ref,'Tệp đã được thay thế.',409);
    return {pdf:await store.get('freeResources/'+id(ref))};
  }
  if(path==='/free/manage'){
    const rows=list(await store.get('freeLibrary')).filter(r=>!r.removed);
    return {tagSupport:true,items:rows.map(r=>({...card(r,true),published:r.published,version:r.version}))};
  }
  if(path==='/free/state'){
    requireValue(['hide','publish','remove'].includes(b.action));
    await store.transaction(key(b.code),old=>{
      requireValue(old&&!old.removed&&old.version===b.version,'Tài liệu đã thay đổi. Hãy tải lại.',409);
      return {...old,group:normalizeGroup(old.group),published:b.action==='publish',removed:b.action==='remove',version:crypto.randomUUID(),updatedAt:Date.now()};
    });
    return {ok:true};
  }
  if(path!=='/free/save')throw new HttpError(404,'Không tìm thấy thao tác.');
  const code=b.code?id(b.code):'free_'+crypto.randomUUID();
  const old=b.code?await store.get(key(code)):null;
  requireValue(!b.code||old&&!old.removed&&old.version===b.version,'Tài liệu đã thay đổi. Hãy tải lại.',409);
  requireValue(groups.includes(normalizeGroup(b.group))&&['quiz','essay'].includes(b.kind)&&(!old?.examId||b.kind==='quiz'));
  const row={...old,code,tags:cleanTags(b.tags===undefined?old?.tags:b.tags),kind:b.kind,group:normalizeGroup(b.group),title:text(b.title,160,true),description:text(b.description??'',900),
    preview:text(b.preview??'',1400),published:b.published===true,version:crypto.randomUUID(),updatedAt:Date.now()};
  delete row.year;delete row.schoolYear;
  if(b.editor===2){
    requireValue(typeof b.allowDownload==='boolean');
    row.allowDownload=b.allowDownload;
    if(b.mainRef){
      row.main=await staged(store,user.uid,b.mainRef);delete row.pdfId;
    }else if(b.removeMain){delete row.main;delete row.pdfId;}
    if(b.answerRef){
      row.answer=await staged(store,user.uid,b.answerRef);delete row.rubricId;
    }else if(b.removeAnswer){delete row.answer;delete row.rubricId;}
    requireValue(b.allowDownload||(!row.pdfId&&!row.rubricId),'Cần tạo bản đọc cho tệp cũ trước khi giới hạn tải.');
    if(row.main||b.removeMain||!b.cover)await setCover(store,row,b.cover===true);
  }else{
    // Compatibility with already-open v1 editors. Never relax a protected item.
    requireValue(!old?.main&&!old?.answer&&old?.allowDownload!==false,'Hãy tải lại trang để sửa tài liệu.',409);
    for(const name of ['pdf','rubric'])if(b[name]){
    const data=b[name];
    requireValue(typeof data==='string'&&data.length<=8500000&&data.startsWith('JVBERi0')&&/^[A-Za-z0-9+/]+=*$/.test(data),'PDF không hợp lệ hoặc vượt 6 MB.');
    row[name+'Id']=await upload(store,'freeResources',data);
  }
  if(b.image){
    requireValue(!!b.pdf&&typeof b.image==='string'&&b.image.length<=600000&&/^data:image\/jpeg;base64,\/[A-Za-z0-9+/]+=*$/.test(b.image));
    row.imageId=await upload(store,'freePreviews',b.image);
  }else if(b.pdf)delete row.imageId;
  }
  if(b.kind==='quiz'){
    if(b.paper){
      const {exam:input,items}=b.paper;
      requireValue(object(input)&&!input.essayNumbers&&JSON.stringify(b.paper).length<=2400000);
      const exam=validateExam({...input,code,title:row.title,studentHidden:false,deadline:'',practiceOnly:false},true,true);
      const clean=cleanPaper(items,exam);
      const topics={};
      for(const q of clean){
        const k=({mc:'mcq',tf:'tf',short:'sa'})[q.type]+'_'+q.no;
        const tag=b.topics?.[k];
        if(tag)topics[k]=text(tag,100,true);
      }
      row.questions=clean.length;
      row.minutes=exam.isUnlimited?0:exam.timeLimit;
      row.examId=exam.wordId=exam.revision;
      await store.put('wordPapers/'+exam.wordId,JSON.stringify(clean));
      await store.put('freeResources/'+row.examId,{...exam,topics,scope:'free'});
    }
    requireValue(row.examId,'Hãy nhập đề Word và đáp án.');
  }else requireValue(row.main||row.pdfId,'Hãy chọn tệp đề Word hoặc PDF.');
  await store.transaction(key(code),current=>{
    requireValue(old?current?.version===old.version:!current,'Tài liệu đã thay đổi. Hãy tải lại.',409);
    return row;
  });
  if(b.editor===2){
    for(const ref of [b.mainRef,b.answerRef])if(ref)await store.put('freeStage/'+id(ref),null).catch(()=>{});
  }
  return {ok:true,code};
}
