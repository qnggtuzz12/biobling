import {requireValue,object,id,list,requireAdmin,admin,canAccess,deadlineMs} from './domain.mjs';

// Rebuild a content-only document. Never trust client-supplied markup, URLs or keys in a block.
export function cleanPaper(items,exam){
  const expected=new Set();
  for(const [type,key] of [['mc','mcqKeys'],['tf','tfKeys'],['short','saKeys']]){
    for(const n of Object.keys(exam[key]||{}))expected.add(type+':'+n);
  }
  for(const no of exam.essayNumbers||[])expected.add('essay:'+no);
  requireValue(Array.isArray(items)&&items.length===expected.size,'Số câu không khớp với đáp án.');
  let budget=20000;
  function blocks(input,depth=0){
    requireValue(depth<=4&&Array.isArray(input),'Bố cục Word không hợp lệ.');
    return input.map(b=>{
      requireValue(object(b)&&--budget>=0,'Nội dung đề quá phức tạp.');
      if(typeof b.text==='string'){
        const out={text:b.text};
        for(const k of ['bold','italic','underline'])if(b[k]===true)out[k]=true;
        if(['super','sub'].includes(b.vertical))out.vertical=b.vertical;
        return out;
      }
      if(typeof b.image==='string'){
        requireValue(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(b.image),'Chỉ hỗ trợ ảnh PNG hoặc JPEG nhúng trong Word.');
        return {image:b.image};
      }
      requireValue(Array.isArray(b.table)&&b.table.length>0&&b.table.length<=300,'Bảng không hợp lệ.');
      return {table:b.table.map(row=>{
        requireValue(Array.isArray(row)&&row.length<=64);
        return row.map(cell=>{
          requireValue(object(cell));
          const out={blocks:blocks(cell.blocks||[],depth+1)};
          for(const k of ['colspan','rowspan'])if(Number.isInteger(cell[k])&&cell[k]>1)out[k]=Math.min(cell[k],128);
          return out;
        });
      })};
    });
  }
  function nonempty(input){
    const out=blocks(input);
    requireValue(out.some(b=>b.text?.trim()||b.image||b.table),'Thiếu nội dung câu hỏi hoặc lựa chọn.');
    return out;
  }
  return items.map((q,i)=>{
    requireValue(object(q)&&['mc','tf','short','essay'].includes(q.type)&&Number.isInteger(q.no)&&expected.delete(q.type+':'+q.no),'Số câu trùng hoặc thiếu đáp án.');
    const labels=q.type==='mc'?'ABCD':q.type==='tf'?'abcd':'';
    requireValue(Array.isArray(q.options)&&q.options.length===labels.length,'Câu hỏi chưa đủ lựa chọn.');
    const options=q.options.map((o,j)=>{
      requireValue(object(o)&&o.letter===labels[j],'Sai thứ tự đáp án.');
      return {letter:o.letter,body:nonempty(o.body)};
    });
    return {id:i+1,type:q.type,no:q.no,body:nonempty(q.body),options};
  });
}
export async function saveWord(body,user,store,validateExam){
  requireAdmin(user);
  const exam=validateExam(body.exam,true);
  requireValue(Array.isArray(body.items)&&body.items.length<=200,'Đề cần từ 1 đến 200 câu.');
  const essays=body.items.filter(item=>item?.type==='essay');
  requireValue(essays.length===(exam.essayNumbers?.length||0),'Số câu tự luận không khớp.');
  const current=await store.get('exams/'+exam.code);
  if(current?.studentHidden&&exam.studentHidden===undefined)exam.studentHidden=true;
  if(body.creating===true)requireValue(!current,'Mã đề đã tồn tại. Hãy dùng mã khác.',409);
  else requireValue(body.creating===false&&current?.wordId&&!current.archived&&current.revision===body.revision,'Đề đã thay đổi. Hãy mở lại để sửa.',409);
  const classes=new Set(list(await store.get('catalog/classes')).map(c=>String(c.id)));
  requireValue(exam.targetClassIds.every(k=>classes.has(k)),'Lớp không còn tồn tại. Hãy chọn lại.');
  requireValue(!exam.deadline||deadlineMs(exam.deadline)>Date.now(),'Hạn nộp phải ở tương lai.');
  const paper=JSON.stringify(cleanPaper(body.items,exam));
  // One immutable copy per revision. Snapshots, heartbeats and drafts only carry a reference.
  exam.wordId=exam.revision;
  await store.put('wordPapers/'+exam.wordId,paper);
  await store.transaction('exams/'+exam.code,old=>{
    requireValue(current?old?.revision===current.revision&&!old.archived:!old,'Đề đã thay đổi. Hãy mở lại.',409);
    return exam;
  });
  return {exam};
}
export async function withPaper(store,exam,view){
  if(!exam.wordId)return view;
  const raw=await store.get('wordPapers/'+id(exam.wordId));
  requireValue(typeof raw==='string','Không tìm thấy nội dung đề Word.',503);
  return {...view,wordItems:JSON.parse(raw)};
}
export async function readWord(body,user,store,accounts){
  const code=id(body.code);
  let exam;
  if(body.attemptId){
    const current=admin(user)?null:await store.get('exams/'+code);
    const account=admin(user)&&body.userId!=null?Object.values(accounts).find(a=>String(a.id)===String(body.userId)):user;
    requireValue(account?.uid,'Không có quyền xem lượt thi.',403);
    const attempt=await store.get('attempts/'+account.uid+'/'+id(body.attemptId));
    requireValue(attempt?.result&&attempt.uid===account.uid&&attempt.examCode===code,'Không có quyền xem bài này.',403);
    exam=attempt.examSnapshot;
    if(exam.scope==='free'){
      const row=await store.get('freeLibrary/'+code);
      requireValue(row?.published&&row.examId===exam.wordId&&account.uid===user.uid,'Đề không còn mở.',403);
    }else requireValue(admin(user)||(!current?.studentHidden&&canAccess(user,exam,true)&&(!current||canAccess(user,current,true))),'Không có quyền xem bài này.',403);
  }else{
    requireAdmin(user);
    exam=await store.get('exams/'+code);
    requireValue(exam&&!exam.archived&&(!body.revision||body.revision===exam.revision),'Đề đã thay đổi. Hãy tải lại.',409);
  }
  requireValue(exam.wordId,'Đây không phải đề Word.');
  return withPaper(store,exam,{});
}
