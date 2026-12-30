// Owner settings and file staging. Google credentials stay in the owner's private Apps Script.
window.BioDrive=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const admin=()=>currentUser?.status==='approved'&&currentUser.role==='admin'?currentUser.uid:null;
  const button=$('bbDriveSetup');
  const forms=new WeakMap(),accessRequests=new WeakMap(),videoAccessChecks=new WeakMap();
  const VIDEO_ACCESS_RECHECK_MS=45000;
  let cfg=null,panel=null,session=0,expiry,version=0;
  const ensure=(user,epoch)=>{
    if(!user||admin()!==user||epoch!==session)throw Error('Phiên đăng nhập đã thay đổi.');
  };
  function reset(){
    session++;version++;cfg=null;button.hidden=true;
    clearHelp($('bbDocHelp'));clearHelp($('bbVideoHelp'));
    if(panel){panel.close();panel.remove();panel=null;}
    clearTimeout(expiry);
    document.querySelectorAll('.bb-drive-hint').forEach(el=>el.remove());
  }
  async function settings(){
    const user=admin(),epoch=session;
    ensure(user,epoch);
    const result=await BioBling.call('/drive/settings');
    ensure(user,epoch);
    cfg=result;button.hidden=!cfg.canSetup;
    document.querySelectorAll('.doc-access').forEach(el=>{
      const form=el.closest('form');
      if(form&&forms.has(form))syncForm(form,forms.get(form));
    });
    return result;
  }
  function account(){
    reset();
    if(admin())settings().catch(()=>{});
  }
  function syncForm(form,item){
    forms.set(form,item);
    let note=form.querySelector('.bb-drive-hint');
    if(!cfg?.connected||!admin()){note?.remove();return;}
    const type=form.querySelector('#mediaTypeSelect,#editMediaType').value;
    const video=type==='drive_video';
    if(!note){
      note=document.createElement('div');note.className='bb-drive-hint';
      note.innerHTML='<span></span><label hidden><input type="checkbox" class="bb-drive-convert"> Chuyển video này sang cấp quyền theo lớp</label>';
      form.querySelector('.doc-access').after(note);
    }
    note.hidden=!video&&form.querySelector('.doc-choice').value==='legacy';
    const convert=video&&item?.type==='drive_video'&&!item.driveKey;
    note.querySelector('label').hidden=!convert;
    const check=note.querySelector('input');
    if(!convert||check.dataset.item!==String(item?.id))check.checked=false;
    check.dataset.item=String(item?.id);
    note.querySelector('span').textContent=video?
      (item?.driveKey?'Video được cấp quyền theo lớp. Thay liên kết để tạo bản sao mới. ':
      convert?'Giữ nguyên liên kết và bỏ trống ô bên dưới để tiếp tục cách chia sẻ cũ. ':
      'Video được sao lưu riêng và cấp quyền xem theo lớp. ')+
      'Dùng video Drive do bạn sở hữu. '+(cfg.canSetup&&!cfg.delegated?'Để tệp gốc ở chế độ Bị hạn chế.':'Cho '+cfg.contact+' xem và sao chép tệp gốc.'):
      'Khi đăng bản đọc mới, tệp PDF sẽ được sao lưu vào Drive riêng của quản trị viên.';
  }
  function folder(value){
    const input=value.trim();
    if(/^[\w-]{10,180}$/.test(input))return input;
    try{
      const url=new URL(input);
      if(url.origin==='https://drive.google.com'){
        const id=url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([\w-]{10,180})\/?$/)?.[1];
        if(id)return id;
      }
    }catch{}
    throw Error('Dán liên kết thư mục Drive hoặc mã thư mục, không dùng liên kết tệp.');
  }
  const folderURL=id=>'https://drive.google.com/drive/folders/'+id;
  const glyphs={
    close:'M6 6l12 12M18 6 6 18',plus:'M12 5v14M5 12h14',down:'M6 9l6 6 6-6',
    arrow:'M7 17 17 7M7 7h10v10',
    folder:'M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
    people:'M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M16 4.3a3.5 3.5 0 0 1 0 6.5M17 14a5 5 0 0 1 5 5v1',
    alert:'M10.3 4a2 2 0 0 1 3.4 0l8.1 14a2 2 0 0 1-1.7 3H3.9a2 2 0 0 1-1.7-3zM12 9v4m0 4h.01',
    sync:'M3 11a9 9 0 0 1 15-6l3 3m0-5v5h-5M21 13a9 9 0 0 1-15 6l-3-3m0 5v-5h5',
    settings:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    video:'M3 5h12v14H3zM15 10l6-4v12l-6-4',
    file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
    cloud:'M6 18a5 5 0 0 1-1-9.9 7 7 0 0 1 13.5 1.5A4.3 4.3 0 0 1 18 18M9 14l3-3 3 3m-3-3v10'
  };
  const icon=k=>'<svg class="bb-icon bb-i-'+k+'" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+glyphs[k]+'"/></svg>';
  const stamp=value=>new Date(value).toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'});
  function line(box,tag,txt,cls){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    el.textContent=txt;box.append(el);return el;
  }
  function showWarnings(el,items){
    el.hidden=!items.length;
    const content=el.querySelector('div');content.replaceChildren();
    if(!items.length){el.open=false;return;}
    const grouped=new Map();
    for(const item of items){
      const message=item.error||'Cần kiểm tra đồng bộ';
      if(!grouped.has(message))grouped.set(message,[]);
      if(item.title)grouped.get(message).push(item.title);
    }
    // The settings response contains at most 12 recent entries.
    el.querySelector('span').textContent=items.length===12?'Có ít nhất 12 mục cần kiểm tra':items.length+' mục cần kiểm tra';
    for(const [message,titles] of grouped){
      line(content,'p',message);
      if(titles.length){
        const names=line(content,'ul','');
        for(const name of titles)line(names,'li',name);
      }
    }
  }
  function createPanel(){
    const dialog=document.createElement('dialog');
    dialog.className='bb-drive-panel';dialog.setAttribute('aria-labelledby','bbDriveTitle');
    dialog.innerHTML=`
      <header>
        <svg class="bb-drive-logo" aria-hidden="true" viewBox="0 0 36 32">
          <path fill="#00832d" d="M0 21.3 6 32l6-10.7z"/><path fill="#00ac47" d="M12 0 0 21.3h12L18 10.7z"/>
          <path fill="#0066da" d="M6 32h24l-6-10.7H12z"/><path fill="#ea4335" d="M24 0H12l6 10.7z"/>
          <path fill="#ffba00" d="M24 0 18 10.7l6 10.6h12z"/><path fill="#2684fc" d="M24 21.3h12L30 32z"/>
        </svg>
        <div class="bb-drive-id"><h2 id="bbDriveTitle" tabindex="-1">Google Drive</h2><p id="bbDriveOwner"></p></div>
        <button type="button" id="bbPrivateStatus" aria-controls="bbDriveConnection" title="Xem kết nối Drive"></button>
        <button type="button" data-act="close" aria-label="Đóng Google Drive">${icon('close')}</button>
      </header>
      <section class="bb-drive-body">
        <section class="bb-class-drive">
          <div class="bb-drive-heading">
            <div><h3 tabindex="-1" id="bbClassHeading">Thư mục theo lớp</h3><p>Tự động quét mỗi 24 giờ. Bấm Quét lại để cập nhật sớm hơn.</p></div>
            <button class="primary" type="button" id="bbLinkToggle" aria-controls="bbLinkForm" aria-expanded="false">${icon('plus')}Liên kết lớp</button>
          </div>
          <details class="bb-drive-alert" id="bbGrantErrors" hidden>
            <summary>${icon('alert')}<span></span>${icon('down')}</summary><div></div>
          </details>
          <section id="bbLinkForm" hidden aria-label="Liên kết thư mục">
          <strong>Liên kết thư mục mới</strong>
          <p>Tạo thư mục con cho từng buổi, ví dụ <b>Buổi 01 – Di truyền</b>. BioBling sẽ ghép video và tài liệu vào đúng buổi, tạo buổi còn thiếu và giữ nguyên tệp trên Drive.</p>
          <label>Lớp học<select id="bbFolderClass"></select></label>
          <label>Thư mục Drive của lớp<input type="text" id="bbFolderSource" autocomplete="off" placeholder="Dán liên kết thư mục"></label>
          <label class="bb-drive-check" id="bbUsePrivate"><input type="checkbox" id="bbPrivateSource">Cấp quyền xem từng tệp đã đăng theo Gmail học viên</label>
          <label class="bb-drive-check" id="bbFolderScope"><input type="checkbox" id="bbWholeFolder" aria-describedby="bbScopeWarning">Cho phép xem toàn bộ thư mục lớp</label>
          <p id="bbScopeWarning" hidden>Học viên sẽ xem được cả thư mục con, đáp án và tài liệu chưa đăng trên web.</p>
          <label class="bb-drive-check"><input type="checkbox" id="bbOnlyNew">Chỉ đăng tệp mới sau lần quét đầu</label>
          <p>Chọn khi lớp đã có học liệu. Các liên kết cũ vẫn được đồng bộ quyền. Với thư mục riêng tư, hãy đặt quyền trên Drive ở mức <b>Bị hạn chế</b>.</p>
          <div class="bb-drive-actions"><button class="primary" data-act="add">Liên kết và tự đồng bộ</button><button type="button" id="bbLinkCancel">Hủy</button></div>
          </section>
          <div id="bbFolderList"></div>
        </section>
        <details class="bb-drive-advanced" id="bbDriveConnection">
          <summary>${icon('settings')}Kết nối Drive${icon('down')}</summary>
          <div class="bb-drive-options">
            <p id="bbGrantState"></p>
            <div class="bb-drive-actions"><button type="button" class="secondary" data-act="upgrade" hidden>Sao chép bản cập nhật</button>
            <button type="button" class="secondary" data-act="privatePair">Kết nối Drive riêng tư</button></div>
          </div>
        </details>
        <details class="bb-drive-advanced"><summary>${icon('cloud')}Sao lưu và cấp quyền khi đăng thủ công${icon('down')}</summary>
        <div class="bb-drive-info"><strong id="bbDriveStatus"></strong><p id="bbDriveStats"></p></div>
        <div id="bbDriveErrors" role="status"></div>
        <p>Chọn hai thư mục riêng tư, mỗi thư mục chỉ có mình bạn. Không chia sẻ thư mục mẹ.</p>
        <label>Kho sao lưu riêng<input id="bbBackup" type="text" autocomplete="off" placeholder="Dán liên kết thư mục sao lưu"></label>
        <p>Nhận video, PDF và đề Word gốc do mọi giảng viên đăng mới.</p>
        <label>Video phát cho lớp<input id="bbPlayback" type="text" autocomplete="off" placeholder="Dán liên kết thư mục video"></label>
        <p>Chỉ bản phát được chia sẻ theo Gmail học viên. Mỗi video dùng dung lượng cho cả hai bản. Đổi thư mục chỉ áp dụng cho bản mới.</p>
        <label class="bb-drive-check"><input type="checkbox" id="bbWatermark" checked> Hiện tên và email di chuyển trên video của học viên</label>
        <div class="bb-drive-actions">
          <button class="primary" data-act="save">Lưu thay đổi</button>
          <button class="secondary" data-act="pair">Tạo mã kết nối</button>
          <button class="secondary" data-act="retry">Đồng bộ lại</button>
          <button class="secondary" data-act="unpair">Ngắt kết nối</button>
        </div>
        </details>
        <section id="bbDriveCode" hidden>
          <strong>Thiết lập một lần trong 10 phút</strong>
          <p>Mã dùng một lần. Giữ riêng mã và dự án này. Khi kết nối lại, hãy dán mã vào đúng dự án Apps Script đã dùng trước đó.</p>
          <textarea id="bbConnector" readonly rows="3" aria-label="Mã Apps Script" spellcheck="false"></textarea>
          <button class="secondary" data-act="copy">Sao chép mã</button>
          <ol>
            <li>Mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">Apps Script</a> bằng Gmail trên. Thay toàn bộ mã mặc định bằng đoạn vừa sao chép rồi lưu.</li>
            <li>Trong <b>Dịch vụ</b>, chọn <b>+ → Drive API → v3 → Thêm</b>.</li>
            <li>Chọn <b>setupBioBling → Chạy</b>. Xem quyền yêu cầu và cho phép nếu đồng ý. Không cần triển khai ứng dụng web.</li>
            <li>Quay lại đây và bấm <b>Kiểm tra</b>. Hệ thống nhận lệnh mỗi phút và tự quét thư mục mỗi 24 giờ.</li>
          </ol>
        </section>
      </section>
      <footer><div role="status"><span id="bbDriveMessage"></span><span id="bbDriveTime"></span></div><button class="secondary" data-act="check">${icon('sync')}Kiểm tra</button></footer>`;
    document.body.append(dialog);
    $('bbLinkToggle').onclick=()=>toggleLink($('bbLinkForm').hidden,true);
    $('bbPrivateStatus').onclick=()=>{
      const connection=$('bbDriveConnection');
      connection.open=true;connection.querySelector('summary').focus();
      connection.scrollIntoView({block:'nearest'});
    };
    $('bbLinkCancel').onclick=()=>toggleLink(false,true);
    dialog.addEventListener('cancel',event=>{
      if(!$('bbLinkForm').hidden){event.preventDefault();toggleLink(false,true);}
    });
    dialog.addEventListener('close',()=>{
      if(dialog!==panel)return;
      version++;clearTimeout(expiry);
      dialog.querySelector('textarea').value='';dialog.remove();panel=null;
    });
    dialog.addEventListener('click',event=>{
      const action=event.target.closest('button')?.dataset.act;
      if(action==='close')dialog.close();
      else if(action)operate(action,event.target.closest('button'));
    });
    return dialog;
  }
  function toggleLink(open,focus=false){
    const btn=$('bbLinkToggle');
    btn.setAttribute('aria-expanded',String(open));
    $('bbLinkForm').hidden=!open;
    if(focus)(open?$('bbFolderClass'):btn).focus();
    if(focus&&open)$('bbLinkForm').scrollIntoView({block:'nearest'});
  }
  function displaySources(c){
    const sources=c.sources||[],select=$('bbFolderClass'),url=$('bbFolderSource'),selected=select.value;
    const assigned=new Set(sources.map(s=>s.classId));
    const options=classDatabase.filter(s=>s.id!=='all'&&!assigned.has(String(s.id)));
    select.replaceChildren(new Option(options.length?'Chọn một lớp…':'Tất cả lớp đã được liên kết',''));
    for(const room of options)select.add(new Option(room.name,String(room.id)));
    select.value=options.some(s=>String(s.id)===selected)?selected:'';
    select.disabled=!options.length;
    const hint=()=>{
      const name=options.find(s=>String(s.id)===select.value)?.name||'';
      const ten=/\b(?:lớp|lop|khối|khoi|sinh)\s*10\b/i.test(name);
      const value=ten?c.gradeTenHint:/lê anh/i.test(name)?c.sourceHint:'';
      if(!url.value||url.value===url.dataset.hint){
        url.value=value&&!sources.some(s=>s.folder===value)?folderURL(value):'';
        url.dataset.hint=url.value;
      }
      if(select.value!==select.dataset.previous){
        $('bbOnlyNew').checked=!!select.value&&mediaDatabase.some(m=>(m.classIds||[]).map(String).includes(select.value)||String(m.classId)===select.value);
        $('bbPrivateSource').checked=!!c.accessReader;
        select.dataset.previous=select.value;
      }
    };
    select.onchange=hint;hint();
    const scope=()=>{
      $('bbFolderScope').hidden=!$('bbPrivateSource').checked||!c.folderAcl;
      if($('bbFolderScope').hidden)$('bbWholeFolder').checked=false;
      $('bbScopeWarning').hidden=!$('bbWholeFolder').checked;
    };
    $('bbPrivateSource').onchange=scope;$('bbWholeFolder').onchange=scope;
    select.onchange=()=>{hint();$('bbWholeFolder').checked=false;scope();};scope();
    const inactive=c.accessReader&&Date.now()-c.lastSeen>360000;
    const badge=$('bbPrivateStatus');
    badge.textContent=inactive?'Mất tín hiệu':c.accessReader?'Đã kết nối':'Chưa kết nối';
    badge.dataset.live=String(!!c.accessReader&&!inactive);
    $('bbDriveTime').textContent=c.lastSeen?'Kết nối gần nhất lúc '+stamp(c.lastSeen):'Chưa có lần đồng bộ nào';
    const connection=$('bbDriveConnection');
    if(!c.accessReader||inactive){
      panel.querySelector('.bb-drive-body').prepend(connection);
    }else if(connection.previousElementSibling===null)panel.querySelector('.bb-class-drive').after(connection);
    if(!c.folderAcl||inactive)connection.open=true;
    else if(connection.dataset.offline==='true')connection.open=false;
    connection.dataset.offline=String(!c.folderAcl||inactive);
    $('bbLinkToggle').hidden=!options.length;
    if(!options.length)toggleLink(false);
    if(!sources.length&&options.length&&!select.dataset.started)toggleLink(true);
    if(sources.length&&select.dataset.started==='empty'&&!select.value&&!url.value)toggleLink(false);
    select.dataset.started=sources.length?'linked':'empty';
    $('bbGrantState').textContent=c.accessReader?
      (Date.now()-c.lastSeen>360000?'Chưa nhận tín hiệu gần đây. Kiểm tra Apps Script.':c.accessFiles+' tệp đã đồng bộ quyền xem · '+new Date(c.lastSeen).toLocaleString('vi-VN')):
      'Dùng Apps Script của Gmail quản trị để đọc thư mục bị hạn chế và cấp quyền. Không cần tạo kho sao lưu.';
    if(!c.folderAcl)$('bbGrantState').textContent=c.accessReader?
      'Đang cấp quyền từng tệp. Để hiện Gmail trên thư mục, hãy sao chép bản cập nhật, dán thay mã trong dự án Apps Script cũ, lưu rồi chạy syncBioBling.':
      'Kết nối bằng Gmail quản trị để quét Drive và cấp quyền xem tự động.';
    panel.querySelector('[data-act=privatePair]').textContent=c.folderAcl?'Kết nối lại':c.accessReader?'Cập nhật Apps Script':'Kết nối Drive riêng tư';
    const upgrade=panel.querySelector('[data-act=upgrade]');
    upgrade.hidden=!(c.accessReader&&(!c.folderAcl||!c.classPageReader));
    if(!upgrade.hidden)panel.querySelector('[data-act=privatePair]').textContent='Ghép nối lại';
    showWarnings($('bbGrantErrors'),c.problems||[]);
    const list=$('bbFolderList'),opened=new Set();
    for(const detail of list.querySelectorAll('details[open]'))opened.add(detail.closest('article').dataset.room+':'+detail.className);
    list.replaceChildren();
    if(!sources.length)line(list,'p',options.length?'Chưa liên kết thư mục nào.':'Hãy tạo lớp học trước khi liên kết thư mục.','bb-empty');
    for(const row of sources){
      const box=document.createElement('article');box.dataset.room=row.classId;
      const room=classDatabase.find(s=>String(s.id)===row.classId);
      const title=room?.name||row.name;
      box.innerHTML=`
        <div class="bb-folder-main">
          <span class="bb-folder-icon">${icon('folder')}</span>
          <div class="bb-folder-label"><h4></h4><a target="_blank" rel="noopener noreferrer">${icon('arrow')}</a></div>
          <button type="button" data-act="scan">${icon('sync')}Quét lại</button>
        </div>
        <div class="bb-folder-meta"></div>
        <details class="bb-folder-notes" hidden><summary>${icon('alert')}<span></span>${icon('down')}</summary></details>
        <div class="bb-folder-controls">
          <details class="bb-roster"><summary>${icon('people')}<span></span>${icon('down')}</summary></details>
          <details class="bb-folder-manage"><summary>${icon('settings')}Quản lý${icon('down')}</summary></details>
        </div>`;
      box.querySelector('h4').textContent=title;
      const link=box.querySelector('a');
      link.prepend(row.folderName||'Mở thư mục lớp');link.href=folderURL(row.folder);
      box.querySelector('[data-act=scan]').title='Quét lại thư mục';
      const meta=box.querySelector('.bb-folder-meta');
      const stat=(key,value)=>{const v=line(meta,'span',value);v.insertAdjacentHTML('afterbegin',icon(key));};
      if(row.lastScan){
        stat('video',(row.videos||0)+' video');
        stat('file',(row.documents||0)+' tài liệu');
      }
      stat('clock',!row.due?'Chờ quét tự động':row.lastScan?'Đã quét lúc '+stamp(row.lastScan):'Chưa quét');
      const report=row.folderStatus,notes=box.querySelector('.bb-folder-notes');
      if(row.pendingPages)stat('file',row.pendingPages+' tệp chờ tạo bản đọc');
      const upgradeNote=!c.classPages?'Cần cập nhật máy chủ để bảo vệ PDF và DOCX mới.':
        !c.classPageReader?'Cần cập nhật Apps Script để tạo bản đọc PDF và DOCX.':'';
      const warnings=[...new Set([upgradeNote,row.pageError,row.error,report?.warning,...(row.issues||[])].filter(Boolean))];
      if(warnings.length){
        notes.hidden=false;
        notes.querySelector('span').textContent=warnings.length+' lưu ý khi đồng bộ';
        const ul=line(notes,'ul','');for(const warning of warnings)line(ul,'li',warning);
      }
      const controls=box.querySelector('.bb-folder-controls');
      if(row.cursor)controls.before(line(box,'p','Lượt sau sẽ tiếp tục các thư mục còn lại.'));
      if(row.baseline)controls.before(line(box,'p','Đang ghi nhận tệp cũ, chưa đăng thêm.'));
      const roster=row.roster||[],seen=new Set(report?.readers||[]),managed=new Set(report?.managed||[]);
      const detail=box.querySelector('.bb-roster'),manage=box.querySelector('.bb-folder-manage');
      const count=roster.filter(a=>seen.has(a)).length;
      detail.querySelector('span').textContent=report?count+'/'+roster.length+' Gmail có quyền xem':roster.length+' Gmail đã duyệt';
      if(report){
        detail.dataset.pending=String(count<roster.length);
        line(detail,'p',report.checked?'Kiểm tra quyền lúc '+stamp(report.checked):'Đang chờ xác nhận quyền thư mục.');
      }
      for(const address of roster){
        const entry=line(detail,'div','');
        line(entry,'span',address);
        if(report)line(entry,'small',seen.has(address)?managed.has(address)?'Đã cấp':'Đã có quyền':'Chờ xác nhận',seen.has(address)?'':'bb-pending');
      }
      if(!roster.length)line(detail,'p','Chưa có học viên được duyệt và liên kết Google.');
      line(manage,'p',row.folderAccess?'Học viên xem được cả thư mục, bao gồm đáp án và các tệp chưa đăng.':row.manageAccess?'Chỉ cấp quyền theo Gmail cho từng tệp đã đăng.':'Lớp đang dùng liên kết công khai.');
      if(row.lastScan)line(manage,'p','Lần quét gần nhất đã thêm '+(row.added||0)+' học liệu trực tiếp.');
      const buttons=line(manage,'div','','bb-drive-actions');
      const actions=[['remove','Ngắt liên kết']];
      if(c.folderAcl&&!row.folderAccess)actions.unshift(['folder','Cấp quyền cả thư mục']);
      if(row.folderAccess&&c.folderAcl)actions.unshift(['secure','Chỉ cấp từng tệp']);
      if(!row.manageAccess&&c.accessReader)actions.unshift(['secure','Bật quyền theo Gmail']);
      for(const [act,label] of actions){
        const b=line(buttons,'button',label);b.type='button';b.dataset.act=act;
      }
      for(const b of box.querySelectorAll('button')){
        b.dataset.classId=row.classId;b.dataset.version=row.version;
        b.setAttribute('aria-label',b.textContent+' · '+title);
      }
      for(const d of box.querySelectorAll('details'))d.open=opened.has(row.classId+':'+d.className);
      list.append(box);
    }
  }
  async function sourceAction(act,target){
    const request={action:act};
    if(act==='add'){
      const room=classDatabase.find(s=>String(s.id)===$('bbFolderClass').value);
      if(!room)throw Error('Hãy chọn lớp trước khi liên kết.');
      request.folder=folder($('bbFolderSource').value);
      request.classId=String(room.id);
      request.privateFolder=$('bbPrivateSource').checked;
      request.manageAccess=request.privateFolder;
      request.onlyNew=$('bbOnlyNew').checked;
      request.folderAccess=request.manageAccess&&$('bbWholeFolder').checked;
      request.confirmFolder=request.folderAccess;
      if(request.manageAccess&&!cfg.accessReader){
        $('bbDriveConnection').open=true;
        $('bbDriveConnection').scrollIntoView({block:'nearest'});
        throw Error('Bấm Kết nối Drive riêng tư và chạy mã một lần trước.');
      }
      if(!confirm((request.onlyNew?'Chỉ đăng tệp mới sau lần quét đầu cho ':'Đăng liên kết hiện có và tệp mới cho ')+room.name+'? '+(request.folderAccess?'Học viên được xem toàn bộ thư mục, cả đáp án và tệp chưa đăng. ':request.manageAccess?'Cấp quyền xem từng tệp cho Gmail học viên đã duyệt trong lớp. ':'')+'Hãy kiểm tra thư mục không có tài liệu riêng.'))return false;
    }else{
      request.classId=target.dataset.classId;request.version=target.dataset.version;
      if(act==='folder'){
        const row=cfg.sources.find(s=>s.classId===request.classId);
        if(!row||!confirm('Cấp quyền xem cả thư mục cho '+row.roster.length+' Gmail học viên đã duyệt của '+row.name+'? Bao gồm thư mục con, đáp án và mọi tệp thêm sau này.'))return false;
        Object.assign(request,{privateFolder:true,manageAccess:true,confirmFolder:true});
      }
      if(act==='secure'&&!confirm('Chỉ cấp quyền xem từng tệp đã đăng? BioBling sẽ thu hồi quyền thư mục do hệ thống cấp, giữ quyền thủ công.'))return false;
      if(act==='remove'&&!confirm('Dừng đồng bộ? BioBling giữ liên kết đã đăng và thu hồi quyền do hệ thống cấp.'))return false;
    }
    await BioBling.call('/drive/source',request);return true;
  }
  function display(c,fill){
    displaySources(c);
    $('bbDriveOwner').textContent=c.delegated?'Quản lý Drive của '+c.owner:c.owner;
    const delayed=c.connected&&Date.now()-c.lastSeen>6*60000;
    $('bbDriveStatus').textContent=!c.connected?'Chưa kết nối':delayed?'Chưa nhận tín hiệu gần đây':c.waiting?'Đang xác minh thư mục mới':'Đã kết nối';
    $('bbDriveStats').textContent=c.connected?
      c.saved+' PDF và Word đã lưu · '+c.videos+' video · '+c.pending+' tệp chờ sao lưu. Lần kết nối gần nhất '+new Date(c.lastSeen).toLocaleString('vi-VN')+'.':
      'Kết nối một lần để tự sao lưu và cấp quyền theo lớp.';
    $('bbDriveErrors').replaceChildren();
    for(const line of [delayed?'Kiểm tra trình kích hoạt syncBioBling trong Apps Script.':'',c.error].filter(Boolean)){
      const p=document.createElement('p');p.textContent=line;$('bbDriveErrors').append(p);
    }
    if(fill&&c.folders){
      $('bbBackup').value=folderURL(c.folders.backup);$('bbPlayback').value=folderURL(c.folders.playback);
      $('bbWatermark').checked=c.folders.watermark!==false;
    }
    for(const act of ['save','retry','unpair'])panel.querySelector('[data-act='+act+']').hidden=act==='unpair'?!c.linked:!c.connected;
    panel.querySelector('[data-act=pair]').textContent=c.connected?'Tạo mã kết nối lại':'Tạo mã kết nối';
  }
  function wipe(){
    clearTimeout(expiry);$('bbConnector').value='';$('bbDriveCode').hidden=true;
  }
  async function operate(act,target){
    if(!panel?.open||!cfg?.canSetup||!admin())return;
    const current=++version;
    const valid=()=>current===version&&panel?.open&&cfg?.canSetup&&admin();
    const msg=$('bbDriveMessage');
    const controls=panel.querySelectorAll('input,select,button:not([data-act=close])');
    controls.forEach(el=>el.disabled=true);
    msg.dataset.error='false';
    msg.textContent=act==='check'?'Đang kiểm tra…':'Đang xử lý…';
    panel.setAttribute('aria-busy','true');
    try{
      if(['add','scan','remove','secure','folder'].includes(act)){
        if(!await sourceAction(act,target)){msg.textContent='';return;}
        if(!valid())return;
        if(act==='add'){$('bbFolderSource').value='';$('bbPrivateSource').checked=false;}
        const result=await settings();
        if(!valid())return;
        displaySources(result);
        if(act==='add')toggleLink(false);
        const next=[...panel.querySelectorAll('button[data-act=scan]')].find(b=>b.dataset.classId===target.dataset.classId);
        (next||$('bbClassHeading')).focus({preventScroll:true});
        msg.textContent=act==='remove'?'Đã ngắt liên kết.':'Đã xếp lịch quét. Kiểm tra lại sau ít phút.';
        return;
      }
      if(act==='upgrade'){
        const resp=await fetch('/drive-upgrade.txt',{cache:'no-store',credentials:'omit',redirect:'error'});
        const script=await resp.text();
        if(!resp.ok||!script.includes('function syncBioBling()')||script.includes('__BB_PAIR__'))throw Error('Hãy tải lại trang để lấy bản cập nhật.');
        if(!valid())return;
        try{await navigator.clipboard.writeText(script);msg.textContent='Đã sao chép. Dán thay mã trong dự án cũ, lưu rồi chạy syncBioBling.';}
        catch{if(valid()){const a=document.createElement('a');a.href='/drive-upgrade.txt';a.target='_blank';a.rel='noopener';a.textContent='Mở bản cập nhật để sao chép thủ công';msg.replaceChildren(a);}}
        return;
      }
      if(act==='copy'){
        try{await navigator.clipboard.writeText($('bbConnector').value);msg.textContent='Đã sao chép mã.';}
        catch{if(valid()){$('bbConnector').select();msg.textContent='Nhấn Ctrl + C để sao chép mã.';}}
        return;
      }
      if(['pair','save','privatePair'].includes(act)){
        const options=act==='privatePair'?{foldersOnly:true}:{backup:folder($('bbBackup').value),playback:folder($('bbPlayback').value),watermark:$('bbWatermark').checked};
        if(!options.foldersOnly&&options.backup===options.playback)throw Error('Chọn hai thư mục khác nhau để giữ riêng kho sao lưu.');
        if(act!=='save'){
          const resp=await fetch('/drive-connector.txt',{cache:'no-store',credentials:'omit',redirect:'error'});
          const script=await resp.text();
          if(!resp.ok||!script.includes('const SETUP = __BB_PAIR__;'))throw Error('Chưa tải được mã kết nối. Hãy tải lại trang.');
          if(!valid())return;
          const pair=await BioBling.call('/drive/pair',options);
          if(!valid())return;
          wipe();$('bbConnector').value=script.replace('__BB_PAIR__',()=>JSON.stringify(pair));
          $('bbDriveCode').hidden=false;$('bbDriveCode').scrollIntoView({block:'nearest'});
          expiry=setTimeout(()=>{if(panel?.open){wipe();msg.textContent='Mã đã hết hạn. Hãy kiểm tra kết nối hoặc tạo mã mới.';}},600000);
          msg.textContent='Chạy mã trong dự án riêng tư của bạn.';return;
        }
        await BioBling.call('/drive/options',options);
      }
      if(act==='unpair'){
        if(!confirm('Ngắt kết nối Drive? Tệp đã sao lưu vẫn ở trong Drive của bạn.')){msg.textContent='';return;}
        await BioBling.call('/drive/unpair');
      }
      if(act==='retry')await BioBling.call('/drive/retry');
      if(!valid())return;
      const c=await settings();
      if(!valid())return;
      display(c,!!c.connected&&!c.waiting);
      if(c.linked||act==='unpair')wipe();
      msg.textContent=act==='retry'?'Đã yêu cầu đồng bộ vào lượt tiếp theo.':c.waiting?'Hãy kiểm tra lại sau khoảng một phút.':'';
    }catch(error){if(valid()){msg.dataset.error='true';msg.textContent=error.message;}}
    finally{if(valid())panel.removeAttribute('aria-busy');controls.forEach(el=>{el.disabled=el.id==='bbFolderClass'&&el.options.length<2;});}
  }
  button.addEventListener('click',()=>{
    if(!cfg?.canSetup||!admin())return;
    if(!panel)panel=createPanel();
    display(cfg,true);panel.showModal();$('bbDriveTitle').focus({preventScroll:true});operate('check');
  });
  function base64(bytes){
    if(bytes.toBase64)return bytes.toBase64();
    const chunks=[];
    for(let i=0;i<bytes.length;i+=12288)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+12288))));
    return chunks.join('');
  }
  async function stage(kind,name,bytes,progress,check=()=>{}){
    const user=admin(),epoch=session;
    check();ensure(user,epoch);
    if(!(await settings()).connected)return;
    progress('Đang kiểm tra bản gốc…');
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    check();ensure(user,epoch);
    const {key,chunkSize}=await BioBling.call('/drive/begin',{kind,title:name.slice(0,280),size:bytes.length,digest});
    if(!key||!Number.isSafeInteger(chunkSize)||chunkSize<=0)throw Error('Chưa tạo được bản sao lưu.');
    for(let offset=0,part=0;offset<bytes.length;offset+=chunkSize,part++){
      check();ensure(user,epoch);
      progress('Đang tải bản gốc để sao lưu · '+(part+1)+'/'+Math.ceil(bytes.length/chunkSize));
      await BioBling.call('/drive/part',{key,part,data:base64(bytes.subarray(offset,offset+chunkSize))});
    }
    check();ensure(user,epoch);return key;
  }
  const player=$('driveVideoContainer');
  function exitVideo(){
    if(document.fullscreenElement===player)document.exitFullscreen().catch(()=>{});
    player.classList.remove('bb-theater');
    clearHelp($('bbVideoHelp'));
    $('bbVideoFull').hidden=true;
  }
  async function fullscreen(){
    if(document.fullscreenElement===player||player.classList.contains('bb-theater')){
      player.classList.remove('bb-theater');
      if(document.fullscreenElement===player)await document.exitFullscreen();
      return;
    }
    if(!player.querySelector('iframe'))return;
    try{await player.requestFullscreen();}
    catch{player.classList.add('bb-theater');}
  }
  $('bbVideoFull').addEventListener('click',fullscreen);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')player.classList.remove('bb-theater');});
  function googleFile(value){
    try{
      const url=new URL(value);
      if(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
         ['drive.google.com','docs.google.com'].includes(url.hostname)&&
         (/\/d\/[A-Za-z0-9_-]+/.test(url.pathname)||url.searchParams.has('id')))return url;
    }catch{}
  }
  function forAccount(value,original=value){
    const source=googleFile(original),url=googleFile(value);
    if(!source||!url||currentUser?.role!=='student'||!currentUser.email)return value;
    url.searchParams.set('authuser',currentUser.email);
    const resource=source.searchParams.get('resourcekey');
    if(resource)url.searchParams.set('resourcekey',resource);
    return url.href;
  }
  function clearHelp(el){
    if(!el)return;
    accessRequests.get(el)?.abort();
    accessRequests.delete(el);videoAccessChecks.delete(el);
    el.replaceChildren();el.hidden=true;
  }
  function accessHelp(el,mediaId,url,frame,video=false){
    const address=currentUser?.email,epoch=session;
    const supported=mediaId&&frame&&address&&currentUser?.role==='student'&&googleFile(url);
    const prior=video&&videoAccessChecks.get(el),now=Date.now();
    // Catalog refreshes should not restart a still-valid (or in-flight) check.
    if(supported&&prior?.frame===frame&&prior.mediaId===String(mediaId)&&prior.url===url&&
       prior.address===address&&prior.epoch===epoch&&!el.hidden&&now>=prior.checkedAt&&
       now-prior.checkedAt<VIDEO_ACCESS_RECHECK_MS)return;
    clearHelp(el);
    if(!supported)return;
    const entry=video?{frame,mediaId:String(mediaId),url,address,epoch,checkedAt:now}:null;
    if(entry)videoAccessChecks.set(el,entry);
    const label=document.createElement('span'),retry=document.createElement('button');
    label.setAttribute('role','status');
    retry.type='button';retry.className='secondary';retry.textContent='Kiểm tra quyền';
    const hint=document.createElement('span');
    hint.textContent=video?'Lỗi 401? Dùng cửa sổ thường, đăng nhập Google bằng Gmail trên rồi tải lại.':
      'Lỗi 401? Chọn “Mở cửa sổ mới” và đăng nhập đúng Gmail này. Nếu đang dùng InPrivate, hãy thử cửa sổ thường.';
    const detail=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent='Không xem được?';
    detail.append(summary,hint,retry);
    el.classList.add('bb-access');el.append(label,detail);el.hidden=false;
    const check=async force=>{
      if(session!==epoch||!label.isConnected||!frame.isConnected||currentUser?.email!==address)return;
      accessRequests.get(el)?.abort();
      const controller=new AbortController();
      accessRequests.set(el,controller);
      if(entry)entry.checkedAt=Date.now();
      const live=()=>accessRequests.get(el)===controller&&session===epoch&&label.isConnected&&frame.isConnected&&currentUser?.email===address;
      retry.disabled=true;label.textContent=address+' · Đang kiểm tra quyền…';
      // Include token acquisition: a stalled session check must not lock Retry.
      const timeout=setTimeout(()=>controller.abort(),20000);
      const stopped=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>{
        clearTimeout(timeout);reject(Error('Đã ngừng kiểm tra quyền.'));
      },{once:true}));
      try{
        const result=await Promise.race([
          BioBling.call('/drive/my-access',{mediaId:String(mediaId),retry:force},{signal:controller.signal}),
          stopped
        ]);
        if(!live())return;
        const state={granted:result.scope==='folder'?'Đã có quyền thư mục':'Đã được cấp quyền tệp',
          pending:'Chờ Drive xác nhận',problem:'Chưa xác nhận được quyền. Hãy báo giảng viên.',
          offline:'Mất kết nối đồng bộ. Hãy báo giảng viên.',external:'Dùng Gmail này để mở trên Google'};
        label.textContent=address+' · '+(state[result.status]||state.external);
        if(force&&['granted','pending','problem'].includes(result.status))label.textContent+=' · Đã yêu cầu kiểm tra lại ở lượt đồng bộ tiếp theo.';
        if(force&&result.status==='granted'&&!video)frame.src=frame.src;
      }catch{if(live())label.textContent=address+' · Chưa kiểm tra được quyền Drive';}
      finally{
        clearTimeout(timeout);
        if(live())retry.disabled=false;
        if(accessRequests.get(el)===controller)accessRequests.delete(el);
      }
    };
    retry.onclick=()=>check(true);check(false);
  }
  function play(v,url){
    const student=currentUser?.role==='student',managed=!!v.driveKey;
    const help=$('bbVideoHelp'),external=$('btnOpenExternalVideo');
    external.removeAttribute('href');external.style.display='none';
    if(!student&&url){external.href=url;external.style.display='inline-flex';}
    if(managed){
      const message=student?
        'Nếu Google báo “Bạn cần quyền”, hãy dùng đúng tài khoản '+currentUser.email+' trong trình duyệt rồi tải lại trang.':
        v.driveWaiting?'Đang chuẩn bị bản phát. Học viên chưa xem được video này.':'Bạn đang xem tệp nguồn. Học viên xem bản phát riêng theo lớp.';
      if(help.hidden||help.textContent!==message||videoAccessChecks.has(help)){
        clearHelp(help);help.textContent=message;help.hidden=false;
      }
    }else if(!student||!url){
      if(!help.hidden||help.childElementCount)clearHelp(help);
    }
    $('bbVideoFull').hidden=!url;
    if(!url){
      if(!player.querySelector('.bb-video-wait')){
        const notice=document.createElement('p');notice.className='bb-video-wait';
        notice.textContent='Video đang được cấp quyền. Nếu phải chờ lâu, hãy báo giảng viên.';
        player.replaceChildren(notice);
      }
      return;
    }
    const videoSrc=forAccount(convertToDrivePreviewUrl(url),url);
    const key=JSON.stringify([String(v.id),videoSrc,student,managed]);
    const priorFrame=player.querySelector('iframe');
    if(priorFrame?.dataset.bbVideoKey!==key){
      const frame=document.createElement('iframe');
      frame.dataset.bbVideoKey=key;
      frame.title=v.title||'Video bài giảng';
      if(student&&managed){
        frame.allow="fullscreen 'none'; picture-in-picture 'none'";
        frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
      }else frame.allowFullscreen=true;
      frame.src=videoSrc;
      const exit=document.createElement('button');exit.type='button';exit.className='bb-video-exit';
      exit.textContent='Thu nhỏ';exit.addEventListener('click',fullscreen);
      player.replaceChildren(frame,exit);
    }else if(priorFrame.title!==(v.title||'Video bài giảng')){
      priorFrame.title=v.title||'Video bài giảng';
    }
    if(student&&!managed)accessHelp(help,v.id,url,player.querySelector('iframe'),true);
    let mark=player.querySelector('.bb-video-mark');
    if(student&&managed&&v.driveWatermark!==false){
      if(!mark){mark=document.createElement('span');mark.className='bb-video-mark';mark.setAttribute('aria-hidden','true');player.append(mark);}
      mark.textContent=[currentUser.fullName,currentUser.email].filter(Boolean).join(' · ');
    }else mark?.remove();
  }
  document.addEventListener('biobling-session-reset',reset);
  return {account,syncForm,stage,play,exitVideo,forAccount,accessHelp,clearHelp,backupOn:()=>!!cfg?.connected};
})();
