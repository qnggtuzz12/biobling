// Owner settings and file staging. Google credentials stay in the owner's private Apps Script.
window.BioDrive=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const admin=()=>currentUser?.status==='approved'&&currentUser.role==='admin'?currentUser.uid:null;
  const button=$('bbDriveSetup');
  const forms=new WeakMap();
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
      'Dùng video Drive do bạn sở hữu. '+(cfg.canSetup?'Để tệp gốc ở chế độ Bị hạn chế.':'Cho '+cfg.contact+' xem và sao chép tệp gốc.'):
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
  function createPanel(){
    const dialog=document.createElement('dialog');
    dialog.className='bb-drive-panel';dialog.setAttribute('aria-labelledby','bbDriveTitle');
    dialog.innerHTML=`
      <header><div><h2 id="bbDriveTitle">Google Drive</h2><p id="bbDriveOwner"></p></div>
      <button type="button" class="secondary" data-act="close" aria-label="Đóng">×</button></header>
      <section class="bb-drive-body">
        <section class="bb-class-drive">
          <h3>Thư mục theo lớp</h3>
          <p>Mỗi lớp dùng một thư mục. Tạo thư mục con như <b>Buổi 01 – Di truyền</b>, rồi tải video và tài liệu vào đó. BioBling tự ghép số buổi, tạo buổi còn thiếu và đăng liên kết gốc. Hệ thống quét định kỳ, thường sau khoảng 5 phút.</p>
          <div class="bb-drive-info" style="margin-top:14px">
            <strong id="bbPrivateStatus">Drive riêng tư</strong>
            <p id="bbGrantState"></p>
            <button type="button" class="secondary" data-act="upgrade" hidden>Sao chép bản cập nhật</button>
            <button type="button" class="secondary" data-act="privatePair">Kết nối Drive riêng tư</button>
          </div>
          <div id="bbGrantErrors" role="status"></div>
          <div id="bbFolderList"></div>
          <label>Lớp học<select id="bbFolderClass"></select></label>
          <label>Thư mục Drive của lớp<input type="text" id="bbFolderSource" autocomplete="off" placeholder="Dán liên kết thư mục chứa các buổi"></label>
          <label class="bb-drive-check" id="bbUsePrivate"><input type="checkbox" id="bbPrivateSource"> Thư mục riêng tư · Cấp quyền xem tệp theo Gmail học viên</label>
          <label class="bb-drive-check" id="bbFolderScope" hidden><input type="checkbox" id="bbWholeFolder"> Chia sẻ toàn bộ thư mục lớp trên Google Drive</label>
          <p id="bbScopeWarning" hidden>Học viên có thể xem cả thư mục con, đáp án và tài liệu chưa đăng trên web.</p>
          <label class="bb-drive-check"><input type="checkbox" id="bbOnlyNew"> Chỉ đăng tệp mới sau lần quét đầu</label>
          <p>Chọn mục này nếu lớp đã có học liệu. BioBling vẫn đồng bộ quyền cho liên kết gốc đã đăng, không thêm lại tệp cũ.</p>
          <p>Không sao chép tệp. Ở chế độ riêng tư, hãy đặt Drive ở mức Bị hạn chế. Mặc định chỉ cấp quyền từng tệp đã đăng. Tệp đáp án không hiện tự động trên web nhưng vẫn xem được khi chia sẻ cả thư mục. Kiểm tra nội dung trước khi tải lên.</p>
          <button class="primary" data-act="add">Liên kết và tự đồng bộ</button>
        </section>
        <details class="bb-drive-advanced"><summary>Sao lưu và cấp quyền khi đăng thủ công</summary>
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
            <li>Quay lại đây và bấm <b>Kiểm tra</b>. Tác vụ sẽ tự chạy mỗi phút.</li>
          </ol>
        </section>
      </section>
      <footer><span role="status" id="bbDriveMessage"></span><button class="secondary" data-act="check">Kiểm tra</button></footer>`;
    document.body.append(dialog);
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
    $('bbPrivateStatus').textContent=c.accessReader?'Đã kết nối Drive riêng tư':'Kết nối riêng tư một lần';
    $('bbGrantState').textContent=c.accessReader?
      (Date.now()-c.lastSeen>360000?'Chưa nhận tín hiệu gần đây. Kiểm tra Apps Script.':c.accessFiles+' tệp đã đồng bộ quyền xem · '+new Date(c.lastSeen).toLocaleString('vi-VN')):
      'Dùng Apps Script của Gmail quản trị để đọc thư mục bị hạn chế và cấp quyền. Không cần tạo kho sao lưu.';
    if(!c.folderAcl)$('bbGrantState').textContent=c.accessReader?
      'Đang cấp quyền từng tệp. Để hiện Gmail trên thư mục, hãy sao chép bản cập nhật, dán thay mã trong dự án Apps Script cũ, lưu rồi chạy syncBioBling.':
      'Kết nối bằng Gmail quản trị để quét Drive và cấp quyền xem tự động.';
    panel.querySelector('[data-act=privatePair]').textContent=c.folderAcl?'Kết nối lại':c.accessReader?'Cập nhật Apps Script':'Kết nối Drive riêng tư';
    const upgrade=panel.querySelector('[data-act=upgrade]');
    upgrade.hidden=!(c.accessReader&&!c.folderAcl);
    if(!upgrade.hidden)panel.querySelector('[data-act=privatePair]').textContent='Ghép nối lại';
    $('bbGrantErrors').textContent=(c.problems||[]).map(v=>v.title+' — '+v.error).join(' · ');
    const list=$('bbFolderList');list.replaceChildren();
    const line=(box,tag,txt)=>{const el=document.createElement(tag);el.textContent=txt;box.append(el);return el;};
    for(const row of sources){
      const box=document.createElement('article');
      const room=classDatabase.find(s=>String(s.id)===row.classId);
      line(box,'strong',room?.name||row.name);
      const link=line(box,'a',row.folderName||'Mở thư mục lớp');
      link.href=folderURL(row.folder);link.target='_blank';link.rel='noopener noreferrer';
      line(box,'p',!row.due?'Đang chờ quét tự động…':row.lastScan?
        'Lần quét gần nhất '+new Date(row.lastScan).toLocaleString('vi-VN')+' · '+(row.videos||0)+' video · '+(row.documents||0)+' tài liệu · thêm '+(row.added||0)+' liên kết.':'Chưa quét');
      if(row.cursor)line(box,'p','Lượt sau sẽ tiếp tục các thư mục còn lại.');
      for(const warning of [row.error,...(row.issues||[])].filter(Boolean))line(box,'p',warning).className='bb-drive-warn';
      if(row.manageAccess)line(box,'p',row.folderAccess?'Quyền xem cả thư mục · Kể cả đáp án':'Đồng bộ Gmail · Chỉ quyền xem từng tệp');
      const report=row.folderStatus;
      const roster=row.roster||[],seen=new Set(report?.readers||[]),managed=new Set(report?.managed||[]);
      if(report){
        line(box,'p',report.checked?'Kiểm tra quyền lần cuối · '+new Date(report.checked).toLocaleString('vi-VN'):'Đang chờ Apps Script đồng bộ quyền thư mục.');
        if(report.warning)line(box,'p',report.warning).className='bb-drive-warn';
      }
      const detail=document.createElement('details');detail.className='bb-roster';box.append(detail);
      line(detail,'summary',report?roster.filter(a=>seen.has(a)).length+'/'+roster.length+' Gmail trong lớp có quyền trên Drive':roster.length+' Gmail học viên đã duyệt');
      for(const address of roster){
        const entry=document.createElement('div');detail.append(entry);
        line(entry,'span',address);
        if(report)line(entry,'small',seen.has(address)?managed.has(address)?'Đã cấp':'Đã có quyền':'Chờ xác nhận');
      }
      if(!roster.length)line(detail,'p','Chưa có học viên được duyệt và liên kết Google.');
      if(row.baseline)line(box,'p','Đang ghi nhận tệp cũ, chưa đăng thêm.');
      const actions=[['scan','Quét lại'],['remove','Ngắt liên kết']];
      if(c.folderAcl&&!row.folderAccess)actions.unshift(['folder','Cấp quyền cả thư mục']);
      if(row.folderAccess&&c.folderAcl)actions.unshift(['secure','Chỉ cấp từng tệp']);
      if(!row.manageAccess&&c.accessReader)actions.unshift(['secure','Bật quyền theo Gmail']);
      for(const [act,label] of actions){
        const b=line(box,'button',label);b.type='button';b.className='secondary';b.dataset.act=act;b.dataset.classId=row.classId;b.dataset.version=row.version;
      }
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
      if(request.manageAccess&&!cfg.accessReader)throw Error('Bấm Kết nối Drive riêng tư và chạy mã một lần trước.');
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
    $('bbDriveOwner').textContent=c.owner;
    const delayed=c.connected&&Date.now()-c.lastSeen>6*60000;
    $('bbDriveStatus').textContent=!c.connected?'Chưa kết nối':delayed?'Chưa nhận tín hiệu gần đây':c.waiting?'Đang xác minh thư mục mới':'Đã kết nối';
    $('bbDriveStats').textContent=c.connected?
      c.saved+' PDF và Word đã lưu · '+c.videos+' video · '+c.pending+' tệp chờ sao lưu. Lần kết nối gần nhất '+new Date(c.lastSeen).toLocaleString('vi-VN')+'.':
      'Kết nối một lần để tự sao lưu và cấp quyền theo lớp.';
    $('bbDriveErrors').replaceChildren();
    for(const line of [delayed?'Kiểm tra trình kích hoạt syncBioBling trong Apps Script.':'',c.error,...(c.problems||[]).map(x=>x.title+' — '+x.error)].filter(Boolean)){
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
    msg.textContent='Đang xử lý…';
    try{
      if(['add','scan','remove','secure','folder'].includes(act)){
        if(!await sourceAction(act,target)){msg.textContent='';return;}
        if(!valid())return;
        if(act==='add'){$('bbFolderSource').value='';$('bbPrivateSource').checked=false;}
        const result=await settings();
        if(!valid())return;
        displaySources(result);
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
      msg.textContent=act==='retry'?'Đã yêu cầu đồng bộ vào lượt tiếp theo.':c.waiting?'Hãy kiểm tra lại sau khoảng một phút.':c.connected?'Đã cập nhật trạng thái.':'';
    }catch(error){if(valid())msg.textContent=error.message;}
    finally{controls.forEach(el=>{el.disabled=el.id==='bbFolderClass'&&el.options.length<2;});}
  }
  button.addEventListener('click',()=>{
    if(!cfg?.canSetup||!admin())return;
    if(!panel)panel=createPanel();
    display(cfg,true);panel.showModal();operate('check');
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
    $('bbVideoHelp').textContent='';$('bbVideoHelp').hidden=true;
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
    el.replaceChildren();el.hidden=true;
  }
  function accessHelp(el,mediaId,url,frame,video=false){
    clearHelp(el);
    if(!mediaId||!frame||!googleFile(url)||currentUser?.role!=='student'||!currentUser.email)return;
    const epoch=session,address=currentUser.email;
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
    const live=()=>session===epoch&&label.isConnected&&frame.isConnected&&currentUser?.email===address;
    const check=async force=>{
      retry.disabled=true;label.textContent=address+' · Đang kiểm tra quyền…';
      try{
        const result=await BioBling.call('/drive/my-access',{mediaId:String(mediaId),retry:force});
        if(!live())return;
        const state={granted:result.scope==='folder'?'Đã có quyền thư mục':'Đã được cấp quyền tệp',
          pending:'Chờ Drive xác nhận',problem:'Chưa xác nhận được quyền. Hãy báo giảng viên.',
          offline:'Mất kết nối đồng bộ. Hãy báo giảng viên.',external:'Dùng Gmail này để mở trên Google'};
        label.textContent=address+' · '+(state[result.status]||state.external);
        if(force&&['granted','pending','problem'].includes(result.status))label.textContent+=' · Đã yêu cầu kiểm tra lại ở lượt đồng bộ tiếp theo.';
        if(force&&result.status==='granted'&&!video)frame.src=frame.src;
      }catch{if(live())label.textContent=address+' · Chưa kiểm tra được quyền Drive';}
      finally{if(live())retry.disabled=false;}
    };
    retry.onclick=()=>check(true);check(false);
  }
  function play(v,url){
    const student=currentUser?.role==='student',managed=!!v.driveKey;
    const help=$('bbVideoHelp'),external=$('btnOpenExternalVideo');
    external.removeAttribute('href');external.style.display='none';
    if(!student&&url){external.href=url;external.style.display='inline-flex';}
    help.hidden=!managed;
    help.textContent=!managed?'':student?
      'Nếu Google báo “Bạn cần quyền”, hãy dùng đúng tài khoản '+currentUser.email+' trong trình duyệt rồi tải lại trang.':
      v.driveWaiting?'Đang chuẩn bị bản phát. Học viên chưa xem được video này.':'Bạn đang xem tệp nguồn. Học viên xem bản phát riêng theo lớp.';
    $('bbVideoFull').hidden=!url;
    if(!url){
      player.replaceChildren();
      const notice=document.createElement('p');notice.className='bb-video-wait';
      notice.textContent='Video đang được cấp quyền. Nếu phải chờ lâu, hãy báo giảng viên.';
      player.append(notice);return;
    }
    const videoSrc=forAccount(convertToDrivePreviewUrl(url),url);
    if(player.querySelector('iframe')?.getAttribute('src')!==videoSrc){
      const frame=document.createElement('iframe');
      frame.title=v.title||'Video bài giảng';
      if(student&&managed){
        frame.allow="fullscreen 'none'; picture-in-picture 'none'";
        frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
      }else frame.allowFullscreen=true;
      frame.src=videoSrc;
      const exit=document.createElement('button');exit.type='button';exit.className='bb-video-exit';
      exit.textContent='Thu nhỏ';exit.addEventListener('click',fullscreen);
      player.replaceChildren(frame,exit);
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
