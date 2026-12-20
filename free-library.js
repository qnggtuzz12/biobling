// Guest responses contain only captions and a deliberately published preview.
window.FreeLibrary=(()=>{
  'use strict';
  const root=document.createElement('dialog');
  root.id='freeLibrary';
  root.setAttribute('aria-labelledby','freeHeading');
  document.body.append(root);
  const groups=['THPT 9+','HSG Tỉnh','Chuyên Sinh'];
  const $=id=>document.getElementById(id);
  const make=(tag,value,cls)=>{
    const el=document.createElement(tag);
    if(value!=null)el.textContent=value;
    if(cls)el.className=cls;
    return el;
  };
  const button=(label,fn,cls='')=>{
    const el=make('button',label,cls);
    el.type='button';el.onclick=fn;return el;
  };
  const note=value=>make('p',value,'fl-note');
  const admin=()=>currentUser?.role==='admin';
  const isFree=u=>u?.role==='student'&&!u.classId&&!u.classIds?.length;
  const quiz=r=>r.kind==='quiz';
  const kind=r=>quiz(r)?'Trắc nghiệm':'Tự luận';
  const date=v=>new Date(v).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'});
  const fold=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d');
  let enabled=false,rows=[],selected='',query='',manage=false,version=0,task,userIntent,activePdf;
  function stop(){
    version++;task?.abort();task=new AbortController();
    activePdf?.destroy().catch(()=>{});activePdf=null;
  }
  function dismiss(){stop();root.close();root.replaceChildren();}
  root.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
  function view(title,back){
    stop();
    const head=make('header',null,'fl-bar'),h=make('h2',title);h.id='freeHeading';
    if(back)head.append(button('← Quay lại',back));
    const close=button('×',dismiss,'fl-close');close.setAttribute('aria-label','Đóng kho tài liệu');
    head.append(h,close);
    const box=make('div',null,'fl-body');
    root.replaceChildren(head,box);
    if(!root.open)root.showModal();
    root.scrollTop=0;
    h.tabIndex=-1;h.focus({preventScroll:true});
    return box;
  }
  function error(box,e,retry){
    box.replaceChildren(note(e.message||'Không tải được dữ liệu.'));
    if(retry)box.append(button('Thử lại',retry));
  }
  function contact(label){
    const a=make('a',label,'fl-main');
    a.href='https://web.facebook.com/ngcasta';a.target='_blank';a.rel='noopener noreferrer';
    return a;
  }
  function report(result){
    const box=make('div',null,'fl-report'),wrong=[],blank=[],topics=new Set();
    for(const [part,label] of [['mcq','TN'],['tf','Đ/S'],['sa','TLN']]){
      for(const [q,value] of Object.entries(result.feedback?.[part]||{})){
        for(const [letter,status] of Object.entries(part==='tf'?value:{'':value})){
          if(status==='correct')continue;
          (status==='blank'?blank:wrong).push(label+' '+q+letter);
          topics.add(result.topics?.[part+'_'+q]||({mcq:'Trắc nghiệm',tf:'Đúng / sai',sa:'Trả lời ngắn'})[part]);
        }
      }
    }
    box.append(make('strong',wrong.length||blank.length?'Nội dung cần xem lại':'Bạn đã trả lời đúng tất cả các câu.'));
    if(wrong.length)box.append(note('Câu sai · '+wrong.join(', ')));
    if(blank.length)box.append(note('Bỏ trống · '+blank.join(', ')));
    if(topics.size)box.append(note('Nên ôn lại · '+[...topics].join(' · ')));
    box.append(contact('Nhận tư vấn lộ trình 1:1 với Mentor Quang Tú ↗'));
    return box;
  }
  function feedback(result){
    if(result?.free)$('resultBreakdownText')?.append(report(result));
  }
  function history(box,code){
    const userId=currentUser?.id;
    if(!userId)return;
    const attempts=studentSubmissions.filter(s=>s.free&&String(s.userId)===String(userId)&&(!code||s.examCode===code))
      .sort((a,b)=>Date.parse(b.submittedAt)-Date.parse(a.submittedAt));
    if(!attempts.length)return;
    box.append(make('h3','Lịch sử làm bài'));
    for(const a of attempts){
      const el=make('details',null,'fl-record');
      el.append(make('summary',a.examTitle+' · '+a.score+'/'+a.maxScore+' điểm · '+date(a.submittedAt)));
      el.ontoggle=()=>{
        if(el.open&&el.childElementCount===1)el.append(report(a),button('Xem lại bài làm',()=>{
          dismiss();openReviewExamDirectly(a.examCode,null,a.id);
        }));
      };
      box.append(el);
    }
  }
  async function open(management=false,returnTo=null){
    manage=management&&admin();
    const box=view(manage?'Quản lý kho miễn phí':'Tài liệu miễn phí'),v=version;
    box.append(note('Đang tải danh sách…'));
    try{
      const data=manage?await BioBling.call('/free/manage',{}, {signal:task.signal}):await BioBling.browseFree('',task.signal);
      if(v!==version)return;
      rows=data.items.sort((a,b)=>b.updatedAt-a.updatedAt);
      if(returnTo){
        const item=rows.find(r=>r.code===returnTo.code);
        if(item)return detail(item,returnTo.part);
        box.replaceChildren(note('Tài liệu này không còn được chia sẻ.'),button('Về danh sách',()=>open()));
        return;
      }
      list();
    }catch(e){if(v===version)error(box,e,()=>open(manage,returnTo));}
  }
  function list(){
    const box=view(manage?'Quản lý kho miễn phí':'Tài liệu miễn phí');
    const top=make('div',null,'fl-row');
    if(admin()){
      top.append(button(manage?'Xem như học viên':'Quản lý kho miễn phí',()=>open(!manage)));
      if(manage)top.append(button('+ Thêm tài liệu',()=>edit(),'fl-main'));
    }
    const search=make('input');search.type='search';search.placeholder='Tìm theo tên đề, năm hoặc chủ đề…';
    search.setAttribute('aria-label','Tìm tài liệu');search.value=query;
    const filters=make('div',null,'fl-row'),grid=make('div',null,'fl-grid');
    const count=note('');count.setAttribute('aria-live','polite');
    function draw(){
      grid.replaceChildren();
      for(const b of filters.children)b.setAttribute('aria-pressed',String(b.dataset.group===selected));
      const found=rows.filter(r=>(!selected||r.group===selected)&&fold([r.title,r.description,r.year].join(' ')).includes(fold(query.trim())));
      count.textContent=found.length+' tài liệu';
      for(const row of found){
        const card=make('article',null,'fl-card');
        const badge=make('div',row.group+(row.year?'  ·  '+row.year:''),'fl-tag');
        if(manage&&!row.published)badge.append('  ·  Đang ẩn');
        const name=make('h3',row.title);
        card.append(badge,name,note(kind(row)+(quiz(row)?'  ·  '+row.questions+' câu  ·  '+(row.minutes?row.minutes+' phút':'Không giới hạn'):'  ·  PDF và barem')),make('p',row.description));
        const acts=make('div',null,'fl-row');
        if(row.published!==false)acts.append(button('Xem tài liệu →',()=>detail(row),'fl-main'));
        if(manage)acts.append(button('Sửa',()=>edit(row)),button(row.published?'Ẩn':'Hiện',()=>change(row,row.published?'hide':'publish')),button('Gỡ',()=>change(row,'remove')));
        card.append(acts);grid.append(card);
      }
      if(!found.length)grid.append(note(rows.length?'Chưa có kết quả phù hợp.':'Chưa có tài liệu được đăng.'));
    }
    for(const g of ['',...groups]){
      const b=button(g||'Tất cả',()=>{selected=g;draw();});b.dataset.group=g;filters.append(b);
    }
    search.oninput=()=>{query=search.value;draw();};
    if(top.children.length)box.append(top);
    box.append(search,filters,count,grid);draw();
    if(!manage)history(box);
  }
  async function change(r,action){
    if(action==='remove'&&!confirm('Gỡ “'+r.title+'” khỏi kho? Các lượt đã lưu vẫn được giữ.'))return;
    const v=version;
    try{
      await BioBling.call('/free/state',{code:r.code,version:r.version,action});
      if(v===version)open(true);
    }catch(e){if(v===version)alert(e.message);}
  }
  function detail(row,part){
    const box=view('Xem tài liệu',list),v=version;
    box.append(make('div',row.group+' · '+kind(row)+(row.year?' · '+row.year:''),'fl-tag'),make('h2',row.title),make('p',row.description));
    const actions=make('div',null,'fl-row'),message=note(''),reader=make('div');
    message.setAttribute('role','status');
    async function unlock(type){
      if(!currentUser){
        userIntent={code:row.code,part:type};
        dismiss();openAuthPopup('register');return;
      }
      if(type==='start'){
        const exam={code:row.code,title:row.title,scope:'free',format:'word'};
        dismiss();return startExamRoom(exam,false,readExamDraft(exam));
      }
      for(const b of actions.children)b.disabled=true;
      message.textContent='Đang mở tệp…';
      try{
        const {pdf}=await BioBling.call('/free/resource',{code:row.code,part:type},{signal:task.signal});
        if(v!==version)return;
        const bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0));
        if(type==='pdf'){
          download(bytes,row.title);message.textContent='Đã chuẩn bị tệp PDF.';
          reader.replaceChildren(button('Tải lại PDF',()=>download(bytes,row.title)));
        }else{
          await showRubric(bytes,row,reader,v);
          if(v===version)message.textContent='';
        }
      }catch(e){if(v===version)message.textContent=e.message;}
      finally{if(v===version)for(const b of actions.children)b.disabled=false;}
    }
    if(quiz(row))actions.append(button('Làm đề online',()=>unlock('start'),'fl-main'));
    if(row.hasPdf)actions.append(button('Tải đề PDF',()=>unlock('pdf'),quiz(row)?'':'fl-main'));
    if(row.hasRubric)actions.append(button('Xem đáp án và barem',()=>unlock('rubric')));
    box.append(actions,message,reader);
    if(!currentUser)box.append(note('Đăng nhập Google để mở tài liệu và lưu kết quả miễn phí.'));
    if(row.preview)box.append(make('h3','Xem trước'),make('p',row.preview,'fl-preview'));
    if(row.hasImage){
      const img=make('img');img.alt='Trang đầu của đề';img.className='fl-image';
      box.append(img);
      BioBling.browseFree(row.code,task.signal).then(r=>{if(v===version)img.src=r.image;}).catch(()=>{img.alt='Không tải được bản xem trước.';});
    }
    history(box,row.code);
    if(part==='start'){
      message.textContent='Bạn đã đăng nhập. Bấm Làm đề online khi sẵn sàng tính giờ.';
      actions.firstElementChild.focus();
    }else if(part)unlock(part);
  }
  function download(bytes,name){
    const link=make('a');link.download=name.replace(/[\\/:*?"<>|]/g,'_')+'.pdf';
    link.href=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  async function pdfTask(bytes){
    const lib=await import('/reader/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc='/reader/pdf.worker.min.mjs';
    return lib.getDocument({data:bytes.slice(),isEvalSupported:false,useWasm:false,cMapUrl:'/reader/cmaps/',cMapPacked:true,standardFontDataUrl:'/reader/standard_fonts/'});
  }
  async function pageCanvas(doc,n,width){
    const page=await doc.getPage(n),base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(width/base.width,width*1.6/base.height)});
    const canvas=make('canvas',null,'fl-image');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,background:'#fff'}).promise;
    page.cleanup();return canvas;
  }
  async function showRubric(bytes,row,box,v){
    const task=await pdfTask(bytes);
    if(v!==version)return task.destroy();
    activePdf?.destroy().catch(()=>{});activePdf=task;
    const doc=await task.promise;
    if(v!==version)return;
    const stage=make('div'),nav=make('div',null,'fl-row'),label=note('');
    let n=1;
    const prev=button('← Trước',()=>paint(n-1)),next=button('Sau →',()=>paint(n+1));
    async function paint(i){
      prev.disabled=next.disabled=true;
      try{
        const canvas=await pageCanvas(doc,i,1500);
        if(v!==version)return;
        n=i;stage.replaceChildren(canvas);label.textContent=n+' / '+doc.numPages;
      }catch(e){if(v===version)label.textContent='Không mở được trang.';}
      finally{prev.disabled=n<=1;next.disabled=n>=doc.numPages;}
    }
    nav.append(prev,label,next,button('Tải barem PDF',()=>download(bytes,row.title+' - Barem')));
    box.replaceChildren(make('h3','Đáp án và barem'),nav,stage,contact('Gửi bài làm để Mentor góp ý miễn phí (lần đầu) ↗'));
    await paint(1);
  }
  const fileData=file=>new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('Không đọc được tệp.'));
    reader.readAsDataURL(file);
  });
  function edit(row=null){
    if(!admin())return;
    const box=view(row?'Chỉnh sửa tài liệu':'Thêm tài liệu',list);
    let paper=null;
    const form=make('form',null,'fl-form');
    box.append(form);
    function field(label,name,control,initial=''){
      const el=make('label',label);
      control.name=name;
      if(control.type!=='file')control.value=row?.[name]??initial;
      el.append(control);form.append(el);return control;
    }
    function select(choices){
      const el=make('select');
      for(const [value,label] of choices)el.add(new Option(label,value));
      return el;
    }
    function input(max=160){
      const el=make('input');el.maxLength=max;return el;
    }
    function file(){const el=input();el.type='file';el.accept='application/pdf,.pdf';return el;}
    const type=field('Loại tài liệu','kind',select([['quiz','Trắc nghiệm'],['essay','Tự luận']]),'quiz');
    type.disabled=!!row;
    const group=field('Nhóm','group',select(groups.map(g=>[g,g])),groups[0]);
    const title=field('Tên tài liệu','title',input());title.required=true;
    const year=field('Năm học','year',input(12));
    const description=field('Mô tả công khai','description',make('textarea'));description.required=true;description.maxLength=900;
    const preview=field('Nội dung xem trước công khai','preview',make('textarea'));preview.maxLength=1400;
    preview.placeholder='Ví dụ một câu hỏi mẫu, không kèm đáp án';
    const upload=button(row?.questions?'Thay đề Word và đáp án':'Nhập đề Word và đáp án',()=>{
      const owner=currentUser?.uid;
      window.importFreePaper(title.value,payload=>{
        if(!root.open||!form.isConnected||owner!==currentUser?.uid||!payload)return;
        paper=payload;
        if(!title.value)title.value=paper.exam.title;
        upload.textContent='Đã nhập '+paper.items.length+' câu · Thay đề Word';
        tags.replaceChildren();
        for(const q of paper.items){
          const label=make('label',({mc:'TN',tf:'Đ/S',short:'TLN'})[q.type]+' '+q.no);
          const tag=input(100);tag.dataset.key=({mc:'mcq',tf:'tf',short:'sa'})[q.type]+'_'+q.no;
          tag.placeholder='Ví dụ Di truyền liên kết';label.append(tag);tags.append(label);
        }
        mapping.hidden=false;
      });
    });
    const mapping=make('details'),tags=make('div',null,'fl-tags');
    mapping.append(make('summary','Gắn chuyên đề cho từng câu (tùy chọn)'),tags);mapping.hidden=true;
    form.append(upload,mapping);
    const pdf=field('Đề PDF'+(row?.hasPdf?' · Đã có tệp':''),'pdf',file());
    const rubric=field('Đáp án / barem PDF'+(row?.hasRubric?' · Đã có tệp':''),'rubric',file());
    const image=field('Công khai ảnh trang đầu khi tải PDF mới','cover',input());image.type='checkbox';
    form.append(note('Tối đa 6 MB mỗi PDF. Đề tự luận cần cả hai tệp. Để trống để giữ tệp cũ. Chỉ công khai trang đầu nếu trang đó không chứa đáp án.'));
    const published=field('Hiển thị trong kho','published',input());published.type='checkbox';published.checked=!!row?.published;
    const submit=make('button','Lưu tài liệu','fl-main');submit.type='submit';
    const status=note('');status.setAttribute('role','status');form.append(submit,status);
    type.onchange=()=>{upload.hidden=type.value!=='quiz';mapping.hidden=upload.hidden||!paper;};type.onchange();
    form.onsubmit=async e=>{
      e.preventDefault();
      const v=version;
      submit.disabled=true;status.textContent='Đang kiểm tra tài liệu…';
      try{
        const body={code:row?.code,version:row?.version,kind:type.value,group:group.value,title:title.value,description:description.value,
          year:year.value,preview:preview.value,published:published.checked};
        if(type.value==='quiz'&&paper){
          body.paper=paper;
          body.topics=Object.fromEntries([...tags.querySelectorAll('input')].filter(t=>t.value.trim()).map(t=>[t.dataset.key,t.value.trim()]));
        }
        for(const f of [pdf,rubric]){
          const selected=f.files[0];if(!selected)continue;
          if(selected.size>6*1024*1024)throw Error('Mỗi PDF tối đa 6 MB.');
          if(await selected.slice(0,5).text()!=='%PDF-')throw Error('Hãy chọn đúng tệp PDF.');
          body[f.name]=await fileData(selected);
          if(f===pdf&&image.checked){
            const job=await pdfTask(new Uint8Array(await selected.arrayBuffer()));
            try{
              body.image=(await pageCanvas(await job.promise,1,850)).toDataURL('image/jpeg',0.75);
            }finally{await job.destroy();}
          }
        }
        if(v!==version||!admin())return;
        status.textContent='Đang lưu…';
        await BioBling.call('/free/save',body);
        if(v===version){selected='';query='';open(true);}
      }catch(err){if(v===version)status.textContent=err.message;}
      finally{submit.disabled=false;}
    };
  }
  function account(user,was){
    if(was?.uid&&(was.uid!==user?.uid||was.role!==user?.role)){
      userIntent=null;dismiss();rows=[];query='';selected='';
      $('resultBreakdownText')?.querySelector('.fl-report')?.remove();
    }
    $('bbFreeStart').hidden=!enabled||!isFree(user);
  }
  function resume(){
    if(!userIntent||!currentUser)return;
    const next=userIntent;userIntent=null;
    open(false,next);
  }
  function enable(){
    enabled=true;
    const title=$('bbJoinTitle');
    title.textContent='Học miễn phí ngay sau khi đăng ký';
    title.nextElementSibling.textContent='Dùng Google để vào kho miễn phí. Giảng viên sẽ thêm bạn vào lớp chính thức sau khi xác nhận.';
    document.querySelectorAll('.bb-open').forEach(b=>{
      b.hidden=false;b.onclick=()=>open(false);
    });
    account(currentUser);
  }
  // An older Worker still requires account approval. Keep that UI until the release is active.
  fetch(window.BIOBLING_API_URL+'/health',{credentials:'omit',redirect:'error',cache:'no-store'})
    .then(r=>r.json()).then(data=>{if(data.freeLibrary)enable();}).catch(()=>{});
  return {account,resume,feedback,returnToList(){if(enabled&&currentUser)open();},cancel(){userIntent=null;}};
})();
