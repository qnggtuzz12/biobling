// Guest responses contain only captions and a deliberately published preview.
window.FreeLibrary=(()=>{
  'use strict';
  const root=document.createElement('dialog');
  root.id='freeLibrary';
  root.setAttribute('aria-labelledby','freeHeading');
  document.body.append(root);
  const groups=['THPT 9+','HSG Tỉnh THCS','HSG Tỉnh THPT','Chuyên Sinh'];
  const normalizeGroup=value=>value==='HSG Tỉnh'?groups[1]:value;
  function detectHsg(name,fallback){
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
  function catalogRows(data){
    return data.items.map(r=>({...r,group:normalizeGroup(r.group)})).sort((a,b)=>b.updatedAt-a.updatedAt);
  }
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
  let editorReady=false,enabled=false,rows=[],selected='',query='',manage=false,version=0,task,userIntent,activePdf;
  let tagSupport=false,tagFilter='';
  const tagKey=name=>name.normalize('NFC').toLowerCase();
  function tagNames(items){
    const names=new Map();
    for(const row of items)for(const name of row.tags||[])names.set(tagKey(name),name);
    return [...names.values()].sort(titleSort.compare);
  }
  function showTags(parent,names){
    if(!names?.length)return;
    const wrap=make('span',null,'fl-tag-list');
    for(const name of names)wrap.append(make('span',name,'fl-tag-pill'));
    parent.append(wrap);
  }
  const lookup=new WeakMap(),titleSort=new Intl.Collator('vi',{numeric:true});
  function contains(row,key){
    if(!key)return true;
    if(!lookup.has(row))lookup.set(row,fold([row.title,row.group,...(row.tags||[]),row.description,...(row.files||[]).map(f=>f.name)].join(' ')));
    return lookup.get(row).includes(key);
  }
  // Only server-reported work survives the editor. Never cache folder IDs or filenames here.
  let driveVisited=false,canCloseDrive=null;
  function drivePhase(data,items=[],problem=null){
    const state=(kind,title,detail,done,total)=>({kind,title,detail,done,total});
    if(problem?.status===403)return state('error','Không có quyền quản lý Drive',
      'Hãy đăng nhập bằng Gmail quản trị Drive. Tài khoản này không xem được tiến độ hoặc gửi lệnh đồng bộ.');
    if(problem)return state('error','Chưa đọc được trạng thái Drive',
      'Chưa thể xác nhận tiến độ. Kiểm tra kết nối rồi thử lại.');
    if(!data)return state('checking','Đang kiểm tra kết nối Drive…','Đang lấy trạng thái từ máy chủ.');
    if(!data.connected)return state('warning','Chưa kết nối Google Drive','Kết nối tài khoản Drive trong Quản lý học liệu.');
    const s=data.source,r=data.review;
    if(!data.ready||s?.tree&&!data.treeReady)return state('warning','Cần cập nhật Apps Script','Cập nhật mã trong dự án đã ghép nối rồi chạy syncBioBling.');
    if(!s)return state('idle','Đã kết nối Drive','Chọn thư mục và lưu để bắt đầu đồng bộ.');
    if(s.error)return state('error','Đồng bộ gặp lỗi',s.error);
    const background='Có thể đóng cửa sổ. Drive tiếp tục đồng bộ trong nền.';
    const now=Date.now();
    if((data.lastSeen&&now-data.lastSeen>360000)||(s.scanning&&s.started&&now-s.started>360000))
      return state('warning','Chưa có tín hiệu mới từ Drive','Kiểm tra lịch chạy syncBioBling trong Apps Script. Chưa thể xác nhận tiến độ.');
    if(s.scanning)return state('active','Đang quét thư mục Drive',background);
    if(s.tree&&r?.remaining>0){
      const n=r.count-r.remaining;
      return state('active', 'Đang tạo bản đọc · Còn '+r.remaining+'/'+r.count+' nhóm đề',
        background,n,r.count);
    }
    if(!s.tree&&s.remaining>0&&s.due>now&&s.lastScan&&s.due-s.lastScan>=86400000&&!s.processing)
      return state('waiting','Còn '+s.remaining+' tệp · Lần quét tiếp theo '+date(s.due),
        'Bấm Đồng bộ ngay nếu muốn nhập sớm hơn.');
    if(!s.tree&&s.remaining>0)return state('active','Đang đồng bộ · Còn '+s.remaining+' tệp',
      'Đã nhập '+(s.added||0)+' tệp từ thư mục. '+background);
    if(s.due===0||!s.lastScan)return state('waiting','Đã lên lịch · Chờ Drive nhận lệnh',
      'Apps Script kiểm tra theo lịch mỗi phút. Bạn có thể đóng cửa sổ.');
    if(s.tree&&r){
      const ready=items.filter(x=>x.phase==='ready').length;
      const check=items.filter(x=>x.phase==='review'||x.phase==='error').length;
      const drafts=items.filter(x=>x.phase==='draft').length;
      if(check||ready||drafts)return state(check?'warning':'review','Đã quét · Chờ duyệt',
        [ready&&ready+' sẵn sàng',check&&check+' cần kiểm tra',drafts&&drafts+' bản nháp'].filter(Boolean).join(' · ')+'. Chưa tự động đăng các đề này.');
    }
    return state('done','Đã đồng bộ',(!s.tree?'Đã nhập '+(s.added||0)+' tệp. ':'')+'Drive sẽ tự quét lại sau 24 giờ.');
  }
  function driveIndicator(){
    const box=make('div',null,'fl-sync'),body=make('div',null,'fl-sync-body');
    const label=make('strong'),detail=make('span'),meta=make('small'),bar=make('progress');
    body.setAttribute('role','status');body.setAttribute('aria-atomic','true');
    bar.setAttribute('aria-label','Tiến độ xử lý nhóm đề');
    body.append(label,detail,bar,meta);box.append(body);
    function paint(state,data){
      const s=data?.source;
      const when=s?.lastScan?'Quét gần nhất '+date(s.lastScan):'';
      const seen=data?.lastSeen?'Kết nối gần nhất '+date(data.lastSeen):'';
      const time=[when,seen].filter(Boolean).join(' · ');
      if(label.textContent===state.title&&detail.textContent===state.detail&&meta.textContent===time&&box.dataset.phase===state.kind)return;
      box.dataset.phase=state.kind;label.textContent=state.title;detail.textContent=state.detail;
      meta.textContent=time;meta.hidden=!time;
      bar.hidden=!state.total;
      if(state.total){bar.max=state.total;bar.value=state.done;}
    }
    return {box,paint};
  }
  function watchDrive(){
    if(!editorReady||!admin()||(!manage&&!driveVisited)||!catalog.querySelector('.fl-index')||root.open)return;
    const signal=task.signal;
    const indicator=driveIndicator(),strip=indicator.box;
    strip.classList.add('fl-sync-strip');strip.hidden=true;
    catalog.querySelector('.fl-sync-strip')?.remove();
    catalog.querySelector('.fl-index').before(strip);
    const inspect=button('Mở Drive',()=>edit(null,true));
    const reload=button('Tải lại kho',()=>open(manage));
    strip.append(inspect);
    let reading=false,revision='',items=[],nextTime=0,blocked=false;
    async function check(){
      if(signal.aborted||blocked||reading||document.hidden||!admin()||root.open||!catalog.contains(strip)||Date.now()<nextTime)return;
      reading=true;
      try{
        const data=await BioBling.call('/drive/free',{action:'status',revision},{signal});
        if(signal.aborted||!admin())return;
        const r=data.review;
        if(r?.items)items=r.items;
        if(!r)items=[];
        revision=r?.revision||'';
        const state=drivePhase(data,items);
        strip.hidden=!data.source;
        if(!strip.hidden){
          if(state.kind==='waiting')state.detail='Apps Script kiểm tra theo lịch mỗi phút.';
          if(state.kind==='active')state.detail=data.source.tree?'Drive đang đồng bộ trong nền.':'Đã nhập '+(data.source.added||0)+' tệp từ thư mục.';
          indicator.paint(state,data);
          if(!data.source.tree&&data.source.added&&!strip.contains(reload))strip.insertBefore(reload,inspect);
          if(data.source.tree||!data.source.added)reload.remove();
          inspect.textContent=state.kind==='review'?'Duyệt tài liệu':'Mở Drive';
        }
        nextTime=Date.now()+(['active','waiting'].includes(state.kind)?8000:45000);
        if(!data.source){blocked=true;clearInterval(timer);}
      }catch(e){
        if(signal.aborted)return;
        blocked=e.status===403;
        if(blocked)clearInterval(timer);
        strip.hidden=!driveVisited;
        reload.remove();inspect.textContent='Mở Drive';
        if(!strip.hidden)indicator.paint(drivePhase(null,[],e));
        nextTime=Date.now()+30000;
      }finally{reading=false;}
    }
    const timer=setInterval(check,8000);
    check();
    signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
  }
  function stop(){
    canCloseDrive=null;
    version++;task?.abort();task=new AbortController();
    activePdf?.destroy().catch(()=>{});activePdf=null;
  }
  function dismiss(){stop();root.classList.remove('is-editing');if(root.open)root.close();root.replaceChildren();}
  let reviewChanged=false;
  function exitEditor(){
    if(canCloseDrive&&!canCloseDrive())return;
    if(reviewChanged&&admin())open(manage);
    else{dismiss();watchDrive();}
  }
  root.addEventListener('cancel',e=>{e.preventDefault();exitEditor();});
  function view(title,back){
    stop();root.classList.remove('is-editing');
    const head=make('header',null,'fl-bar'),h=make('h2',title);h.id='freeHeading';
    if(back)head.append(button('← Quay lại',back));
    const close=button('×',exitEditor,'fl-close');close.setAttribute('aria-label','Đóng trình chỉnh sửa');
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
  const route='#tai-lieu-mien-phi';
  const requested=()=>window.location?.hash===route||!!window.location?.hash.startsWith(route+'/');
  const catalog=make('div',null,'bb-library');
  const guestHost=$('bbGuestLibrary'),memberHost=$('free_library');
  let sort='newest',limit=50,previous='dashboard',returnScroll=0,focusCode,loaded=false;
  function setRoute(hash,replace=false){
    if(!window.location||window.location.hash===hash)return;
    const method=replace?'replaceState':'pushState';
    window.history[method](!replace&&hash.startsWith(route+'/')&&window.location.hash===route?{fromFreeList:true}:null,'',window.location.pathname+window.location.search+hash);
  }
  function scroll(top){
    if(catalog.parentNode===guestHost)$('authOverlay').scrollTop=top;
    else window.scrollTo?.({top,behavior:'instant'});
  }
  function showGuest(active){
    guestHost.hidden=!active;
    $('authOverlay').classList.toggle('fl-public',active);
    $('authOverlay').querySelector('.bb-open').textContent=active?'Trang chủ':'Tài liệu miễn phí';
    if(active&&typeof landingMotion!=='undefined')landingMotion.stop();
  }
  function leave(){
    dismiss();catalog.remove();catalog.replaceChildren();
    rows=[];manage=loaded=false;focusCode=null;returnScroll=0;
    if(!guestHost.hidden)showGuest(false);
  }
  function guest(){
    if(currentUser||!requested())return false;
    if(!enabled){if(unavailable)showUnavailable();return unavailable;}
    if(guestHost.hidden){
      showGuest(true);
      guestHost.append(catalog);scroll(0);open();
    }
    return true;
  }
  function page(id){
    if(id!=='free_library'){
      previous=id;
      if(catalog.parentNode){leave();if(requested())setRoute('');}
      return;
    }
    if(!enabled){
      if(unavailable)return showUnavailable();
      memberHost.replaceChildren(note('Đang kiểm tra kho tài liệu…'));
      return;
    }
    if(!requested())setRoute(route);
    if(!guestHost.hidden)showGuest(false);
    memberHost.replaceChildren(catalog);scroll(0);
    const next=userIntent;userIntent=null;
    open(false,next);
  }
  function go(){
    if(!guestHost.hidden&&!currentUser){
      setRoute('');leave();$('authOverlay').scrollTop=0;
      if(typeof landingMotion!=='undefined')landingMotion.start();
      return;
    }
    setRoute(route);
    if(currentUser)navigateTo('free_library');
    else guest();
  }
  function routeItem(){
    if(!requested()||window.location.hash===route)return null;
    try{return {code:decodeURIComponent(window.location.hash.slice(route.length+1))};}
    catch{return {code:''};}
  }
  window.addEventListener('hashchange',()=>{
    if(!enabled&&!unavailable)return;
    if(requested()){
      if(catalog.parentNode&&loaded)renderRoute();
      else if(currentUser)navigateTo('free_library');
      else guest();
    }else if(catalog.parentNode){
      if(currentUser)navigateTo(previous);
      else{
        leave();$('authOverlay').scrollTop=0;
        if(typeof landingMotion!=='undefined')landingMotion.start();
      }
    }
  });
  function renderRoute(next=routeItem()){
    if(!next)return list();
    const row=rows.find(r=>r.code===next.code&&r.published!==false);
    if(row)return detail(row,next.part);
    dismiss();catalog.replaceChildren(note('Tài liệu này không còn được chia sẻ.'),button('Về danh sách',list));
  }
  async function open(management=false,returnTo=null){
    dismiss();manage=management&&admin();loaded=false;rows=[];
    const box=make('div',null,'fl-loading'),v=version;
    box.setAttribute('role','status');box.append(note('Đang tải danh sách…'));
    catalog.replaceChildren(make('h1','Tài liệu miễn phí'),box);
    try{
      const data=manage?await BioBling.call('/free/manage',{}, {signal:task.signal}):await BioBling.browseFree('',task.signal);
      if(v!==version)return;
      tagSupport=manage&&data.tagSupport===true;
      rows=catalogRows(data);loaded=true;
      renderRoute(returnTo||routeItem());
    }catch(e){if(v===version)error(box,e,()=>open(manage,returnTo));}
  }
  const paths={
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
    file:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 12h8M8 16h6',
    quiz:'M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3M9 2h6v4H9zM8 13l3 3 5-6',
    next:'M9 6l6 6-6 6',back:'M20 12H4m7-7-7 7 7 7',plus:'M12 5v14M5 12h14',
    books:'M3 4h4v16H3zM7 6h4v14H7zM12 5l4-1 5 15-4 1zM3 16h4M7 9h4'
  };
  function icon(key){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[key]);svg.append(path);return svg;
  }
  function metadata(row){
    if(quiz(row))return ['Trắc nghiệm',row.questions?row.questions+' câu':'',row.minutes?row.minutes+' phút':'Không giới hạn'].filter(Boolean).join(' · ');
    return ['Tự luận',row.main?.type==='docx'?'Word':'PDF',row.hasRubric?'Có đáp án':'',row.allowDownload===false?'Chỉ xem':''].filter(Boolean).join(' · ');
  }
  function list(){
    dismiss();setRoute(route,true);
    const heading=make('header',null,'page-header'),intro=make('div');
    intro.append(make('h1','Tài liệu miễn phí'),make('p',manage?'Quản lý đề đã đăng và tài liệu đang ẩn.':'Đề luyện thi và bài tập Sinh học theo mục tiêu ôn tập.'));
    heading.append(intro);
    if(admin()){
      const controls=make('div',null,'fl-row'),add=button('Thêm tài liệu',()=>edit(),'fl-main');
      add.prepend(icon('plus'));
      controls.append(button(manage?'Xem như học viên':'Quản lý kho',()=>open(!manage)),add);
      heading.append(controls);
    }
    const panel=make('div',null,'fl-index'),tools=make('div',null,'fl-tools');
    const searchbox=make('label',null,'fl-find'),search=make('input');
    search.type='search';search.placeholder='Tìm tên đề, chủ đề…';
    search.setAttribute('aria-label','Tìm tài liệu');search.value=query;
    searchbox.append(icon('search'),search);
    const filters=make('div',null,'fl-groups'),results=make('div',null,'fl-results');
    filters.setAttribute('role','group');filters.setAttribute('aria-label','Nhóm tài liệu');
    const summary=make('div',null,'fl-summary'),count=make('strong'),order=make('select');
    count.setAttribute('aria-live','polite');order.setAttribute('aria-label','Sắp xếp tài liệu');
    for(const [value,text] of [['newest','Mới cập nhật'],['title','Tên từ A đến Z']]){
      const option=make('option',text);option.value=value;option.selected=sort===value;order.append(option);
    }
    const tagMenu=make('select',null,'fl-tag-filter'),names=tagNames(rows);
    tagMenu.setAttribute('aria-label','Lọc theo tag');
    if(!names.some(t=>tagKey(t)===tagFilter))tagFilter='';
    for(const name of ['',...names]){
      const option=make('option',name||'Tất cả tag');
      option.value=tagKey(name);option.selected=option.value===tagFilter;tagMenu.append(option);
    }
    tagMenu.onchange=()=>{tagFilter=tagMenu.value;limit=50;draw();};
    summary.append(count,order);
    if(names.length)summary.append(tagMenu);
    tools.append(filters,searchbox);panel.append(tools,summary,results);
    catalog.replaceChildren(heading,panel);
    function draw(append=false){
      if(!append)results.replaceChildren();
      for(const b of filters.children)b.setAttribute('aria-pressed',String(b.dataset.group===selected));
      const key=fold(query.trim());
      const found=rows.filter(r=>(!selected||r.group===selected)&&(!tagFilter||r.tags?.some(t=>tagKey(t)===tagFilter))&&contains(r,key));
      if(sort==='title')found.sort((a,b)=>titleSort.compare(a.title,b.title));
      count.textContent=found.length+' tài liệu';
      if(!found.length){
        const empty=make('div',null,'fl-empty'),filtered=selected||key||tagFilter;
        empty.append(icon(filtered?'search':'books'),make('h2',filtered?'Không tìm thấy tài liệu':'Chưa có tài liệu nào'));
        if(filtered)empty.append(button('Xóa bộ lọc',()=>{tagFilter=selected=query=search.value='';tagMenu.querySelector('option').selected=true;limit=50;draw();search.focus();}));
        else empty.append(note(admin()?'Chọn “Thêm tài liệu” để đăng đề đầu tiên.':'Các đề luyện tập sẽ xuất hiện tại đây khi được đăng.'));
        results.append(empty);return;
      }
      for(const row of found.slice(append?results.childElementCount:0,limit)){
        const item=make('article',null,'fl-entry'),hidden=row.published===false;
        const link=hidden?make('div',null,'fl-link'):button('',()=>{
          focusCode=row.code;returnScroll=currentUser?window.scrollY:$('authOverlay').scrollTop;
          setRoute(route+'/'+encodeURIComponent(row.code));detail(row);
        },'fl-link');
        const badge=make('span',null,'fl-symbol '+(quiz(row)?'quiz':'file')),copy=make('span',null,'fl-copy');
        badge.append(icon(quiz(row)?'quiz':'file'));
        copy.append(make('strong',row.title),make('span',metadata(row)));
        showTags(copy,row.tags);
        const group=make('span',row.group,'fl-group');
        if(hidden)group.append(make('span','Đang ẩn'));
        link.append(badge,copy,group);
        if(!hidden)link.append(icon('next'));
        item.append(link);
        if(manage){
          const acts=make('div',null,'fl-row');
          acts.append(button('Sửa',()=>edit(row)),button(hidden?'Hiện':'Ẩn',()=>change(row,hidden?'publish':'hide')),button('Gỡ',()=>change(row,'remove'),'fl-remove'));
          item.append(acts);
        }
        results.append(item);
        if(focusCode===row.code)link.focus({preventScroll:true});
      }
      if(found.length>limit)results.append(button('Xem thêm tài liệu',()=>{
        const first=limit;results.lastElementChild.remove();limit+=50;draw(true);results.children[first]?.querySelector('button')?.focus();
      },'fl-more'));
    }
    for(const g of ['',...groups]){
      const b=button(g||'Tất cả',()=>{selected=g;limit=50;draw();});b.dataset.group=g;filters.append(b);
    }
    search.oninput=()=>{query=search.value;limit=50;draw();};
    order.onchange=()=>{sort=order.value;limit=50;draw();};
    draw();if(!manage)history(catalog);watchDrive();
    if(focusCode){scroll(returnScroll);focusCode=null;}
  }
  let updating=false;
  async function change(r,action){
    if(updating||!admin()||!manage)return;
    if(action==='remove'&&!confirm('Gỡ “'+r.title+'” khỏi kho? Các lượt đã lưu vẫn được giữ.'))return;
    const v=version,table=catalog.querySelector('.fl-index'),controls=catalog.querySelector('.page-header .fl-row');
    const y=window.scrollY;
    const status=note('Đang cập nhật…');status.setAttribute('role','status');
    table.setAttribute('aria-busy','true');table.inert=controls.inert=updating=true;controls.prepend(status);
    let saved=false;
    try{
      await BioBling.call('/free/state',{code:r.code,version:r.version,action},{signal:task.signal});
      saved=true;
      if(v!==version)return;
      const data=await BioBling.call('/free/manage',{}, {signal:task.signal});
      if(v!==version)return;
      rows=catalogRows(data);
      list();scroll(y);
    }catch(e){
      if(v!==version)return;
      if(saved||e.status===409){
        catalog.replaceChildren(note(saved?'Đã lưu thay đổi. Hãy tải lại danh sách.':e.message),button('Tải lại',()=>open(true)));
      }else alert(e.message);
    }finally{
      table.removeAttribute('aria-busy');table.inert=controls.inert=updating=false;status.remove();
    }
  }
  function detail(row,part){
    dismiss();const box=make('article',null,'fl-detail'),v=version;
    const back=button('Tất cả tài liệu',()=>{
      if(window.history.state?.fromFreeList)window.history.back();
      else list();
    },'fl-back'),title=make('h1',row.title);
    back.prepend(icon('back'));title.tabIndex=-1;
    catalog.replaceChildren(back,box);
    box.append(make('div',row.group+' · '+metadata(row),'fl-category'),title);showTags(box,row.tags);
    if(row.description)box.append(make('p',row.description));
    scroll(0);title.focus({preventScroll:true});
    const actions=make('div',null,'fl-row'),message=note(''),reader=make('div');
    message.setAttribute('role','status');
    // Only prepare metadata. Every page and original still gets its own access check.
    let reading=false;
    const pending=new Map(),signal=task.signal,uid=currentUser?.uid;
    function read(type){
      const entry=pending.get(type);
      if(entry&&(entry.loading||Date.now()-entry.start<12000))return entry.promise;
      const next={start:Date.now(),loading:true};
      next.promise=BioBling.call('/free/read',{code:row.code,part:type},{signal})
        .finally(()=>{next.loading=false;});
      next.promise.catch(()=>{if(pending.get(type)===next)pending.delete(type);});
      pending.set(type,next);
      return next.promise;
    }
    function warm(type){
      if(reading||!uid||uid!==currentUser?.uid||signal.aborted||document.hidden||typeof navigator==='undefined')return;
      if(navigator.onLine===false||navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||''))return;
      read(type);
    }
    function readerButton(label,type,cls){
      const b=button(label,()=>unlock(type),cls);
      if(type==='pdf'?row.main:row.answer){
        b.onfocus=b.onpointerdown=b.onpointerenter=()=>warm(type);
      }
      return b;
    }
    async function unlock(type){
      if(!currentUser){
        userIntent={code:row.code,part:type};
        openAuthPopup('register');return;
      }
      if(type==='start'){
        const exam={code:row.code,title:row.title,scope:'free',format:'word'};
        dismiss();return startExamRoom(exam,false,readExamDraft(exam));
      }
      for(const b of actions.children)b.disabled=true;
      message.textContent='Đang mở tệp…';
      try{
        if(type==='pdf'?row.main:row.answer){
          const uid=currentUser.uid,code=row.code;
          const file=await read(type);
          if(v!==version||currentUser?.uid!==uid)return;
          reading=true;
          pending.clear();message.textContent='';
          const link=type==='rubric'?contact('Gửi bài làm để Mentor góp ý miễn phí (lần đầu) ↗'):null;
          DocumentReader.open({...file,title:row.title+(link?' · Đáp án và barem':'')},
            {code,part:type,contact:link,back:()=>{
              if(v!==version||currentUser?.uid!==uid||root.open)return;
              reading=false;
              for(const b of actions.children)b.disabled=false;
            }});
          return;
        }
        const {pdf}=await BioBling.call('/free/resource',{code:row.code,part:type},{signal:task.signal});
        if(v!==version)return;
        const bytes=DocumentReader.decode(pdf);
        if(type==='pdf'){
          download(bytes,row.title);message.textContent='Đã chuẩn bị tệp PDF.';
          reader.replaceChildren(button('Tải lại PDF',()=>download(bytes,row.title)));
        }else{
          await showRubric(bytes,row,reader,v);
          if(v===version)message.textContent='';
        }
      }catch(e){reading=false;if(v===version)message.textContent=e.message;}
      finally{if(v===version&&!reading)for(const b of actions.children)b.disabled=false;}
    }
    if(quiz(row))actions.append(button('Làm đề online',()=>unlock('start'),'fl-main'));
    if(row.main)actions.append(readerButton('Xem đề '+(row.main.type==='pdf'?'PDF':'Word'),'pdf',quiz(row)?'':'fl-main'));
    if(row.hasPdf)actions.append(button('Tải đề PDF',()=>unlock('pdf'),quiz(row)?'':'fl-main'));
    if(row.hasRubric)actions.append(readerButton('Xem đáp án và barem','rubric'));
    box.append(actions,message,reader);
    if(!part&&row.main&&!quiz(row)&&uid&&typeof setTimeout==='function'){
      // Do this once on entry, never on every catalog row.
      const timer=setTimeout(()=>warm('pdf'),180);
      signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    }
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
  // Use the same sanitized Word blocks as the exam importer. The browser lays out
  // Vietnamese text, tables and gene fractions, then we paint only the visible runs.
  async function wordPages(file,signal,progress){
    const {body,geneStyle}=await window.freeWordContent(file,signal);
    signal.throwIfAborted();
    const host=make('div'),shadow=host.attachShadow({mode:'closed'});
    host.style.cssText='position:fixed;left:-10000px;top:0;pointer-events:none;width:704px;';
    shadow.append(geneStyle,make('style',
      ':host{font:18px/1.45 "Times New Roman",serif;white-space:pre-wrap;overflow-wrap:anywhere}'+
      '.paper>div{margin-bottom:7px}img{display:block;margin:8px auto;max-width:100%;max-height:900px}'+
      'table{border-collapse:collapse;width:100%;table-layout:fixed}td{padding:5px;border:1px solid #555}'),body);
    body.className='paper';document.body.append(host);
    const canvas=make('canvas'),ctx=canvas.getContext('2d',{alpha:false});
    const invalid=()=>Error('Bố cục Word quá phức tạp. Hãy xuất PDF để giữ nguyên nội dung.');
    try{
      await Promise.all([...body.querySelectorAll('img')].map(i=>i.decode()));
      await document.fonts.ready;signal.throwIfAborted();
      const origin=body.getBoundingClientRect(),height=1004;
      if(origin.height>height*120||body.scrollWidth>706)throw invalid();
      const marks=[],frames=[];
      let yieldAt=performance.now()+10;
      async function yieldLayout(){
        if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();yieldAt=performance.now()+10;
      }
      function mark(r,draw,list=marks){
        list.push({top:r.top-origin.top,bottom:r.bottom-origin.top,draw});
      }
      for(const el of body.querySelectorAll('td,img,.bb-gene')){
        if(performance.now()>=yieldAt)await yieldLayout();
        const r=el.getBoundingClientRect(),x=r.left-origin.left;
        if(el.tagName==='TD')mark(r,y=>ctx.strokeRect(x,y,r.width,r.height),frames);
        else if(el.tagName==='IMG')mark(r,y=>ctx.drawImage(el,x,y,r.width,r.height));
        else{
          const line=el.firstElementChild.getBoundingClientRect();
          mark(r,y=>ctx.fillRect(x,y+line.bottom-r.top-1,r.width,1.25));
        }
      }
      const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT),range=document.createRange();
      for(let node;node=walker.nextNode();){
        const parent=node.parentElement,style=getComputedStyle(parent);
        if(!parseFloat(style.fontSize))continue;
        const font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
        const underline=parent.closest('u');
        for(const match of node.data.matchAll(/\S+/gu)){
          if(performance.now()>=yieldAt)await yieldLayout();
          const word=match[0];
          range.setStart(node,match.index);range.setEnd(node,match.index+word.length);
          const rects=range.getClientRects();
          if(rects.length>1)throw invalid();
          if(!rects.length)continue;
          const r=rects[0],x=r.left-origin.left;
          if(!r.width)continue;
          mark(r,y=>{
            ctx.font=font;ctx.fillText(word,x,y+r.height/2,r.width+1);
            if(underline)ctx.fillRect(x,y+r.height-1,r.width,1);
          });
          if(marks.length>50000)throw invalid();
        }
      }
      if(!marks.length)throw Error('Không tìm thấy nội dung trong Word.');
      marks.sort((a,b)=>a.top-b.top);
      const pages=[];
      let size=0,first=0;
      canvas.width=1568;canvas.height=2216;
      ctx.scale(2,2);ctx.textBaseline='middle';ctx.strokeStyle='#555';
      for(let start=0;start<origin.height;){
        signal.throwIfAborted();
        let end=start+height;
        // Only examine runs that could touch this page. A table frame can span pages.
        let last=first;
        while(last<marks.length&&marks[last].top<end)last++;
        for(let i=last-1;i>=first;i--){
          const m=marks[i];
          if(m.bottom>end&&m.top<end)end=m.top;
        }
        if(end<=start||pages.length>=120)throw invalid();
        progress('Đang dàn trang Word · Trang '+(pages.length+1));
        ctx.fillStyle='#fff';ctx.fillRect(0,0,784,1108);ctx.fillStyle='#111';
        ctx.save();ctx.beginPath();ctx.rect(39,51,706,end-start+2);ctx.clip();
        for(const m of frames)if(m.bottom>start&&m.top<end)m.draw(52+m.top-start);
        while(first<last&&marks[first].top<end){
          const m=marks[first++];
          if(m.bottom>start)m.draw(52+m.top-start);
        }
        ctx.restore();
        const page=await DocumentReader.encodePage(canvas,(10000000-size)/Math.max(1,Math.ceil((origin.height-start)/height)));
        if((size+=page.length)>10000000)throw invalid();
        pages.push(page);start=end;
        if(first===marks.length)break;
      }
      return pages;
    }finally{host.remove();canvas.width=0;}
  }
  function edit(row=null,startDrive=false){
    if(!admin())return;
    reviewChanged=false;
    const box=view(row?'Chỉnh sửa tài liệu':'Thêm tài liệu',exitEditor),signal=task.signal;
    root.classList.add('is-editing');
    const form=make('form',null,'fl-editor');
    const left=make('div',null,'fl-stack'),right=make('div',null,'fl-stack');
    box.append(form);form.append(left,right);
    const icon=name=>{
      const icons={'folder-open':'fa-folder-open','pen-to-square':'fa-pen-to-square',sliders:'fa-sliders',
        laptop:'fa-laptop',cloud:'fa-cloud','cloud-arrow-up':'fa-cloud-arrow-up','list-check':'fa-list-check'};
      const el=make('i',null,'fa-solid '+icons[name]);el.setAttribute('aria-hidden','true');return el;
    };
    function section(parent,name,symbol){
      const el=make('section',null,'fl-panel'),h=make('h3',name);
      h.prepend(icon(symbol));el.append(h);parent.append(el);return el;
    }
    const source=section(left,'Nguồn và tệp tài liệu','folder-open');
    const info=section(right,'Thông tin hiển thị','pen-to-square');
    const access=section(right,'Quyền xem và xuất bản','sliders');
    access.classList.add('fl-access');
    const tabs=make('div',null,'fl-tabs'),local=make('div',null,'fl-stack'),drive=make('div',null,'fl-stack');
    const fromPC=button('Tải từ máy tính',()=>switchTab(false)),fromDrive=button('Google Drive',()=>switchTab(true));
    fromPC.prepend(icon('laptop'));fromDrive.prepend(icon('cloud'));
    tabs.append(fromPC,fromDrive);tabs.hidden=!!row;source.append(tabs,local,drive);
    const status=make('div',null,'fl-state'),footer=make('footer',null,'fl-foot');
    status.setAttribute('role','status');
    const save=make('button','Lưu tài liệu','fl-main');save.type='submit';
    const closeEditor=button('Hủy',exitEditor);
    footer.append(status,closeEditor,save);form.append(footer);
    let paper=null,manual=!!row,cloud=false,busy=false,settings,loaded=false,dirty=false;
    const input=(max=160)=>{const el=make('input');el.maxLength=max;return el;};
    function field(parent,label,control,initial=''){
      const el=make('label',label,'fl-field');control.value=initial;el.append(control);parent.append(el);return control;
    }
    const title=field(info,'Tên tài liệu',input(),row?.title);
    title.name='title';title.placeholder='Tự điền khi chọn tệp đề';
    let pickedGroup=!!row;
    function suggestGroup(){
      if(!pickedGroup)localOptions.group=detectHsg(title.value)||detectHsg(main.file?.name)||groups[0];
    }
    title.oninput=()=>{manual=!!title.value.trim();suggestGroup();refresh();};
    const chips=make('div',null,'fl-row fl-chips');
    chips.setAttribute('role','group');chips.setAttribute('aria-label','Danh mục');
    const category=make('div','Danh mục','fl-field');category.append(chips);info.append(category);
    const localOptions={tags:[...(row?.tags||[])],group:row?.group||groups[0],only:row?row.allowDownload===false:true,published:!!row?.published};
    const driveOptions={tags:[],group:groups[0],only:true,published:false};
    const options=()=>cloud?driveOptions:localOptions;
    for(const name of groups)chips.append(button(name,()=>{options().group=name;if(cloud)dirty=true;else pickedGroup=true;refresh();}));
    const knownTags=new Map();
    const suggestions=make('datalist');suggestions.id='fl-known-tags';form.append(suggestions);
    function remember(names){
      for(const name of names){
        const key=tagKey(name);
        if(knownTags.has(key))continue;
        knownTags.set(key,name);
        const option=make('option');option.value=name;suggestions.append(option);
      }
    }
    remember(tagNames(rows));
    function tagPicker(parent,state,label,onChange){
      const wrap=make('div',null,'fl-field fl-tag-picker'),line=make('div',null,'fl-tag-line');
      const field=input(40),chosen=make('div',null,'fl-tag-list'),hint=make('small','','is-error');
      field.placeholder='Chọn hoặc tạo tag…';field.setAttribute('aria-label',label);
      field.setAttribute('list',suggestions.id);field.autocomplete='off';
      field.value=state.pendingTag||'';
      field.oninput=()=>{state.pendingTag=field.value;hint.textContent='';};
      hint.setAttribute('role','alert');
      function paint(){
        chosen.replaceChildren();
        for(const name of state.tags){
          const remove=button(name+' ×',()=>{
            state.tags=state.tags.filter(t=>t!==name);hint.textContent='';paint();onChange();field.focus();
          },'fl-tag-pill');
          remove.setAttribute('aria-label','Gỡ tag '+name);chosen.append(remove);
        }
      }
      function commit(){
        const name=field.value.normalize('NFC').trim().replace(/\s+/g,' ');
        if(!name)return true;
        const key=tagKey(name),duplicate=state.tags.some(t=>tagKey(t)===key);
        if(/[\p{Cc}\p{Cf}]/u.test(name)||name.length>40||!duplicate&&state.tags.length>=10){
          hint.textContent=state.tags.length>=10?'Tối đa 10 tag.':'Tag không hợp lệ.';
          field.focus();return false;
        }
        if(!duplicate){
          remember([name]);state.tags.push(knownTags.get(key));paint();onChange();
        }
        state.pendingTag=field.value=hint.textContent='';return true;
      }
      field.onkeydown=e=>{
        if(e.key==='Enter'&&!e.isComposing){e.preventDefault();commit();}
      };
      const add=button('+ Thêm',()=>{commit();field.focus();});
      add.setAttribute('aria-label','Thêm tag');
      line.append(field,add);wrap.append(make('span',label),line,chosen,hint);parent.append(wrap);
      remember(state.tags);paint();
      return {wrap,commit,paint,field};
    }
    const localTags=tagSupport&&tagPicker(info,localOptions,'Tag tài liệu',()=>{});
    const driveTags=tagSupport&&tagPicker(info,driveOptions,'Tag mặc định cho tệp mới',()=>{dirty=true;refresh();});
    if(driveTags){
      driveTags.field.addEventListener('input',()=>{
        if(!dirty&&driveTags.field.value.trim()){dirty=true;refresh();}
      });
    }
    const details=make('details',null,'fl-extra'),summary=make('summary','Mô tả và xem trước');
    summary.append(make('small','Không bắt buộc'));details.append(summary);info.append(details);
    function area(label,name,max){
      const a=field(details,label,make('textarea'),row?.[name]);a.name=name;a.maxLength=max;
      a.rows=2;a.placeholder='Không bắt buộc';return a;
    }
    const description=area('Mô tả ngắn','description',900),preview=area('Nội dung xem trước công khai','preview',1400);
    function toggle(label,on,change){
      const line=make('label',null,'fl-switch'),el=make('input');
      el.type='checkbox';el.setAttribute('role','switch');el.checked=on;
      el.onchange=()=>{change(el.checked);if(cloud)dirty=true;refresh();};
      line.append(make('span',label),el);access.append(line);return el;
    }
    const only=toggle('Chỉ xem trên web (không cho tải)',true,x=>options().only=x);
    const cover=toggle('Công khai ảnh trang đầu làm xem trước',!!row?.hasImage,()=>{});
    const publish=toggle('Hiển thị ngay trong kho miễn phí',false,x=>options().published=x);
    const privacy=note('');access.append(privacy);
    const slots=[];
    function attachment(part,label,existing){
      const wrap=make('div',null,'fl-file'),caption=make('div',label,'fl-caption'),hint=make('small');
      caption.append(hint);
      const select=input();select.type='file';select.accept='.docx,.pdf';select.hidden=true;
      select.setAttribute('aria-label',label);
      const zone=make('div',null,'fl-zone'),message=note('');
      message.setAttribute('role','status');
      const sample=make('details',null,'fl-sample');
      wrap.append(caption,select,zone,message,sample);local.append(wrap);
      const slot={part,hint,existing,file:existing,zone,message,select,sample};slots.push(slot);
      function draw(){
        zone.replaceChildren();sample.replaceChildren();sample.hidden=true;
        const f=slot.file;
        zone.classList.toggle('has-file',!!f);
        if(!f){
          const pick=button('Kéo tệp vào đây hoặc chọn tệp',()=>select.click(),'fl-pick');
          pick.prepend(icon('cloud-arrow-up'));pick.append(make('small','Word (.docx) hoặc PDF · Tối đa 6 MB'));
          zone.append(pick);return;
        }
        const meta=make('div',null,'fl-meta'),badge=make('b',f.type==='pdf'?'PDF':'Word','fl-ext '+f.type);
        const size=f.size?(f.size>=1048576?(f.size/1048576).toFixed(1)+' MB':Math.ceil(f.size/1024)+' KB'):'Đã lưu';
        meta.append(make('strong',f.name),make('small',size+(slot.pages?' · '+slot.pages.length+' trang':'')));
        const change=button('Đổi tệp',()=>select.click()),remove=button('Gỡ',()=>choose(null),'fl-remove');
        remove.setAttribute('aria-label','Gỡ '+label.toLowerCase());
        zone.append(badge,meta,change,remove);
        if(slot.pages){
          const image=make('img');image.alt='Bản đọc của '+f.name;
          const nav=make('div',null,'fl-row'),pos=make('span');
          let index=0;
          const prev=button('Trước',()=>show(index-1)),next=button('Sau',()=>show(index+1));
          function show(i){
            index=i;image.src='data:image/jpeg;base64,'+slot.pages[i];
            pos.textContent=(i+1)+' / '+slot.pages.length;prev.disabled=!i;next.disabled=i===slot.pages.length-1;
          }
          nav.append(prev,pos,next);sample.hidden=false;
          sample.append(make('summary','Kiểm tra bản đọc'),nav,image);
          sample.ontoggle=()=>{if(sample.open&&slot.pages)show(0);};
        }
      }
      async function choose(file){
        if(busy)return;
        select.value='';message.textContent='';
        if(!file){
          slot.file=null;slot.ref=slot.pages=null;
          if(part==='pdf'){cover.checked=false;if(!manual)title.value=paper?.exam.title||'';suggestGroup();}
          draw();refresh();return;
        }
        const type=file.name.split('.').pop().toLowerCase();
        if(!/\.(docx|pdf)$/i.test(file.name)||file.size>6291456||!file.size){
          message.textContent='Hãy chọn tệp DOCX hoặc PDF có nội dung, tối đa 6 MB.';return;
        }
        busy=true;refresh();
        try{
          const pages=await convert(file,type,t=>message.textContent=t);
          signal.throwIfAborted();
          slot.pages=pages;slot.ref=null;slot.file={name:file.name,size:file.size,type,blob:file};
          if(part==='pdf'){
            if(!manual||!title.value.trim())title.value=file.name.replace(/\.(pdf|docx)$/i,'')
              .replace(/_+|[-–—]{2,}|(?<!\d)-|-(?!\d)/g,' ').replace(/\s+/g,' ').trim().slice(0,160);
            suggestGroup();cover.checked=false;
          }
          draw();
          message.textContent=type==='docx'?'Word đã dàn lại trang. Kiểm tra hình, bảng và số câu trước khi lưu.':'Đã sẵn sàng để lưu.';
        }catch(e){message.textContent=e.message||'Không đọc được tệp.';}
        finally{busy=false;if(!signal.aborted)refresh();}
      }
      select.onchange=()=>{if(select.files[0])choose(select.files[0]);};
      zone.ondragover=e=>{e.preventDefault();if(!busy)zone.classList.add('dragging');};
      zone.ondragleave=()=>zone.classList.remove('dragging');
      zone.ondrop=e=>{
        e.preventDefault();zone.classList.remove('dragging');
        if(e.dataTransfer.files.length===1)choose(e.dataTransfer.files[0]);
        else message.textContent='Chọn một tệp cho mỗi ô.';
      };
      draw();return slot;
    }
    const legacy=name=>({type:'pdf',legacy:true,name:name+'.pdf'});
    const main=attachment('pdf','Tệp đề',row?.main||(row?.hasPdf?legacy('Đề'):null));
    attachment('rubric','Đáp án / Barem',row?.answer||(row?.hasRubric?legacy('Barem'):null));
    const auto=section(left,'Trắc nghiệm tự chấm','list-check');
    const mapping=make('details'),tags=make('div',null,'fl-tags');
    mapping.append(make('summary','Gắn chuyên đề cho từng câu (tùy chọn)'),tags);mapping.hidden=true;
    const existingQuiz=row?.kind==='quiz';
    const upload=button(existingQuiz?'Thay đề Word và đáp án':'Nhập đề Word và đáp án tự động',()=>{
      window.importFreePaper(title.value,payload=>{
        if(signal.aborted||!form.isConnected||!payload)return;
        paper=payload;
        if(!title.value.trim())title.value=paper.exam.title;
        suggestGroup();
        upload.textContent='Đã nhập '+paper.items.length+' câu · Thay đề Word';
        tags.replaceChildren();
        for(const q of paper.items){
          const label=make('label',({mc:'TN',tf:'Đ/S',short:'TLN'})[q.type]+' '+q.no);
          const tag=input(100);tag.dataset.key=({mc:'mcq',tf:'tf',short:'sa'})[q.type]+'_'+q.no;
          tag.placeholder='Ví dụ Di truyền liên kết';label.append(tag);tags.append(label);
        }
        mapping.hidden=false;refresh();
      });
    },'fl-import');
    const clearQuiz=button('Bỏ đề tự chấm',()=>{
      paper=null;tags.replaceChildren();mapping.hidden=true;upload.textContent='Nhập đề Word và đáp án tự động';refresh();
    });
    auto.append(upload,clearQuiz,mapping);
    async function convert(file,type,progress){
      progress('Đang đọc tệp…');
      if(type==='docx')return wordPages(file,signal,progress);
      return DocumentReader.render(new Uint8Array(await file.arrayBuffer()),progress,()=>signal.throwIfAborted());
    }
    const indicator=driveIndicator();
    let statusError=null,reading=false,operation='',lastPoll=0;
    drive.append(indicator.box);
    const folder=field(drive,'Liên kết hoặc ID thư mục',input(1000));
    folder.placeholder='https://drive.google.com/drive/folders/…';
    folder.oninput=()=>{dirty=true;refresh();};
    const actions=make('div',null,'fl-row');
    const scan=button('Đồng bộ ngay',()=>driveAction('scan'));
    const disconnect=button('Ngắt liên kết',()=>driveAction('remove'),'fl-remove');
    const reload=button('Cập nhật trạng thái',()=>loadStatus(false,true));
    actions.append(scan,disconnect,reload);
    const help=make('a','Mã cập nhật cho Apps Script ↗');
    help.href='/drive-upgrade.txt';help.target='_blank';help.rel='noopener';
    const tree=toggle('Quét thư mục con và duyệt theo lô',false,()=>{});
    const shared=toggle('Cho phép đọc nguồn đã chia sẻ',false,()=>{});
    const treeLine=tree.parentElement,sharedLine=shared.parentElement;
    const helpText=note('');
    drive.append(treeLine,sharedLine,helpText,help,actions);
    const cloudInfo=note('');
    info.append(cloudInfo);
    const review=section(form,'Duyệt tài liệu từ Drive','list-check');
    review.classList.add('fl-review');form.append(footer);
    const progress=make('progress'),counts=note(''),toolbar=make('div',null,'fl-row'),cards=make('div',null,'fl-candidates');
    progress.setAttribute('aria-label','Tiến độ tạo bản đọc');counts.setAttribute('aria-live','polite');
    const filters=make('div',null,'fl-row fl-chips'),q=input();
    q.placeholder='Tìm tỉnh, trường, mã đề…';q.setAttribute('aria-label','Tìm trong kết quả quét');
    const batch=24;
    let shown=batch;
    q.oninput=()=>{shown=batch;drawRows();};
    q.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
    const selectedRows=new Map(),choices=new Map();
    const stateNames={queued:'Đang xử lý',review:'Cần chọn bản',ready:'Sẵn sàng',error:'Cần thử lại',
      linked:'Đã nhập riêng',draft:'Đã lưu nháp',published:'Đã đăng',removed:'Đã gỡ'};
    let allRows=[],revision='',filter='all',requestNo=0;
    canCloseDrive=()=>{
      if(cloud&&busy){status.textContent='Chờ máy chủ xác nhận trước khi đóng.';return false;}
      if(dirty||selectedRows.size||[...choices.values()].some(c=>c.changed||c.pendingTag)){
        return confirm('Đóng và bỏ các thay đổi chưa lưu? Tác vụ Drive đã nhận vẫn chạy theo lịch.');
      }
      return true;
    };
    function safePick(r){
      const c=choices.get(r.treeKey);
      return r.phase==='ready'&&!r.notes.length&&!r.existing&&(!c||c.main===r.main&&c.answer===r.answer);
    }
    const pickAll=button('Chọn bản sẵn sàng',()=>{
      for(const r of visibleRows())if(safePick(r)&&selectedRows.size<100)
        selectedRows.set(r.treeKey,r.token);
      drawRows();
    });
    const unpick=button('Bỏ chọn',()=>{selectedRows.clear();drawRows();});
    const toDraft=button('Lưu nháp',()=>approve(false)),toPublic=button('Đăng đã chọn',()=>approve(true),'fl-main');
    toolbar.append(pickAll,unpick,toDraft,toPublic);
    for(const [k,label] of [['all','Tất cả'],['ready','Sẵn sàng'],['check','Cần xem lại'],['queued','Đang xử lý'],['done','Đã nhập']]){
      const b=button(label,()=>{filter=k;shown=batch;drawRows();});b.dataset.filter=k;filters.append(b);
    }
    review.append(counts,progress,filters,q,toolbar,cards);
    function visibleRows(){
      const query=fold(q.value.trim());
      return allRows.filter(r=>(filter==='all'||filter===r.phase||
        filter==='check'&&(['error','review'].includes(r.phase)||r.phase==='ready'&&(r.notes.length||r.existing))||
        filter==='done'&&['published','draft','removed'].includes(r.phase))&&
        contains(r,query));
    }
    function syncButtons(visible=visibleRows()){
      const n=selectedRows.size;
      unpick.disabled=toDraft.disabled=toPublic.disabled=!n;
      toDraft.disabled||=allRows.some(r=>selectedRows.has(r.treeKey)&&r.existing);
      toPublic.textContent='Đăng đã chọn ('+n+')';
      const ready=visible.filter(safePick).length;
      pickAll.disabled=!ready;
      pickAll.textContent='Chọn bản sẵn sàng ('+ready+')';
    }
    function selectControl(label,values,initial){
      const s=make('select');s.setAttribute('aria-label',label);
      for(const [value,name,disabled] of values){
        const o=make('option',name);o.value=value;o.disabled=!!disabled;o.selected=value===initial;s.append(o);
      }
      return s;
    }
    function drawRows(append=false){
      for(const b of filters.children)b.setAttribute('aria-pressed',String(filter===b.dataset.filter));
      const visible=visibleRows();if(!append)cards.replaceChildren();syncButtons(visible);
      if(!visible.length)cards.append(note('Không có mục phù hợp.'));
      for(const r of visible.slice(cards.childElementCount,shown)){
        const key=r.treeKey,el=make('article',null,'fl-candidate'),head=make('div',null,'fl-row');
        const pick=make('input');pick.type='checkbox';pick.checked=selectedRows.has(key);pick.disabled=!['ready','draft'].includes(r.phase);
        pick.setAttribute('aria-label','Chọn '+r.title);
        pick.onchange=()=>{
          if(pick.checked&&selectedRows.size>=100){pick.checked=false;fail('Mỗi lần chọn tối đa 100 đề.');return;}
          if(pick.checked)selectedRows.set(key,r.token);else selectedRows.delete(key);syncButtons();
        };
        head.append(pick,make('strong',r.title),make('span',stateNames[r.phase],'fl-phase fl-'+r.phase));el.append(head);
        if(r.notes.length||r.error)el.append(make('p',[...r.notes,r.error].filter(Boolean).join(' · '),'fl-warn'));
        const choice=choices.get(key)||{tags:[...(r.tags||[])],base:r.token,main:r.main,answer:r.answer,group:normalizeGroup(r.group)};
        choices.set(key,choice);
        const locked=['draft','published','removed','linked'].includes(r.phase);
        const grid=make('div',null,'fl-pair');
        const group=selectControl('Danh mục' ,groups.map(g=>[g,g]),choice.group);group.disabled=locked;
        group.onchange=()=>{choice.group=group.value;choice.changed=true;};
        const inputs={};
        for(const [part,label] of [['main','Đề thi'],['answer','Đáp án']]){
          const entries=r.files.filter(f=>part==='main'?f.role!=='answer':f.role==='answer');
          const defaults=part==='main'?'Chọn tệp đề':'Không kèm đáp án';
          const opts=entries.map(f=>[f.id,(f.role==='combined'?'[Gộp] ':'')+f.name+
            (f.size>6291456?' · Vượt 6 MB':f.disabled?' · Không thể đọc':''),f.disabled]);
          const s=inputs[part]=selectControl(label,[['',defaults],...opts],choice[part]||'');
          s.disabled=locked||!entries.length;
          const block=make('div',null,'fl-field');block.append(make('span',label),s);grid.append(block);
          const view=button('Xem trước',()=>previewDrive(r,r.files.find(f=>f.id===choice[part])));
          block.append(view);
          const update=()=>{
            const f=r.files.find(f=>f.id===choice[part]);
            view.hidden=!f?.pages;s.title=f?.name||defaults;
            if(f?.pages)view.textContent='Xem '+f.pages+' trang';
          };
          s.onchange=()=>{
            choice.changed=true;choice[part]=s.value;pick.checked=false;selectedRows.delete(key);syncButtons();update();
            pick.disabled=true;prepare.hidden=false;
            if(part==='main'&&r.files.find(f=>f.id===s.value)?.role==='combined'){
              inputs.answer.value='';inputs.answer.onchange();
            }
          };
          update();
        }
        const groupBlock=make('div',null,'fl-field');groupBlock.append(make('span','Danh mục'),group);
        const prepare=button(r.phase==='error'?'Thử lại':'Tạo bản đọc',async()=>{
          if(!choice.main)return fail('Chọn tệp đề trước khi tạo bản đọc.');
          await sendReview({action:'choose',treeKey:key,token:r.token,main:choice.main,answer:choice.answer});
        });
        prepare.hidden=locked||!['review','error'].includes(r.phase)&&choice.main===r.main&&choice.answer===r.answer;
        groupBlock.append(prepare);grid.append(groupBlock);el.append(grid);cards.append(el);
        if(!prepare.hidden)pick.disabled=true;
        if(tagSupport&&['ready','draft'].includes(r.phase)){
          choice.picker=tagPicker(el,choice,'Tag tài liệu',()=>{choice.changed=true;});
        }else showTags(el,r.tags);
      }
      if(shown<visible.length){
        const more=button('Xem thêm ('+shown+'/'+visible.length+')',()=>{
          more.remove();shown+=batch;drawRows(true);
        });
        cards.append(more);
      }
    }
    async function previewDrive(r,file){
      if(!file?.pages)return;
      const dialog=make('dialog');dialog.className='fl-proof';
      const bar=make('div'),img=make('img'),counter=make('span'),notice=note('');
      img.alt=file.name;img.draggable=false;img.oncontextmenu=e=>e.preventDefault();
      let page=1;
      const controller=new AbortController();
      const prev=button('Trước',()=>paint(page-1)),next=button('Sau',()=>paint(page+1));
      const close=()=>dialog.close();
      async function paint(n){
        prev.disabled=next.disabled=true;notice.textContent='Đang mở trang…';
        try{
          const d=await BioBling.call('/drive/free',{action:'preview',treeKey:r.treeKey,token:r.token,
            version:settings.source.version,file:file.id,page:n},{signal:controller.signal});
          const nextImage=new Image();nextImage.src='data:image/jpeg;base64,'+d.image;
          await nextImage.decode();
          if(controller.signal.aborted)return;
          page=n;counter.textContent=page+' / '+file.pages;
          img.src=nextImage.src;img.hidden=false;notice.textContent='';dialog.scrollTop=0;
        }catch(e){notice.textContent=e.message;}
        finally{prev.disabled=page<=1;next.disabled=page>=file.pages;}
      }
      bar.append(prev,counter,next,button('Đóng',close));dialog.append(bar,make('strong',file.name),notice,img);
      dialog.onclose=()=>{controller.abort();signal.removeEventListener('abort',close);dialog.remove();};
      document.body.append(dialog);signal.addEventListener('abort',close,{once:true});dialog.showModal();await paint(1);
    }
    async function approve(publishNow){
      const batchRows=allRows.filter(r=>selectedRows.get(r.treeKey)===r.token);
      for(const r of batchRows){
        const c=choices.get(r.treeKey);
        if(c?.picker&&!c.picker.commit())return fail('Kiểm tra tag của '+r.title);
      }
      const items=batchRows.map(r=>({
        ...(tagSupport?{tags:choices.get(r.treeKey)?.tags||r.tags||[]}:{}),
        treeKey:r.treeKey,token:r.token,group:choices.get(r.treeKey)?.group||normalizeGroup(r.group)
      }));
      if(!items.length)return;
      const updates=allRows.filter(r=>selectedRows.has(r.treeKey)&&r.existing&&r.phase!=='draft').length;
      if(publishNow&&!confirm('Đăng '+items.length+' tài liệu vào kho miễn phí, gồm cả đáp án đã chọn?'+
        (updates?' Có '+updates+' bản sẽ thay thế tài liệu đã có.':'')+
        (settings.source.allowDownload?' Học viên được tải tệp gốc.':' Học viên chỉ được xem trên web.')))return;
      await sendReview({action:'approve',items,publish:publishNow});
    }
    async function sendReview(body){
      if(busy||dirty)return;
      operation=body.action==='choose'?'Đang gửi lựa chọn…':body.publish?'Đang đăng tài liệu…':'Đang lưu nháp…';
      busy=true;refresh();let message,error;
      try{
        const r=await BioBling.call('/drive/free',{...body,version:settings.source.version},{signal});
        if(signal.aborted)return;
        if(body.action==='approve'){
          reviewChanged=true;
          for(const item of body.items)choices.delete(item.treeKey);
        }
        message=r.count?'Đã '+(body.publish?'đăng ':'lưu nháp ')+r.count+' tài liệu.':'Đã nhận lựa chọn.';
        await loadStatus(true);
      }catch(e){error=e.message;}
      finally{busy=false;operation='';if(!signal.aborted){refresh();if(error)fail(error);else if(!statusError)status.textContent=message;}}
    }
    function displayReview(){
      const report=settings?.review;
      review.hidden=!cloud||!tree.checked||dirty||!report;
      form.classList.toggle('has-review',!review.hidden);
      if(review.hidden)return;
      if(report.items&&revision!==report.revision){
        revision=report.revision;allRows=report.items.slice().sort((a,b)=>titleSort.compare(a.title,b.title));
        if(tagSupport)remember(tagNames(allRows));
        const byKey=new Map(allRows.map(r=>[r.treeKey,r]));
        for(const [key,token] of selectedRows){
          const r=byKey.get(key);
          if(!r||r.token!==token||!['ready','draft'].includes(r.phase))selectedRows.delete(key);
        }
        for(const [key,c] of choices){
          const r=byKey.get(key);
          if(!r||c.base!==r.token||[c.main,c.answer].some(v=>v&&!r.files.some(f=>f.id===v)))choices.delete(key);
        }
        drawRows();
      }
      progress.hidden=!report.remaining;
      progress.max=Math.max(1,report.count);progress.value=report.count-report.remaining;
      const ready=allRows.filter(r=>r.phase==='ready').length;
      const check=allRows.filter(r=>['review','error'].includes(r.phase)||r.phase==='ready'&&(r.notes.length||r.existing)).length;
      counts.textContent=report.folders+' thư mục con · '+report.count+' nhóm đề · '+ready+' sẵn sàng · '+check+' cần xem lại · '+
        report.remaining+' chờ tạo bản đọc · '+report.ignored+' mục bỏ qua';
    }
    function refresh(){
      form.setAttribute('aria-busy',String(busy));
      for(const el of form.querySelectorAll('section'))el.inert=busy;
      fromPC.setAttribute('aria-pressed',String(!cloud));fromDrive.setAttribute('aria-pressed',String(cloud));
      drive.hidden=cloudInfo.hidden=!cloud;local.hidden=auto.hidden=title.parentElement.hidden=details.hidden=cloud;
      title.required=!cloud;folder.required=cloud;
      if(tagSupport){localTags.wrap.hidden=cloud;driveTags.wrap.hidden=!cloud;driveTags.field.disabled=!loaded||!settings?.ready;}
      for(const chip of chips.children)chip.setAttribute('aria-pressed',String(chip.textContent===options().group));
      const graded=paper||existingQuiz;
      main.hint.textContent=graded?'Không bắt buộc':'Bắt buộc';
      slots[1].hint.textContent='Không bắt buộc';
      clearQuiz.hidden=!paper||existingQuiz;
      only.checked=options().only;publish.checked=options().published;
      cover.parentElement.hidden=cloud||main.file?.type!=='pdf';
      privacy.textContent=cover.checked&&!cover.parentElement.hidden?'Khách chưa đăng nhập cũng xem được trang đầu. Hãy kiểm tra trang này không có đáp án.':
        only.checked?'Học viên đọc từng trang trên BioBling.':'Học viên có thể tải tệp gốc, kể cả đáp án.';
      const src=settings?.source;
      const reviewing=cloud&&tree.checked;
      publish.parentElement.hidden=reviewing;
      treeLine.hidden=!cloud||!settings?.treeAvailable;
      sharedLine.hidden=!reviewing;
      helpText.textContent=reviewing?'Mỗi thư mục con tương ứng một đề. BioBling chỉ đọc nguồn và chờ bạn duyệt trước khi đăng. Không thay đổi quyền Drive.':
        'Chỉ đọc các tệp đề ngay trong thư mục riêng tư. Bật quét thư mục con nếu mỗi đề nằm trong một thư mục.';
      cloudInfo.textContent=reviewing?'Tự phân loại theo tên thư mục. Danh mục bạn chọn ở đây áp dụng khi tên chưa đủ rõ. Các bản thiếu trang hoặc trùng phiên bản sẽ chờ bạn chọn.':
        'Tên lấy từ từng tệp. Bạn có thể sửa tên, thêm mô tả và đáp án trong kho sau khi đồng bộ.';
      displayReview();
      save.textContent=cloud?reviewing?'Lưu và quét':'Lưu cấu hình':'Lưu tài liệu';
      const locked=cloud&&(!settings?.ready||!!statusError||!editorReady);
      save.disabled=busy||locked||reviewing&&(!settings?.treeReady||!!src&&!dirty);
      scan.disabled=busy||dirty||locked||reviewing&&!settings?.treeReady;scan.hidden=disconnect.hidden=!src;
      disconnect.disabled=busy||!!statusError;
      closeEditor.textContent=cloud?'Đóng':'Hủy';
      closeEditor.disabled=cloud&&busy;
      for(const b of root.querySelectorAll('.fl-bar button'))b.disabled=cloud&&busy;
      status.classList.remove('is-error');
      if(cloud){
        const needsUpgrade=settings?.connected&&(!settings.ready||reviewing&&!settings.treeReady);
        const phase=needsUpgrade&&!statusError?drivePhase({...settings,ready:false}):drivePhase(settings,allRows,statusError);
        const pending=['active','waiting'].includes(phase.kind);
        const blocked=locked||needsUpgrade;
        folder.disabled=blocked;
        info.inert=access.inert=busy||!!blocked;
        tree.disabled=!!locked;shared.disabled=!!blocked;
        review.inert=busy||!!blocked;
        scan.disabled||=pending;
        save.disabled||=!!src&&!dirty&&pending;
        help.hidden=!needsUpgrade;
        reload.disabled=busy||reading;
        reload.textContent=reading?'Đang kiểm tra…':statusError?'Thử lại':'Cập nhật trạng thái';
        helpText.hidden=!!blocked;
        if(!editorReady)indicator.paint({kind:'warning',title:'Chưa thể đồng bộ',detail:'Máy chủ chưa hỗ trợ nhập tài liệu Drive.'});
        else if(busy)indicator.paint({kind:'checking',title:operation||'Đang gửi yêu cầu…',detail:'Vui lòng chờ máy chủ xác nhận trước khi đóng.'});
        else indicator.paint(phase,settings);
        const problem=phase.kind==='error'||phase.kind==='warning'||!editorReady;
        status.classList.toggle('is-error',!busy&&problem);
        status.textContent=busy?operation||'Đang xử lý…':!editorReady?'Chưa thể đồng bộ':
          problem?phase.title:dirty?'Chưa lưu thay đổi':pending?'Đồng bộ nền · Có thể đóng':phase.title;
        if(!busy&&!dirty&&pending&&!selectedRows.size)closeEditor.textContent='Đóng và theo dõi';
      }else{
        info.inert=access.inert=busy;
        status.textContent=!editorReady?'Máy chủ cũ chỉ nhận đề tự chấm hoặc cặp PDF cho phép tải.':busy?'Đang xử lý…':
          publish.checked?'Sẽ hiển thị công khai':'Bản nháp';
      }
    }
    function switchTab(value){
      if(busy)return;
      cloud=value;if(cloud)driveVisited=true;
      refresh();if(cloud&&!reading)loadStatus();
    }
    async function loadStatus(force=false,manualCheck=false){
      if(!editorReady||signal.aborted||reading&&!force)return;
      const n=++requestNo;
      reading=true;lastPoll=Date.now();
      if(manualCheck||!loaded)refresh();
      try{
        const data=await BioBling.call('/drive/free',{action:'status',revision},{signal});
        if(signal.aborted||requestNo!==n)return;
        statusError=null;
        const src=data.source;
        if(!dirty||force){
          if(settings?.source?.version!==src?.version){
            selectedRows.clear();choices.clear();shown=batch;revision='';allRows=[];cards.replaceChildren();
          }
          if(tagSupport&&(!settings||settings.source?.version!==src?.version||force)){
            driveOptions.pendingTag=driveTags.field.value='';driveOptions.tags=[...(src?.tags||[])];remember(driveOptions.tags);driveTags.paint();
          }
          settings=data;folder.value=src?.folder||'';
          tree.checked=!!data.treeAvailable&&(src?!!src.tree:true);
          shared.checked=!!src?.shared;
          Object.assign(driveOptions,{group:normalizeGroup(src?.group)||groups[0],only:src?.allowDownload!==true,published:!!src?.published});
          dirty=false;
        }else if(settings?.source?.version===src?.version)settings=data;
      }catch(e){
        if(signal.aborted||requestNo!==n)return;
        statusError=e;
        if(e.status===403){
          settings=null;revision='';allRows=[];selectedRows.clear();choices.clear();cards.replaceChildren();
          folder.value='';dirty=false;
        }
      }
      reading=false;loaded=true;refresh();
    }
    function parseFolder(raw){
      const value=raw.trim(),valid=/^[\w-]{10,180}$/;
      if(valid.test(value))return value;
      try{
        const u=new URL(value);
        if(u.origin==='https://drive.google.com'){
          const result=u.pathname.match(/\/folders\/([\w-]+)/)?.[1]||u.searchParams.get('id');
          if(valid.test(result))return result;
        }
      }catch{}
      throw Error('Dán đúng liên kết hoặc ID thư mục Drive.');
    }
    async function driveAction(action){
      if(busy||!editorReady||statusError||!settings?.ready)return;
      if(action==='save'&&tagSupport&&!driveTags.commit())return;
      if(action==='remove'&&!confirm('Ngừng đồng bộ thư mục? Các đề đã nhập vẫn được giữ.'))return;
      operation=action==='remove'?'Đang ngắt liên kết…':action==='scan'?'Đang gửi lệnh quét…':'Đang lưu và lên lịch đồng bộ…';
      busy=true;refresh();let error;
      try{
        const b={action,version:settings?.source?.version||''};
        if(action==='save')Object.assign(b,{folder:parseFolder(folder.value),...(tagSupport?{tags:driveOptions.tags}:{}),group:driveOptions.group,
          tree:tree.checked,shared:tree.checked&&shared.checked,published:!tree.checked&&driveOptions.published,allowDownload:!driveOptions.only});
        await BioBling.call('/drive/free',b,{signal});
        await loadStatus(true);
      }catch(e){error=e.message;}
      finally{busy=false;operation='';if(!signal.aborted){refresh();if(error)fail(error);}}
    }
    function fail(message){status.textContent=message;status.classList.add('is-error');}
    async function stage(slot){
      const f=slot.file;
      if(!f||slot.ref||!f.blob&&!f.legacy)return slot.ref;
      const progress=t=>{slot.message.textContent=t;status.textContent=t;};
      let data,pages=slot.pages;
      if(f.legacy){
        const old=await BioBling.call('/free/legacy',{code:row.code,version:row.version,part:slot.part},{signal});
        data=old.pdf;
        pages=await DocumentReader.render(DocumentReader.decode(data),progress,()=>signal.throwIfAborted());
      }else data=await fileData(f.blob);
      progress(slot.part==='pdf'?'Đang tải tệp đề…':'Đang tải đáp án…');
      signal.throwIfAborted();
      let result;
      try{result=await BioBling.call('/free/upload',{name:f.name,type:f.type,data,pages},{signal});}
      catch(e){slot.message.textContent='Chưa tải lên được. Bấm lưu để thử lại.';throw e;}
      slot.ref=result.ref;slot.message.textContent='Đã tải lên';return slot.ref;
    }
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      if(cloud)return driveAction('save');
      if(tagSupport&&!localTags.commit())return;
      const graded=paper||existingQuiz;
      if(!main.file&&!graded)return fail('Chọn tệp đề hoặc nhập đề tự chấm.');
      if(!title.value.trim()){title.focus();return fail('Nhập tên tài liệu.');}
      busy=true;refresh();let error;
      try{
        const topics=Object.fromEntries([...tags.querySelectorAll('input')].map(t=>[t.dataset.key,t.value.trim()]));
        const data={editor:2,code:row?.code,version:row?.version,title:title.value.trim(),kind:graded?'quiz':'essay',
          ...(tagSupport?{tags:localOptions.tags}:{}),group:localOptions.group,published:publish.checked,allowDownload:!only.checked,description:description.value.trim(),
          preview:preview.value.trim(),cover:cover.checked&&main.file?.type==='pdf',paper,topics,
          removeMain:!main.file,removeAnswer:!slots[1].file};
        if(editorReady){
          // Stage small independent files together. Retain each successful upload for retry.
          const network=globalThis.navigator?.connection;
          const small=slots.every(s=>s.file?.blob&&s.pages&&!s.ref)&&
            slots.reduce((total,s)=>total+s.file.size*1.34+s.pages.reduce((n,p)=>n+p.length,0),0)<8*1024*1024;
          if(small&&!network?.saveData&&!/2g/.test(network?.effectiveType||'')&&(globalThis.navigator?.deviceMemory??8)>=4){
            const results=await Promise.allSettled(slots.map(stage));
            const failed=results.find(r=>r.status==='rejected');
            if(failed)throw failed.reason;
            [data.mainRef,data.answerRef]=results.map(r=>r.value);
          }else{
            data.mainRef=await stage(main);data.answerRef=await stage(slots[1]);
          }
        }else{
          // During rollout never send an original to an API that cannot enforce its policy.
          if(slots.some(s=>s.file&&(only.checked||s.file.type!=='pdf')||s.existing&&!s.file)||
            !graded&&!slots[1].file||cover.checked&&main.file?.blob)
            throw Error('Cập nhật máy chủ BioBling rồi tải lại trang để lưu với tùy chọn này.');
          if(!data.description)data.description=data.title;
          data.year='';
          for(const s of slots)if(s.file?.blob)data[s.part]=await fileData(s.file.blob);
          delete data.editor;
        }
        status.textContent='Đang lưu tài liệu…';
        await BioBling.call('/free/save',data,{signal});
        if(!signal.aborted){if(!row){query=selected=tagFilter='';limit=50;}open(true);}
      }catch(e){error=e.message;if(e.status===409)for(const slot of slots)slot.ref=null;}
      finally{busy=false;if(!signal.aborted){refresh();if(error)fail(error);}}
    };
    const timer=setInterval(()=>{
      const s=settings?.source;
      if(document.hidden||!cloud||busy||dirty||reading||statusError?.status===403||
        review.contains(document.activeElement)&&['SELECT','INPUT'].includes(document.activeElement.tagName))return;
      if(!s&&!statusError)return;
      const active=s&&(s.due===0||s.scanning||s.processing||settings.review?.remaining);
      if(Date.now()-lastPoll>=(active&&!statusError?5000:30000))loadStatus();
    },5000);
    signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
    if(startDrive)switchTab(true);else refresh();
  }
  function account(user,was){
    if(was&&(was.id!==user?.id||was.uid!==user?.uid||was.role!==user?.role)){
      driveVisited=false;userIntent=null;leave();query=selected=tagFilter='';sort='newest';limit=50;previous='dashboard';
      if(requested())setRoute('',true);
      $('resultBreakdownText')?.querySelector('.fl-report')?.remove();
    }
    $('bbFreeStart').hidden=!enabled||!isFree(user);
  }
  function resume(){
    if(!userIntent||!currentUser)return;
    navigateTo('free_library');
  }
  function enable(){
    enabled=true;
    const title=$('bbJoinTitle');
    title.textContent='Học miễn phí ngay sau khi đăng ký';
    title.nextElementSibling.textContent='Dùng Google để vào kho miễn phí. Giảng viên sẽ thêm bạn vào lớp chính thức sau khi xác nhận.';
    document.querySelectorAll('.bb-open').forEach(b=>{
      b.hidden=false;b.onclick=go;
    });
    account(currentUser);
    if(currentUser&&(memberHost.classList.contains('active')||requested()))navigateTo('free_library');
    else guest();
    const homeCount=$('bbHomeFreeLabel');
    if(homeCount&&!currentUser&&!requested()){
      BioBling.browseFree('').then(data=>{
        const items=Array.isArray(data?.items)?data.items:[];
        const total=new Set(items.filter(row=>row?.published!==false&&row?.code&&row?.title).map(row=>row.code)).size;
        if(total)homeCount.textContent='Xem '+total+' đề miễn phí';
      }).catch(()=>{});
    }
  }
  // An older Worker still requires account approval. Keep that UI until the release is active.
  let unavailable=false;
  function showUnavailable(){
    if(currentUser)memberHost.replaceChildren(catalog);
    else{showGuest(true);guestHost.append(catalog);}
    catalog.replaceChildren(make('h1','Tài liệu miễn phí'),note('Kho tài liệu tạm thời chưa sẵn sàng.'),
      button('Thử lại',()=>{catalog.replaceChildren(note('Đang kết nối…'));checkAvailability();}),
      button('Trang chủ',()=>currentUser?navigateTo('dashboard'):go()));
  }
  async function checkAvailability(){
    try{
      const response=await fetch(window.BIOBLING_API_URL+'/health',{credentials:'omit',redirect:'error',cache:'no-store'});
      const data=await response.json();editorReady=!!data.freeDocuments;
      if(data.freeLibrary){
        unavailable=false;
        if(!guestHost.hidden)showGuest(false);
        enable();return;
      }
    }catch{}
    unavailable=true;
    if(currentUser?memberHost.classList.contains('active'):requested())showUnavailable();
  }
  checkAvailability();
  return {account,resume,feedback,page,guest,requested,returnToList(){if(enabled&&currentUser){setRoute(route,true);go();}},cancel(){userIntent=null;}};
})();
