// Published copies are static. Google links and the original PDF stay out of the student reader.
// Reuse the same versioned, same-origin script for the download worker.
// Only authorized page images are sent to it. It has no session or network client.
((scope)=>{
  'use strict';
  // Avoid a character iterator and a temporary array of numbers for large PDFs.
  function decode(b64){
    if(Uint8Array.fromBase64)return Uint8Array.fromBase64(b64);
    const binary=atob(b64),bytes=new Uint8Array(binary.length);
    for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
    return bytes;
  }
  async function assemble(PDFDocument,pages,title,progress,current,background=false){
      const doc=await PDFDocument.create();
      doc.setTitle(title);
      let processed=0,yieldAt=Date.now()+12;
      for(const image of pages){
        if(!current())return;
        if(processed&&(processed%5===0||Date.now()>=yieldAt)){
          progress(processed);
          if(!background)await new Promise(resolve=>setTimeout(resolve,0));
          if(!current())return;
          yieldAt=Date.now()+12;
        }
        processed++;
        const jpg=await doc.embedJpg(decode(image));
        if(!current())return;
        const scale=842/Math.max(jpg.width,jpg.height),width=jpg.width*scale,height=jpg.height*scale;
        doc.addPage([width,height]).drawImage(jpg,{x:0,y:0,width,height});
      }
      if(!current())return;
      progress(pages.length);
      return doc.save();
  }
  const loadLibrary=()=>import('/reader/pdf-lib.js');
  if(typeof document==='undefined'){
    const lib=loadLibrary();
    lib.catch(()=>{}); // Report a module load failure when the page data arrives.
    scope.onmessage=async({data:{pages,title}})=>{
      try{
        const {PDFDocument}=await lib;
        const bytes=await assemble(PDFDocument,pages,title,n=>scope.postMessage({n}),()=>true,true);
        scope.postMessage({bytes},[bytes.buffer]);
      }catch{scope.postMessage({failed:true});}
    };
    return;
  }
  const script=document.currentScript?.src;
  function startExport(){
    if(script&&typeof Worker==='function'){
      try{
        const worker=new Worker(script,{name:'BioBling PDF'});
        worker.onerror=()=>{worker.failed=true;};
        return worker;
      }catch{}
    }
  }
  function exportInWorker(worker,pages,title,progress){
    return new Promise((resolve,reject)=>{
      if(worker.failed)return reject(Error('PDF'));
      worker.onmessage=({data})=>{
        if(data.failed)reject(Error('PDF'));
        else if(data.bytes)resolve(data.bytes);
        else progress(data.n);
      };
      worker.onmessageerror=worker.onerror=()=>reject(Error('PDF'));
      worker.postMessage({pages,title});
    });
  }
  scope.DocumentReader=(()=>{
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
    globalThis.BioDrive?.syncForm(form,item);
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
    type.disabled=!!(item?.documentKey||item?.driveKey);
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
  const snapshot=(canvas,quality)=>new Promise((resolve,reject)=>{
    canvas.toBlob(blob=>{
      if(blob?.type==='image/jpeg'&&blob.size)resolve(blob);
      else reject(Error('Không tạo được ảnh trang PDF. Hãy thử lại.'));
    },'image/jpeg',quality);
  });
  async function encodePage(canvas,budget){
    const encodedLength=blob=>4*Math.ceil(blob.size/3);
    let blob=await snapshot(canvas,0.86);
    if(encodedLength(blob)>Math.max(budget,145000)||encodedLength(blob)>1500000)
      blob=await snapshot(canvas,0.73);
    if(encodedLength(blob)>1500000)throw Error('Bản đọc quá lớn. Hãy chia PDF thành nhiều phần nhỏ hơn.');
    const bytes=new Uint8Array(await blob.arrayBuffer());
    if(bytes.toBase64)return bytes.toBase64();
    let result='';
    // The chunk length is divisible by three, so it only pads the last chunk.
    for(let i=0;i<bytes.length;i+=12288)
      result+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
    return result;
  }
  // No PDF parser is loaded while browsing the catalog or viewing a document.
  const loadParser=()=>import('/reader/pdf.min.mjs');
  async function render(bytes,progress,check){
    if(bytes.byteLength>15*1024*1024)throw Error('Tệp vượt 15 MB. Hãy chia nhỏ tài liệu.');
    if(String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-')throw Error('Hãy chọn tệp PDF hợp lệ.');
    const pdfjs=await loadParser();
    pdfjs.GlobalWorkerOptions.workerSrc='/reader/pdf.worker.min.mjs';
    const task=pdfjs.getDocument({data:bytes,isEvalSupported:false,useWasm:false,
      cMapUrl:'/reader/cmaps/',cMapPacked:true,standardFontDataUrl:'/reader/standard_fonts/',wasmUrl:'/reader/wasm/'});
    const canvas=document.createElement('canvas'),pages=[];
    let size=0;
    try{
      const doc=await task.promise;
      if(doc.numPages>120)throw Error('Hãy chia tài liệu thành các phần tối đa 120 trang.');
      let nextPage;
      for(let n=1;n<=doc.numPages;n++){
        check();progress('Đang tạo bản đọc · Trang '+n+' / '+doc.numPages);
        const page=await (nextPage||doc.getPage(n));
        check();
        const {width,height}=page.getViewport({scale:1});
        const scale=Math.min(2100/Math.max(width,height),1600/width);
        const viewport=page.getViewport({scale});
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        if(!(canvas.width>0&&canvas.height>0))throw Error('Trang '+n+' có kích thước không hợp lệ.');
        await page.render({canvas,canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#fff'}).promise;
        check();
        // Overlap at most one page lookup with JPEG encoding, without a second canvas.
        if(n<doc.numPages){nextPage=doc.getPage(n+1);nextPage.catch(()=>{});}
        const budget=(10000000-size)/(doc.numPages-n+1);
        const image=await encodePage(canvas,budget);
        check();
        if((size+=image.length)>10000000)throw Error('Bản đọc quá lớn. Hãy chia PDF thành nhiều phần nhỏ hơn.');
        pages.push(image);page.cleanup();
      }
      return pages;
    }catch(error){
      if(error.name==='PasswordException')throw Error('Hãy chọn bản PDF không đặt mật khẩu.');
      if(error.name==='InvalidPDFException')throw Error('Không đọc được PDF. Hãy xuất tệp mới rồi thử lại.');
      throw error;
    }finally{canvas.width=0;await task.destroy();}
  }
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
      const [api,source]=await Promise.all([
        BioBling.call('/health'),local?.arrayBuffer(),same?null:loadParser()
      ]);
      check();
      if(!api?.documentReader)throw Error('Máy chủ chưa bật trình đọc. Tài liệu chưa được đăng. Hãy cập nhật máy chủ và thử lại.');
      if(!same){
        progress(local?'Đang đọc PDF…':'Đang lấy bản PDF từ Google…');
        const bytes=local?new Uint8Array(source):decode((await BioBling.call('/documents/source',{url:item.url})).pdf);
        check();body.pages=await render(api.driveSync?bytes.slice():bytes,progress,check);
        if(api.driveSync)body.driveTicket=await BioDrive.stage('pdf',local?.name||item.title+'.pdf',bytes,progress,check);
      }
      progress('Đang lưu bản đọc và quyền tải…');
      const saved=await BioBling.call('/documents/publish',body);
      if(saved?.backupQueued===false)safeAlert('Tài liệu đã đăng nhưng bản gốc chưa vào hàng đợi sao lưu. Hãy giữ lại tệp và báo quản trị viên.');
      progress('Đã đăng · Đang cập nhật danh sách…');
      try{await BioBling.refresh({after:true});}
      catch{
        check();
        safeAlert('Đã lưu tài liệu. Danh sách chưa cập nhật, hãy tải lại trang để kiểm tra.');
      }
      check();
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
  const warm=new Map(),warmLifetime=15000;
  let listTimer,intentTimer;
  const owner=()=>JSON.stringify([currentUser?.uid,currentUser?.role,currentUser?.classId,currentUser?.classIds,session]);
  const canRead=item=>currentUser?.status==='approved'&&item?.type==='drive_doc'&&!!item.documentKey&&canUserAccessMedia(item);
  const canPrepare=()=>{
    const network=navigator.connection;
    return !document.hidden&&navigator.onLine!==false&&!network?.saveData&&!/2g/.test(network?.effectiveType||'');
  };
  const makeRef=item=>({id:String(item.id),documentKey:item.documentKey,readerId:String(currentUser.id)});
  const denied=e=>[401,403,404].includes(e?.status);
  function controls(s){
    $('readerPrev').disabled=s.page<=1;
    $('readerNext').disabled=s.page>=s.count;
    if(!s.flow||document.activeElement!==$('readerPage'))$('readerPage').value=s.page;
    $('readerPage').max=s.count;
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
    if(denied(error)){
      closeDocViewer();showToast(error.message);BioBling.refresh({after:true}).catch(()=>{});return;
    }
    notice('Chưa tải được tài liệu. Kiểm tra kết nối rồi thử lại.',retry);
  }
  // Keep page requests, decoded images and abort handles together. A click can
  // join a pending prefetch instead of paying for a second network round trip.
  function requestPage(ref,n,count){
    const controller=new AbortController(),signal=controller.signal;
    const entry={controller,started:Date.now(),loading:true};
    const timeout=setTimeout(()=>controller.abort(),18000);
    let picture,abort;
    const stopped=new Promise((_,reject)=>{
      abort=()=>{
        picture?.removeAttribute('src');
        reject(Error('Đã ngừng tải trang.'));
      };
      signal.addEventListener('abort',abort,{once:true});
    });
    const fetchAndDecode=(async()=>{
      const {image}=await BioBling.call(ref.free?'/free/page':'/documents/page',{...ref,page:n},{signal});
      if(signal.aborted)throw Error('Đã ngừng tải trang.');
      picture=new Image();
      picture.alt='Trang '+n+' / '+count;picture.decoding='async';picture.draggable=false;
      picture.src='data:image/jpeg;base64,'+image;
      await picture.decode();
      return picture;
    })();
    // The deadline also covers token lookup and image decoding, not just fetch.
    entry.ready=Promise.race([fetchAndDecode,stopped]).then(result=>{
      if(signal.aborted)throw Error('Đã ngừng tải trang.');
      entry.picture=result;
    }).catch(error=>{entry.error=error;}).finally(()=>{
      clearTimeout(timeout);signal.removeEventListener('abort',abort);entry.loading=false;
    });
    return entry;
  }
  function forget(id){
    const row=warm.get(id);if(!row)return;
    clearTimeout(row.expiry);warm.delete(id);row.entry.controller.abort();
  }
  function resetWarm(){
    clearTimeout(listTimer);clearTimeout(intentTimer);
    for(const id of warm.keys())forget(id);
  }
  function reusable(row,item){
    return row&&row.account===owner()&&item&&row.key===item.documentKey&&
      row.updated===item.updatedAt&&row.allowed===item.allowDownload&&canRead(item)&&
      !row.entry.error&&Date.now()-row.entry.started<warmLifetime;
  }
  function reconcile(catalog){
    for(const [id,row] of warm)if(!reusable(row,catalog.get(id)))forget(id);
  }
  function prepare(button){
    const item=rowsById(mediaDatabase).get(button.dataset.openMedia);
    if(active||!canPrepare()||!canRead(item)||$('docViewerModal').classList.contains('open'))return;
    const id=String(item.id);
    if(reusable(warm.get(id),item))return;
    forget(id);
    if(warm.size>=2)forget(warm.keys().next().value);
    const entry=requestPage(makeRef(item),1,item.pageCount);
    const row={button,account:owner(),key:item.documentKey,updated:item.updatedAt,allowed:item.allowDownload,entry};
    warm.set(id,row);
    row.expiry=setTimeout(()=>forget(id),warmLifetime);
    entry.ready.then(()=>{if(entry.error&&warm.get(id)===row)forget(id);});
  }
  function prepareList(container){
    clearTimeout(listTimer);
    if(!canPrepare()||active)return;
    // Prime at most one visible card on a settled list. Don't scan the catalog
    // or issue an image request for every offscreen document.
    listTimer=setTimeout(()=>{
      if(!$('documents').classList.contains('active')||!canPrepare()||active)return;
      // Filters may have removed all cards, including a pending preview.
      for(const [id,row] of warm)if(!row.button.isConnected)forget(id);
      if(warm.size)return;
      const button=container.querySelector('[data-open-media]');
      if(!button)return;
      const rect=button.closest('.card').getBoundingClientRect();
      if(rect.bottom>0&&rect.top<innerHeight&&rect.width>0)prepare(button);
    },220);
  }
  function targetButton(node){
    return node?.closest?.('[data-open-media]')||node?.closest?.('#docCardsContainer .card')?.querySelector('[data-open-media]');
  }
  function intent(event){
    if(active||!canPrepare())return;
    const button=targetButton(event.target);
    if(!button||!button.closest('.page.active'))return;
    if(event.type==='pointerover'&&(event.pointerType==='touch'||targetButton(event.relatedTarget)===button))return;
    clearTimeout(intentTimer);
    const start=()=>{if(button.isConnected&&button.closest('.page.active'))prepare(button);};
    if(event.type==='pointerover')intentTimer=setTimeout(start,95);
    else start();
  }
  for(const list of [$('docCardsContainer'),$('adminUploadedMediaList')]){
    list.addEventListener('pointerover',intent,{passive:true});
    list.addEventListener('pointerout',event=>{
      if(targetButton(event.target)!==targetButton(event.relatedTarget))clearTimeout(intentTimer);
    },{passive:true});
    list.addEventListener('focusin',intent);
    list.addEventListener('pointerdown',intent,{passive:true});
  }
  function discard(s,n){
    const row=s.cache.get(n);s.cache.delete(n);row?.controller.abort();
  }
  function request(s,n){
    let row=s.cache.get(n);
    if(row?.error){discard(s,n);row=null;}
    if(!row)row=requestPage(s.ref,n,s.count);
    s.cache.delete(n);s.cache.set(n,row);
    // Also bound decoded memory on small devices. Never evict the visible page.
    for(const k of s.cache.keys()){
      if(s.cache.size<=s.limit)break;
      if(k!==s.shown&&k!==s.page&&k!==n)discard(s,k);
    }
    return row;
  }
  function prepareNext(s){
    clearTimeout(s.ahead);
    if(s!==active||!canPrepare()||s.shown!==s.page)return;
    const n=s.page+s.direction;
    if(n<1||n>s.count||s.cache.has(n))return;
    s.ahead=setTimeout(()=>{
      if(active!==s||!canPrepare()||s.account!==owner())return;
      const row=request(s,n);
      row.ready.then(()=>{
        if(active!==s||s.cache.get(n)!==row||!row.error||s.page===n)return;
        discard(s,n);
        if(denied(row.error))failure(row.error);
      });
    },65);
  }
  function stopLoading(s){
    clearTimeout(s.hint);clearTimeout(s.slow);
    s.flushTurn?.();s.flushTurn=null;
    stage.removeAttribute('aria-busy');root.classList.remove('reader-busy');notice('');
  }
  async function showPage(n,retry=false,held=false){
    const s=active;
    if(!s)return;
    if(s.flow)return s.flow.go(n);
    if(!Number.isInteger(n)||n<1||n>s.count){controls(s);return;}
    if(!retry&&s.page===n&&(s.pending||s.shown===n)){controls(s);return;}
    const turn=++s.turn;
    stopLoading(s);clearTimeout(s.ahead);
    if(retry)discard(s,n);
    for(const [k,row] of s.cache)if(row.loading&&k!==n)discard(s,k);
    if(n!==s.page)s.direction=n>s.page?1:-1;
    s.page=n;s.pending=true;controls(s);
    // A held arrow can emit dozens of events per second. Update the number
    // immediately, but only fetch its final uncached target on release/settle.
    if(held&&n>1&&n<s.count&&!s.cache.has(n)){
      stage.setAttribute('aria-busy','true');
      await new Promise(resolve=>{
        const timer=setTimeout(resolve,85);
        s.flushTurn=()=>{clearTimeout(timer);resolve();};
      });
      if(active!==s||s.turn!==turn)return;
      s.flushTurn=null;
      if(s.account!==owner())return closeDocViewer();
    }
    const row=request(s,n);
    if(row.loading){
      stage.setAttribute('aria-busy','true');
      s.hint=setTimeout(()=>{
        root.classList.add('reader-busy');
        notice(s.shown?'Đang mở trang '+n+'…':'Đang mở tài liệu…');
      },150);
      s.slow=setTimeout(()=>notice('Mạng chậm, đang tải trang '+n+'…',()=>showPage(n,true)),4500);
      await row.ready;
    }
    if(active!==s||s.turn!==turn)return;
    s.pending=false;stopLoading(s);
    if(s.account!==owner())return closeDocViewer();
    if(row.error){
      discard(s,n);
      if(s.shown){s.page=s.shown;controls(s);}
      return failure(row.error,()=>showPage(n,true));
    }
    // Swap only after decoding. A slow or failed request leaves the current page intact.
    if(s.shown!==n){
      stage.replaceChildren(row.picture);stage.scrollTo(0,0);
      s.shown=n;
    }
    prepareNext(s);
  }
  // Both catalogs supply the same authenticated page contract. No Drive URLs enter this component.
  const ProtectedDocumentViewer=(()=>{
    // Keep the identifier local. Share one repeating tile across all visible sheets.
    function protectReader(s){
      const escape=value=>String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
        .replace(/[\ud800-\udfff]/gu,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      const fit=value=>value.length>30?' textLength="254" lengthAdjust="spacingAndGlyphs"':'';
      const time=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',
        day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      const cover=document.createElement('div');
      cover.className='reader-curtain';cover.setAttribute('role','status');
      root.append(cover);
      document.body.classList.add('bb-view-only');
      let hidden=!!document.hidden,away=document.hasFocus?.()===false,shot=false,timer,clock;
      function stamp(){
        if(active!==s)return;
        const label=time.format(new Date());
        if(!currentUser||s.account!==owner())return closeDocViewer();
        const name=String(currentUser.fullName||currentUser.displayName||'').trim();
        const identity=currentUser.id!=null?'ID '+currentUser.id:currentUser.email||currentUser.uid;
        const display=name||(currentUser.id!=null?currentUser.email:'');
        const first=display?'BioBling · '+display:'BioBling';
        const second='· '+identity+' ·';
        const tile='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">'+
          '<g transform="translate(160 90) rotate(-23)" text-anchor="middle" font-family="Arial,sans-serif" fill="#133e30">'+
          '<text font-size="15" font-weight="bold" y="-12"'+fit(first)+'>'+escape(first)+'</text>'+
          '<text font-size="13" y="7"'+fit(second)+'>'+escape(second)+'</text>'+
          '<text font-size="13" y="25">'+label+' (GMT+7)</text></g></svg>';
        stage.style.setProperty('--bb-stamp','url("data:image/svg+xml,'+encodeURIComponent(tile)+'")');
        clearTimeout(clock);
        clock=setTimeout(stamp,60000-Date.now()%60000);
      }
      function sync(){
        const masked=hidden||away||shot;
        root.classList.toggle('reader-masked',masked);
        cover.hidden=!masked;
        cover.textContent=shot?'Tài liệu chỉ xem trực tuyến trên BioBling':masked?'BioBling':'';
      }
      function visibility(){
        hidden=!!document.hidden;
        if(!hidden&&typeof document.hasFocus==='function')away=!document.hasFocus();
        sync();
      }
      function blur(){away=true;sync();}
      function focus(){away=false;hidden=!!document.hidden;sync();}
      function prevent(e){e.preventDefault();}
      function key(e){
        if(active!==s)return;
        const k=(e.key||'').toLowerCase();
        if(k==='printscreen'||e.code==='PrintScreen'||e.keyCode===44){
          prevent(e);shot=true;sync();clearTimeout(timer);
          timer=setTimeout(()=>{shot=false;sync();},1600);
        }else if(e.type==='keydown'&&(e.ctrlKey||e.metaKey)&&
          (k==='p'||k==='s'||e.code==='KeyP'||e.code==='KeyS')){
          prevent(e);e.stopImmediatePropagation();
        }
      }
      const blocked=['contextmenu','dragstart','selectstart','copy','cut'];
      for(const type of blocked)stage.addEventListener(type,prevent,true);
      document.addEventListener('keydown',key,true);
      document.addEventListener('keyup',key,true);
      document.addEventListener('visibilitychange',visibility);
      window.addEventListener?.('blur',blur);
      window.addEventListener?.('focus',focus);
      stamp();sync();
      return ()=>{
        clearTimeout(clock);clearTimeout(timer);
        for(const type of blocked)stage.removeEventListener(type,prevent,true);
        document.removeEventListener('keydown',key,true);
        document.removeEventListener('keyup',key,true);
        document.removeEventListener('visibilitychange',visibility);
        window.removeEventListener?.('blur',blur);
        window.removeEventListener?.('focus',focus);
        stage.style.removeProperty('--bb-stamp');
        root.classList.remove('reader-masked');cover.remove();
        document.body.classList.remove('bb-view-only');
      };
    }
    // One persistent sheet per page. Keep decoded images only near the viewport.
    function mount(s){
      stage.classList.add('reader-flow');
      const sheets=[null],events=new AbortController(),options={signal:events.signal,passive:true};
      let frame=0,settle,target=0,paused=false;
      const placeholder=n=>'Trang '+n+' / '+s.count;
      const fragment=document.createDocumentFragment();
      for(let n=1;n<=s.count;n++){
        const sheet=document.createElement('div');
        sheet.className='reader-sheet';
        sheet.setAttribute('role','group');sheet.setAttribute('aria-label',placeholder(n));
        sheet.textContent=placeholder(n);
        fragment.append(sheet);sheets.push(sheet);
      }
      stage.replaceChildren(fragment);
      stage.scrollTop=stage.scrollLeft=0;
      controls(s);
      function schedule(){
        if(!frame&&active===s&&!paused)frame=requestAnimationFrame(update);
      }
      function release(n){
        discard(s,n);
        sheets[n].textContent=placeholder(n);
        sheets[n].removeAttribute('aria-busy');
      }
      function fetchSheet(n,row=requestPage(s.ref,n,s.count)){
        const sheet=sheets[n];
        s.cache.set(n,row);
        sheet.setAttribute('aria-busy','true');
        sheet.textContent='Đang tải trang '+n+'…';
        row.ready.then(()=>{
          if(active!==s||s.cache.get(n)!==row)return;
          if(s.account!==owner())return closeDocViewer();
          sheet.removeAttribute('aria-busy');
          if(row.error){
            if(denied(row.error))return failure(row.error);
            const retry=document.createElement('button');
            retry.type='button';retry.textContent='Tải lại trang '+n;
            retry.onclick=()=>{release(n);schedule();};
            sheet.replaceChildren(retry);
          }else{
            const img=row.picture;
            // Preserve the reading position if a preceding page isn't A4.
            const above=n<s.page&&!target,oldHeight=above?sheet.offsetHeight:0,oldTop=stage.scrollTop;
            if(img.naturalWidth&&img.naturalHeight)sheet.style.aspectRatio=img.naturalWidth+' / '+img.naturalHeight;
            sheet.replaceChildren(img);
            if(above)stage.scrollTop=oldTop+sheet.offsetHeight-oldHeight;
          }
          schedule();
        });
      }
      function update(){
        frame=0;
        if(active!==s||paused)return;
        if(s.account!==owner())return closeDocViewer();
        // Reserve enough trailing space for navigation even when several short
        // landscape pages fit in one viewport at reduced zoom.
        const tail=Math.max(16,stage.clientHeight-sheets[s.count].offsetHeight-sheets[1].offsetTop);
        if(stage.style.paddingBottom!==tail+'px')stage.style.paddingBottom=tail+'px';
        const top=stage.scrollTop,bottom=top+stage.clientHeight;
        const line=top+stage.clientHeight*.35;
        let first=1,last=s.count;
        while(first<last){
          const mid=(first+last+1)>>1;
          if(sheets[mid].offsetTop<=top)first=mid;
          else last=mid-1;
        }
        let current=first;
        const visible=[];
        for(let n=first;n<=s.count;n++){
          const sheet=sheets[n],y=sheet.offsetTop;
          if(y>=bottom)break;
          const end=y+sheet.offsetHeight;
          if(y<=line&&y-top<=sheet.offsetHeight/2+18)current=n;
          if(end>top)visible.push(n);
        }
        if(top<=1)current=1;
        else if(bottom>=stage.scrollHeight-1)current=s.count;
        if(s.page!==current){
          s.page=current;controls(s);
        }
        // While crossing a long document, skip the intermediate network requests.
        const wanted=new Set(target?[target]:[current,...visible]);
        if(!target&&canPrepare()&&visible.length){
          const first=visible[0],last=visible.at(-1);
          if(last<s.count)wanted.add(last+1);
          if(first>1)wanted.add(first-1);
        }
        for(const [n,row] of s.cache)if(!wanted.has(n)&&!(target&&row.picture&&visible.includes(n)))release(n);
        let loading=0;
        for(const row of s.cache.values())if(row.loading)loading++;
        for(const n of wanted){
          if(loading>=2)break;
          if(!s.cache.has(n)){fetchSheet(n);loading++;}
        }
        root.classList.toggle('reader-busy',!!s.cache.get(target||current)?.loading);
      }
      function finish(){
        clearTimeout(settle);
        target=0;schedule();
      }
      function onScroll(){
        if(target){clearTimeout(settle);settle=setTimeout(finish,150);}
        schedule();
      }
      function go(n){
        if(!Number.isInteger(n)||n<1||n>s.count){controls(s);return;}
        target=n;
        const behavior=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
        stage.scrollTo({top:Math.max(0,sheets[n].offsetTop-sheets[1].offsetTop),behavior});
        onScroll();
      }
      function resize(value){
        finish();
        const sheet=sheets[s.page],mid=stage.clientWidth/2;
        const center=(stage.scrollLeft+mid-sheet.offsetLeft)/Math.max(1,sheet.offsetWidth);
        const y=(stage.scrollTop-sheet.offsetTop)/Math.max(1,sheet.offsetHeight);
        s.zoom=Math.max(50,Math.min(300,value));controls(s);
        stage.scrollTo({left:Math.max(0,sheet.offsetLeft+center*sheet.offsetWidth-mid),
          top:stage.scrollTop===0?0:sheet.offsetTop+y*sheet.offsetHeight,behavior:'instant'});
      }
      stage.addEventListener('scroll',onScroll,options);
      const unprotect=protectReader(s);
      for(const type of ['wheel','touchstart','pointerdown'])stage.addEventListener(type,finish,options);
      const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(schedule):null;
      observer?.observe(stage);
      const visible=typeof IntersectionObserver==='function'?new IntersectionObserver(schedule,{root:stage,threshold:[0,0.5,1]}):null;
      if(visible)for(const sheet of sheets.slice(1))visible.observe(sheet);
      const viewer={go,resize,step:d=>go((target||s.page)+d),
        visibility(){
          paused=document.hidden;
          if(paused){
            clearTimeout(settle);target=0;
            for(const [n,row] of s.cache)if(row.loading||n!==s.page)release(n);
          }else schedule();
        },
        destroy(){
          unprotect();events.abort();visible?.disconnect();observer?.disconnect();clearTimeout(settle);
          if(frame)cancelAnimationFrame(frame);
          stage.style.removeProperty('padding-bottom');
          stage.classList.remove('reader-flow');
        }
      };
      // Attach the classroom's preloaded first page, including an in-flight decode.
      if(s.cache.has(1))fetchSheet(1,s.cache.get(1));
      update();
      return viewer;
    }
    return {mount};
  })();
  function close(){
    if(!active)return;
    const s=active;active=null;
    s.flow?.destroy();
    clearTimeout(s.ahead);stopLoading(s);
    for(const n of s.cache.keys())discard(s,n);
    s.saving?.abort();s.free?.contact?.remove();
    if(s.free)queueMicrotask(()=>{if(!active&&owner()===s.account)s.free.back();});
    root.hidden=true;stage.replaceChildren();
    $('docViewerIframe').hidden=false;$('btnDocViewerNewTab').hidden=false;
  }
  function matches(item){
    if(active)return item.documentKey===active.ref.documentKey&&item.allowDownload===active.allowed&&
      item.type==='drive_doc'&&active.updatedAt===item.updatedAt&&active.account===owner();
    const source=safeWebUrl(item.url);
    if(item.documentKey||!source)return false;
    const expected=globalThis.BioDrive?.forAccount(source)??source;
    return expected===$('btnDocViewerNewTab').getAttribute('href');
  }
  function open(item,free=null){
    if(free?(!currentUser?.uid||!item.documentKey):!canRead(item))return;
    const id=String(item.id),prepared=warm.get(id),cache=new Map();
    if(!free&&reusable(prepared,item)){
      clearTimeout(prepared.expiry);warm.delete(id);cache.set(1,prepared.entry);
    }
    resetWarm();closeDocViewer();
    const allowed=item.allowDownload===true;
    openMediaId=free?null:id;
    if(free?.contact)root.append(free.contact);
    const ref=free?{free:true,code:free.code,part:free.part,documentKey:item.documentKey}:makeRef(item);
    active={allowed,ref,free,account:owner(),updatedAt:item.updatedAt,title:item.title,
      count:item.pageCount,cache,limit:innerWidth<700||navigator.deviceMemory<=4?4:5,
      zoom:100,page:1,shown:0,turn:0,direction:1};
    root.hidden=false;$('docViewerIframe').hidden=true;
    $('btnDocViewerNewTab').hidden=true;
    $('docViewerTitle').textContent=item.title;
    download.hidden=!allowed;download.disabled=false;download.textContent=free?'Tải tệp gốc':'Tải PDF';$('readerViewOnly').hidden=allowed;
    $('docViewerModal').classList.add('open');document.body.style.overflow='hidden';
    if(!allowed)active.flow=ProtectedDocumentViewer.mount(active);
    else showPage(1);
    stage.focus({preventScroll:true});
  }
  document.addEventListener('visibilitychange',()=>{
    if(active?.flow)return active.flow.visibility();
    if(document.hidden){
      resetWarm();
      if(active){
        clearTimeout(active.ahead);
        for(const k of active.cache.keys())if(k!==active.page&&k!==active.shown)discard(active,k);
      }
    }else if(active)prepareNext(active);
  });
  // Horizontal one-finger swipes only when the page fits. Leave panning,
  // pinch zoom and vertical reading to the browser.
  let touch=null;
  stage.addEventListener('touchstart',e=>{
    touch=!active?.flow&&e.touches.length===1&&active?.zoom<=100&&stage.scrollWidth<=stage.clientWidth+1?e.touches[0]:null;
  },{passive:true});
  stage.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
  stage.addEventListener('touchend',e=>{
    const start=touch;touch=null;
    if(!start||e.touches.length||!active||active.flow||active.zoom>100||window.visualViewport?.scale>1.01)return;
    const end=e.changedTouches[0],dx=end.clientX-start.clientX,dy=end.clientY-start.clientY;
    if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*2)showPage(active.page+(dx<0?1:-1));
  },{passive:true});
  download.onclick=async()=>{
    const s=active;if(!s?.allowed||download.disabled)return;
    download.disabled=true;download.textContent='Đang tải…';
    const controller=s.saving=new AbortController(),signal=controller.signal;
    const current=()=>active===s&&s.account===owner()&&!signal.aborted;
    // The API fetch timeout does not cover token lookup or the PDF module.
    let timeout=setTimeout(()=>controller.abort(),s.free?100000:60000);
    const stopped=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('Đã ngừng tải tệp.')),{once:true}));
    try{
      if(s.free){
        const file=await Promise.race([BioBling.call('/free/resource',s.ref,{signal}),stopped]);
        if(!current())return;
        const link=document.createElement('a');
        const type=file.type==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        link.href=URL.createObjectURL(new Blob([decode(file.data)],{type}));
        link.download=file.name;
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        return;
      }
      // Start loading the library while the server checks permission and reads the pages.
      const worker=startExport();
      let bytes;
      try{
        const pagesRequest=BioBling.call('/documents/download',s.ref,{signal});
        const [{pages},lib]=await Promise.race([Promise.all([pagesRequest,worker?null:loadLibrary()]),stopped]);
        if(!current())return;
        clearTimeout(timeout);timeout=setTimeout(()=>controller.abort(),60000);
        const progress=n=>{
          if(current())download.textContent=n===pages.length?'Đang lưu…':n+' / '+pages.length;
        };
        progress(0);
        if(worker){
          try{bytes=await Promise.race([exportInWorker(worker,pages,s.title,progress),stopped]);}
          catch(error){
            if(!current())throw error;
            worker.terminate();
            bytes=await Promise.race([loadLibrary().then(m=>assemble(m.PDFDocument,pages,s.title,progress,current)),stopped]);
          }
        }else bytes=await Promise.race([assemble(lib.PDFDocument,pages,s.title,progress,current),stopped]);
      }finally{worker?.terminate();}
      if(!current())return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
      link.download=(s.title.replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'').slice(0,110)||'BioBling')+'.pdf';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch(error){
      controller.abort();
      if(active!==s)return;
      // Do not replace a page's loading message or its retry action.
      if(denied(error))failure(error);
      else if(s.free)showToast('Chưa tải được tệp gốc. Vui lòng mở lại tài liệu.');
      else showToast('Chưa tải được PDF. Kiểm tra kết nối rồi bấm Tải PDF để thử lại.');
    }finally{
      clearTimeout(timeout);
      if(active===s){s.saving=null;download.textContent=s.free?'Tải tệp gốc':'Tải PDF';download.disabled=false;}
    }
  };
  const step=(d,held=false)=>active?.flow?active.flow.step(d):showPage(active.page+d,false,held);
  $('readerPrev').onclick=()=>step(-1);
  $('readerNext').onclick=()=>step(1);
  $('readerPage').onchange=e=>showPage(e.target.valueAsNumber);
  $('readerPage').onblur=()=>{if(active?.flow)$('readerPage').value=active.page;};
  $('readerPage').onkeydown=e=>{if(e.key==='Enter')e.target.blur();};
  const zoom=value=>{
    if(!active)return;
    if(active.flow)return active.flow.resize(value);
    const width=stage.clientWidth,height=stage.clientHeight;
    const x=(stage.scrollLeft+width/2)/Math.max(1,stage.scrollWidth);
    const y=stage.scrollTop>0?(stage.scrollTop+height/2)/Math.max(1,stage.scrollHeight):0;
    active.zoom=Math.max(50,Math.min(300,value));controls(active);
    stage.scrollTo(Math.max(0,x*stage.scrollWidth-width/2),Math.max(0,y*stage.scrollHeight-height/2));
  };
  $('readerPlus').onclick=()=>zoom(active.zoom+25);
  $('readerMinus').onclick=()=>zoom(active.zoom-25);
  $('readerFit').onclick=()=>zoom(100);
  document.addEventListener('keydown',e=>{
    if(!active||e.altKey||e.metaKey||e.ctrlKey||e.isComposing)return;
    if(e.key==='Escape')return closeDocViewer();
    if(e.target.tagName==='INPUT')return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowRight'?1:-1,e.repeat);}
  });
  document.addEventListener('keyup',e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')active?.flushTurn?.();
  });
  document.addEventListener('biobling-session-reset',()=>{session++;resetWarm();close();});
  setup(document.querySelector('#class_admin .upload-studio-panel form'));
  return {setup,enabled,open,save,render,encodePage,decode,close,matches,report,prepareList,reconcile,resetWarm};
})();
})(typeof window==='undefined'?self:window);
