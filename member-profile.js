/* One reusable profile dialog; reads only the server-filtered in-memory directory. */
(() => {
  let dialog, returnFocus;
  function close(){if(dialog?.open)dialog.close();}
  function open(id,trigger){
    if(!currentUser)return;
    const person=String(currentUser.id)===id?currentUser:userDatabase.find(u=>String(u.id)===id)||(window.memberProfilePeers||[]).find(u=>String(u.id)===id);
    if(!person){showToast('Hồ sơ này chưa có trong danh sách bạn có thể xem.');return;}
    if(!dialog){
      dialog=document.createElement('dialog');dialog.className='member-profile-dialog';dialog.setAttribute('aria-labelledby','memberProfileName');
      dialog.innerHTML='<div class="member-profile-banner"><span>BioBling · Thẻ thành viên</span><button type="button" aria-label="Đóng hồ sơ">×</button></div><div class="member-profile-body"><div class="member-profile-avatar"></div><h2 id="memberProfileName"></h2><p class="member-profile-role"></p><p class="member-profile-level"></p><h3>Giới thiệu</h3><p class="member-profile-bio"></p></div>';
      document.body.append(dialog);
      dialog.querySelector('button').onclick=close;
      dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();});
      dialog.addEventListener('close',()=>{dialog.querySelector('.member-profile-avatar').replaceChildren();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
    }
    returnFocus=trigger;
    const theme=window.BIOBLING_THEMES[person.vipTheme]||window.BIOBLING_THEMES.emerald;
    dialog.querySelector('.member-profile-banner').style.background=theme.card;
    dialog.style.setProperty('--profile-start',theme.dark);
    dialog.querySelector('.member-profile-level').textContent=person.role==='admin'?'Ban giảng viên':['','Level 1 · Tân binh Sinh học','Level 2 · Nhà nghiên cứu trẻ','Level 3 · Chuyên gia di truyền','Level 4 · Chiến thần Sinh học'][Math.min(4,Math.max(1,Number(person.studyLevel)||1))];
    const name=person.fullName||person.name||person.username||'Thành viên';
    dialog.querySelector('h2').textContent=name;
    dialog.querySelector('.member-profile-role').textContent=person.role==='admin'?'Giảng viên':'Học viên';
    dialog.querySelector('.member-profile-bio').textContent=person.bio||'Chưa thêm lời giới thiệu.';
    const avatar=dialog.querySelector('.member-profile-avatar'),url=safeAvatarUrl(person.avatar);avatar.replaceChildren();
    if(url){const img=document.createElement('img');img.src=url;img.alt='';avatar.append(img);}else avatar.textContent=name.charAt(0).toUpperCase();
    if(!dialog.open)dialog.showModal();dialog.querySelector('button').focus({preventScroll:true});
  }
  document.addEventListener('click',event=>{const trigger=event.target.closest('[data-member-profile]');if(trigger){event.preventDefault();open(trigger.dataset.memberProfile,trigger);}});
})();
