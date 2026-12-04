/* One reusable profile dialog; reads only the server-filtered in-memory directory. */
(() => {
  let dialog, returnFocus,activeId,version=0;
  function close(){if(dialog?.open)dialog.close();}
  async function refreshAction(){
    const id=activeId,request=++version,uid=currentUser?.id;
    const actions=dialog.querySelector('.member-profile-actions'),button=actions.querySelector('button'),note=actions.querySelector('p');
    actions.hidden=id===String(uid);if(actions.hidden)return;
    button.disabled=true;button.textContent='Đang kiểm tra…';note.textContent='';
    try{
      const relation=await window.BioBlingSocial.relationship(id);
      if(request!==version||!dialog.open||uid!==currentUser?.id)return;
      button.textContent=relation.label;button.disabled=!!relation.disabled;button.dataset.action=relation.kind;
      if(relation.kind==='sent')note.textContent='Lời mời đã được gửi. Đang chờ bạn ấy chấp nhận.';
      if(relation.kind==='friend')note.textContent='Hai bạn đã kết bạn.';
    }catch(e){if(request===version&&dialog.open){button.disabled=false;button.textContent='Thử lại';button.dataset.action='retry';note.textContent=e.message;}}
  }
  async function act(){
    const button=dialog.querySelector('.member-profile-actions button'),note=dialog.querySelector('.member-profile-actions p');
    if(button.disabled)return;
    if(button.dataset.action==='retry')return refreshAction();
    const id=activeId,request=version,uid=currentUser?.id;button.disabled=true;button.textContent='Đang xử lý…';note.textContent='';
    try{
      const result=await window.BioBlingSocial.act(id);
      if(request!==version||!dialog.open||uid!==currentUser?.id)return;
      if(result.kind==='chat'){close();document.getElementById('communityInput')?.focus();}
      else await refreshAction();
    }catch(e){if(request===version&&dialog.open){note.textContent=e.message;button.disabled=false;button.textContent='Thử lại';button.dataset.action='retry';}}
  }
  function open(id,trigger){
    if(!currentUser)return;
    const person=String(currentUser.id)===id?currentUser:userDatabase.find(u=>String(u.id)===id)||(window.memberProfilePeers||[]).find(u=>String(u.id)===id);
    if(!person){showToast('Hồ sơ này chưa có trong danh sách bạn có thể xem.');return;}
    if(!dialog){
      dialog=document.createElement('dialog');dialog.className='member-profile-dialog';dialog.setAttribute('aria-labelledby','memberProfileName');
      dialog.innerHTML='<div class="member-profile-banner"><span>BioBling · Thẻ thành viên</span><button type="button" aria-label="Đóng hồ sơ">×</button></div><div class="member-profile-body"><div class="member-profile-avatar"></div><h2 id="memberProfileName"></h2><p class="member-profile-role"></p><p class="member-profile-level"></p><h3>Giới thiệu</h3><p class="member-profile-bio"></p><div class="member-profile-actions" hidden><button type="button" class="primary">Kết bạn</button><p role="status" aria-live="polite"></p></div></div>';
      document.body.append(dialog);
      dialog.querySelector('button').onclick=close;
      dialog.querySelector('.member-profile-actions button').onclick=act;
      dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();});
      dialog.addEventListener('close',()=>{version++;dialog.querySelector('.member-profile-avatar').replaceChildren();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
    }
    returnFocus=trigger;activeId=id;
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
    refreshAction();
  }
  document.addEventListener('click',event=>{const trigger=event.target.closest('[data-member-profile]');if(trigger){event.preventDefault();open(trigger.dataset.memberProfile,trigger);}});
})();
