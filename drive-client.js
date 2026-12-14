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
      else if(action)operate(action);
    });
    return dialog;
  }
  function display(c,fill){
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
    for(const act of ['save','retry','unpair'])panel.querySelector('[data-act='+act+']').hidden=!c.connected;
    panel.querySelector('[data-act=pair]').textContent=c.connected?'Tạo mã kết nối lại':'Tạo mã kết nối';
  }
  function wipe(){
    clearTimeout(expiry);$('bbConnector').value='';$('bbDriveCode').hidden=true;
  }
  async function operate(act){
    if(!panel?.open||!cfg?.canSetup||!admin())return;
    const current=++version;
    const valid=()=>current===version&&panel?.open&&cfg?.canSetup&&admin();
    const msg=$('bbDriveMessage');
    const controls=panel.querySelectorAll('input,button:not([data-act=close])');
    controls.forEach(el=>el.disabled=true);
    msg.textContent='Đang xử lý…';
    try{
      if(act==='copy'){
        try{await navigator.clipboard.writeText($('bbConnector').value);msg.textContent='Đã sao chép mã.';}
        catch{if(valid()){$('bbConnector').select();msg.textContent='Nhấn Ctrl + C để sao chép mã.';}}
        return;
      }
      if(act==='pair'||act==='save'){
        const options={backup:folder($('bbBackup').value),playback:folder($('bbPlayback').value),watermark:$('bbWatermark').checked};
        if(options.backup===options.playback)throw Error('Chọn hai thư mục khác nhau để giữ riêng kho sao lưu.');
        if(act==='pair'){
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
      if(c.connected||act==='unpair')wipe();
      msg.textContent=act==='retry'?'Đã yêu cầu đồng bộ vào lượt tiếp theo.':c.waiting?'Hãy kiểm tra lại sau khoảng một phút.':c.connected?'Đã cập nhật trạng thái.':'';
    }catch(error){if(valid())msg.textContent=error.message;}
    finally{controls.forEach(el=>el.disabled=false);}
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
    const videoSrc=convertToDrivePreviewUrl(url);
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
    let mark=player.querySelector('.bb-video-mark');
    if(student&&managed&&v.driveWatermark!==false){
      if(!mark){mark=document.createElement('span');mark.className='bb-video-mark';mark.setAttribute('aria-hidden','true');player.append(mark);}
      mark.textContent=[currentUser.fullName,currentUser.email].filter(Boolean).join(' · ');
    }else mark?.remove();
  }
  document.addEventListener('biobling-session-reset',reset);
  return {account,syncForm,stage,play,exitVideo,backupOn:()=>!!cfg?.connected};
})();
