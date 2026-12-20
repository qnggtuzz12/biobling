import {admin,id,object,text,requireAdmin,requireValue,list,HttpError} from './domain.mjs';
import {cleanPaper} from './word.mjs';

const groups=['THPT 9+','HSG Tỉnh','Chuyên Sinh'];
const key=code=>'freeLibrary/'+id(code);
const available=r=>r?.published===true&&!r.removed;
function card(row){
  const {code,title,group,kind,description,year,preview,questions,minutes,updatedAt}=row;
  return {code,title,group,kind,description,year,preview,questions,minutes,updatedAt,
    hasImage:!!row.imageId,hasPdf:!!row.pdfId,hasRubric:!!row.rubricId};
}
// This is the complete anonymous API. Never serialize a full database record here.
export async function browse(store,code){
  if(code!==null){
    const row=await store.get(key(code));
    requireValue(available(row)&&row.imageId,'Không có bản xem trước.',404);
    return {image:await store.get('freePreviews/'+id(row.imageId))};
  }
  return {items:list(await store.get('freeLibrary')).filter(available).map(card)};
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
  if(path==='/free/resource'){
    const row=await store.get(key(b.code));
    requireValue(available(row),'Tài liệu không còn mở.',403);
    const ref=b.part==='pdf'?row.pdfId:b.part==='rubric'?row.rubricId:null;
    requireValue(ref,'Chưa có tệp này.',404);
    const pdf=await store.get('freeResources/'+id(ref));
    requireValue(typeof pdf==='string','Không tìm thấy tệp.',404);
    return {pdf};
  }
  requireAdmin(user);
  if(path==='/free/manage'){
    const rows=list(await store.get('freeLibrary')).filter(r=>!r.removed);
    return {items:rows.map(r=>({...card(r),published:r.published,version:r.version}))};
  }
  if(path==='/free/state'){
    requireValue(['hide','publish','remove'].includes(b.action));
    await store.transaction(key(b.code),old=>{
      requireValue(old&&!old.removed&&old.version===b.version,'Tài liệu đã thay đổi. Hãy tải lại.',409);
      return {...old,published:b.action==='publish',removed:b.action==='remove',version:crypto.randomUUID(),updatedAt:Date.now()};
    });
    return {ok:true};
  }
  if(path!=='/free/save')throw new HttpError(404,'Không tìm thấy thao tác.');
  const code=b.code?id(b.code):'free_'+crypto.randomUUID();
  const old=b.code?await store.get(key(code)):null;
  requireValue(!b.code||old&&!old.removed&&old.version===b.version,'Tài liệu đã thay đổi. Hãy tải lại.',409);
  requireValue(groups.includes(b.group)&&['quiz','essay'].includes(b.kind)&&(!old||old.kind===b.kind));
  const row={...old,code,kind:b.kind,group:b.group,title:text(b.title,160,true),description:text(b.description,900,true),
    preview:text(b.preview,1400),year:text(b.year,12),published:b.published===true,version:crypto.randomUUID(),updatedAt:Date.now()};
  for(const name of ['pdf','rubric'])if(b[name]){
    const data=b[name];
    requireValue(typeof data==='string'&&data.length<=8500000&&data.startsWith('JVBERi0')&&/^[A-Za-z0-9+/]+=*$/.test(data),'PDF không hợp lệ hoặc vượt 6 MB.');
    row[name+'Id']=await upload(store,'freeResources',data);
  }
  if(b.image){
    requireValue(!!b.pdf&&typeof b.image==='string'&&b.image.length<=600000&&/^data:image\/jpeg;base64,\/[A-Za-z0-9+/]+=*$/.test(b.image));
    row.imageId=await upload(store,'freePreviews',b.image);
  }else if(b.pdf)delete row.imageId;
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
  }else requireValue(row.pdfId&&row.rubricId,'Cần có cả đề PDF và barem.');
  requireValue(row.imageId||row.preview,'Hãy thêm nội dung xem trước.');
  await store.transaction(key(code),current=>{
    requireValue(old?current?.version===old.version:!current,'Tài liệu đã thay đổi. Hãy tải lại.',409);
    return row;
  });
  return {ok:true,code};
}
