// Published copies are static. Google links and the original PDF stay out of the student reader.
window.DocumentReader=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const activeForms=new WeakMap();
  let active=null,session=0;
  const fields=form=>({
    type:form.querySelector('#mediaTypeSelect,#editMediaType'),
    url:form.querySelector('#mediaUrl,#editMediaUrl'),
    box:form.querySelector('.doc-access'),choice:form.querySelector('.doc-choice'),
    file:form.querySelector('.doc-local'),status:form.querySelector('.doc-saving')
  });
  const enabled=form=>{
    const {type,choice}=fields(form);
    return type.value==='drive_doc'&&choice.value!=='legacy';
  };
  const message=(form,text='',error=false)=>{
    const {status}=fields(form);
    status.hidden=!text;status.textContent=text;status.classList.toggle('is-error',error);
  };
  function sync(form){
    const {box,choice,url,type,file}=fields(form);
    const item=activeForms.get(form);
    const doc=type.value==='drive_doc',on=enabled(form);
    box.hidden=!doc;
    box.querySelector('.doc-source').hidden=!on;
    box.querySelector('.doc-remove').hidden=!file.files.length;
    const local=on&&!!file.files.length;
    box.querySelector('.doc-pick').textContent=file.files[0]?.name||'Chọn tệp PDF';
    const reimport=box.querySelector('.doc-reimport');
    if(reimport)reimport.hidden=local||!item?.documentKey||!item.url||url.value.trim()!==item.url;
    url.disabled=local;
    url.required=!on;
    const test=form.querySelector('button[onclick="previewDraftMediaUrl()"]');
    if(test)test.hidden=local||!!item?.documentKey&&!url.value;
    const hint=form.querySelector('#mediaUrlCheckHint');
    if(hint)hint.hidden=on;
    box.querySelector('.doc-hint').textContent=!on?'Học viên có thể mở liên kết gốc. Google quyết định quyền tải.':
      (choice.value==='download'?'Tải bản PDF gồm các trang đã đăng. ':'Học viên xem từng trang, không có nút tải. ')+
      (item?.documentKey?'Giữ nguyên nguồn để chỉ đổi quyền.':'Bản đọc không tự cập nhật khi bạn sửa trên Google.');
    box.querySelector('.doc-source label:first-child').textContent=item?.documentKey?'Thay bản đọc bằng PDF (tùy chọn)':'Hoặc chọn PDF trên máy';
  }
  function setup(form,item=null){
    const {choice,type,file}=fields(form);
    activeForms.set(form,item);
    file.value='';
    const reimport=form.querySelector('.doc-reimport input');
    if(reimport)reimport.checked=false;
    type.disabled=!!item?.documentKey;
    const old=!!item&&!item.documentKey&&item.type==='drive_doc';
    choice.querySelector('[value=legacy]').hidden=!old;
    choice.value=old?'legacy':item?.allowDownload===true?'download':'view';
    if(!form._readerEvents){
      form._readerEvents=true;
      fields(form).url.addEventListener('input',()=>sync(form));
      form.addEventListener('change',event=>{
        if(![choice,file,type].includes(event.target))return;
        message(form);
        if(event.target===file&&file.files[0]){
          const title=form.querySelector('#mediaTitle,#editMediaTitle');
          if(!title.value.trim())title.value=file.files[0].name.replace(/\.pdf$/i,'');
        }
        sync(form);
      });
      form.querySelector('.doc-remove').onclick=()=>{file.value='';sync(form);message(form);};
      form.addEventListener('reset',()=>queueMicrotask(()=>setup(form)));
    }
    message(form);sync(form);
  }
  // No PDF parser is loaded while browsing the catalog or viewing a document.
  async function render(bytes,progress,check){
    if(bytes.byteLength>15*1024*1024)throw Error('Tệp vượt 15 MB. Hãy chia nhỏ tài liệu.');
    if(String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-')throw Error('Hãy chọn tệp PDF hợp lệ.');
    const pdfjs=await import('/reader/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc='/reader/pdf.worker.min.mjs';
    const task=pdfjs.getDocument({data:bytes,isEvalSupported:false,useWasm:false,
      cMapUrl:'/reader/cmaps/',cMapPacked:true,standardFontDataUrl:'/reader/standard_fonts/',wasmUrl:'/reader/wasm/'});
    const canvas=document.createElement('canvas'),pages=[];
    let size=0;
    try{
      const doc=await task.promise;
      if(doc.numPages>120)throw Error('Hãy chia tài liệu thành các phần tối đa 120 trang.');
      for(let n=1;n<=doc.numPages;n++){
        check();progress('Đang tạo bản đọc · Trang '+n+' / '+doc.numPages);
        const page=await doc.getPage(n);
        const {width,height}=page.getViewport({scale:1});
        const scale=Math.min(2100/Math.max(width,height),1600/width);
        const viewport=page.getViewport({scale});
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        if(!(canvas.width>0&&canvas.height>0))throw Error('Trang '+n+' có kích thước không hợp lệ.');
        await page.render({canvas,canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#fff'}).promise;
        const budget=(10000000-size)/(doc.numPages-n+1);
        let image=canvas.toDataURL('image/jpeg',0.86).split(',')[1];
        if(image.length>Math.max(budget,145000)||image.length>1500000)
          image=canvas.toDataURL('image/jpeg',0.73).split(',')[1];
        if(!image||image.length>1500000||(size+=image.length)>10000000)throw Error('Bản đọc quá lớn. Hãy chia PDF thành nhiều phần nhỏ hơn.');
        pages.push(image);page.cleanup();
      }
      return pages;
    }catch(error){
      if(error.name==='PasswordException')throw Error('Hãy chọn bản PDF không đặt mật khẩu.');
      if(error.name==='InvalidPDFException')throw Error('Không đọc được PDF. Hãy xuất tệp mới rồi thử lại.');
      throw error;
    }finally{canvas.width=0;await task.destroy();}
  }
  const decode=b64=>Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  async function save(form,item){
    const {choice,file,url}=fields(form),old=activeForms.get(form);
    const account=currentUser?.uid,initial=session;
    const check=()=>{
      if(initial!==session||!account||currentUser?.uid!==account||currentUser?.role!=='admin'||!form.isConnected||activeForms.get(form)!==old)throw Error('Phiên chỉnh sửa đã thay đổi.');
    };
    check();
    const local=file.files[0];
    const same=old?.documentKey&&!local&&!form.querySelector('.doc-reimport:not([hidden]) input:checked')&&url.value.trim()===(old.url||'');
    if(!same&&!local&&!item.url)throw Error('Dán liên kết Google hoặc chọn tệp PDF trên máy.');
    if(local&&local.size>15*1024*1024)throw Error('Hãy chọn tệp PDF tối đa 15 MB.');
    if(local)item.url='';
    item.allowDownload=choice.value==='download';
    const progress=text=>{check();message(form,text);};
    const body={item,editing:!!old,expectedUpdatedAt:old?.updatedAt||'',expectedKey:old?.documentKey||''};
    const locked=Array.from(form.querySelectorAll('input,select,button,textarea')).filter(el=>!el.disabled);
    locked.forEach(el=>el.disabled=true);
    try{
      progress('Đang kiểm tra quyền đăng tài liệu…');
      const api=await BioBling.call('/health');
      if(!api?.documentReader)throw Error('Máy chủ chưa bật trình đọc. Tài liệu chưa được đăng. Hãy cập nhật máy chủ và thử lại.');
      if(!same){
        progress(local?'Đang đọc PDF…':'Đang lấy bản PDF từ Google…');
        const bytes=local?new Uint8Array(await local.arrayBuffer()):decode((await BioBling.call('/documents/source',{url:item.url})).pdf);
        check();body.pages=await render(bytes,progress,check);
      }
      progress('Đang lưu bản đọc và quyền tải…');
      await BioBling.call('/documents/publish',body);
      check();await BioBling.refresh({after:true});check();
      message(form);
    }finally{
      locked.forEach(el=>el.disabled=false);
      if(form.isConnected)sync(form);
    }
  }
  function report(form,error){
    if(!currentUser||!form.isConnected)return;
    message(form,error.message||'Chưa đăng được tài liệu. Hãy thử lại.',true);
    fields(form).status.scrollIntoView({block:'nearest'});
  }
  const root=$('bbReader'),stage=$('readerStage'),status=$('readerStatus'),download=$('readerDownload');
  function controls(s){
    $('readerPrev').disabled=s.page<=1;
    $('readerNext').disabled=s.page>=s.count;
    $('readerPage').value=s.page;$('readerPage').max=s.count;
    $('readerTotal').textContent='/ '+s.count;
    $('readerFit').textContent=s.zoom+'%';
    $('readerMinus').disabled=s.zoom<=50;$('readerPlus').disabled=s.zoom>=300;
    stage.style.setProperty('--page-scale',String(s.zoom/100));
  }
  function notice(text,retry){
    status.hidden=!text;status.textContent=text;
    if(retry){
      const button=document.createElement('button');
      button.type='button';button.textContent='Thử lại';button.onclick=retry;status.append(' ',button);
    }
  }
  function failure(error,retry){
    if([401,403,404].includes(error.status)){
      closeDocViewer();showToast(error.message);BioBling.refresh({after:true}).catch(()=>{});return;
    }
    notice('Chưa tải được tài liệu. Kiểm tra kết nối rồi thử lại.',retry);
  }
  async function showPage(n){
    const s=active;
    if(!s)return;
    if(!Number.isInteger(n)||n<1||n>s.count){controls(s);return;}
    s.controller?.abort();
    const controller=s.controller=new AbortController();
    s.page=n;controls(s);stage.replaceChildren();stage.scrollTo(0,0);
    notice('Đang tải trang '+n+'…');
    try{
      const picture=s.images.get(n)||new Image();
      if(!picture.src){
        const {image}=await BioBling.call('/documents/page',{...s.ref,page:n},{signal:controller.signal});
        if(active!==s||controller.signal.aborted)return;
        picture.alt='Trang '+n+' / '+s.count;
        picture.draggable=false;picture.src='data:image/jpeg;base64,'+image;
        await picture.decode();
      }
      if(active!==s||controller.signal.aborted)return;
      s.images.set(n,picture);
      for(const k of s.images.keys())if(Math.abs(k-n)>1)s.images.delete(k);
      stage.replaceChildren(picture);notice('');
    }catch(error){if(active===s&&!controller.signal.aborted)failure(error,()=>showPage(n));}
  }
  function close(){
    if(!active)return;
    active.controller?.abort();active.saving?.abort();active.images.clear();active=null;
    root.hidden=true;stage.replaceChildren();notice('');
    $('docViewerIframe').hidden=false;$('btnDocViewerNewTab').hidden=false;
  }
  function matches(item){
    if(active)return item.documentKey===active.ref.documentKey&&item.allowDownload===active.allowed&&
      item.type==='drive_doc'&&active.updatedAt===item.updatedAt;
    return !item.documentKey&&safeWebUrl(item.url)===$('btnDocViewerNewTab').getAttribute('href');
  }
  function open(item){
    closeDocViewer();
    const allowed=item.allowDownload===true;
    openMediaId=String(item.id);
    active={allowed,ref:{id:openMediaId,documentKey:item.documentKey},updatedAt:item.updatedAt,
      title:item.title,count:item.pageCount,images:new Map(),zoom:100,page:1};
    root.hidden=false;$('docViewerIframe').hidden=true;
    $('btnDocViewerNewTab').hidden=true;
    $('docViewerTitle').textContent=item.title;
    download.hidden=!allowed;download.disabled=false;download.textContent='Tải PDF';$('readerViewOnly').hidden=allowed;
    $('docViewerModal').classList.add('open');document.body.style.overflow='hidden';
    showPage(1);stage.focus({preventScroll:true});
  }
  download.onclick=async()=>{
    const s=active;if(!s?.allowed||download.disabled)return;
    download.disabled=true;download.textContent='Đang tạo…';
    const controller=s.saving=new AbortController();
    try{
      const {pages}=await BioBling.call('/documents/download',s.ref,{signal:controller.signal});
      if(active!==s)return;
      const {PDFDocument}=await import('/reader/pdf-lib.js');
      const doc=await PDFDocument.create();
      doc.setTitle(s.title);
      for(const image of pages){
        if(active!==s)return;
        const jpg=await doc.embedJpg(decode(image));
        const scale=842/Math.max(jpg.width,jpg.height),width=jpg.width*scale,height=jpg.height*scale;
        doc.addPage([width,height]).drawImage(jpg,{x:0,y:0,width,height});
      }
      const bytes=await doc.save();
      if(active!==s)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
      link.download=(s.title.replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'').slice(0,110)||'BioBling')+'.pdf';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch(error){if(active===s)failure(error,()=>download.click());}
    finally{if(active===s){download.textContent='Tải PDF';download.disabled=false;}}
  };
  $('readerPrev').onclick=()=>showPage(active.page-1);
  $('readerNext').onclick=()=>showPage(active.page+1);
  $('readerPage').onchange=e=>showPage(e.target.valueAsNumber);
  $('readerPage').onkeydown=e=>{if(e.key==='Enter')e.target.blur();};
  const zoom=value=>{active.zoom=Math.max(50,Math.min(300,value));controls(active);};
  $('readerPlus').onclick=()=>zoom(active.zoom+25);
  $('readerMinus').onclick=()=>zoom(active.zoom-25);
  $('readerFit').onclick=()=>zoom(100);
  document.addEventListener('keydown',e=>{
    if(!active||e.target.tagName==='INPUT'||e.altKey||e.metaKey||e.ctrlKey)return;
    if(e.key==='Escape')closeDocViewer();
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();showPage(active.page+(e.key==='ArrowRight'?1:-1));}
  });
  document.addEventListener('biobling-session-reset',()=>{session++;close();});
  setup(document.querySelector('#class_admin .upload-studio-panel form'));
  return {setup,enabled,open,save,close,matches,report};
})();
