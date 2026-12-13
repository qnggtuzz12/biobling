/* Class-scoped community; all authorization is repeated on the API. */
window.socialAvatar=p=>p.avatar&&safeAvatarUrl(p.avatar)?`<img alt="" src="${escapeHTML(safeAvatarUrl(p.avatar))}" class="community-avatar">`:`<span class="community-avatar">${escapeHTML((p.name||'?').charAt(0))}</span>`;
window.addEventListener('DOMContentLoaded',()=>{
  const style=document.createElement('style');style.textContent="\n#communityLaunch[hidden],#examFloat[hidden],#communityGroupForm[hidden]{display:none!important}\n.community-avatar{display:inline-flex;width:34px;height:34px;flex:0 0 34px;border-radius:50%;object-fit:cover;align-items:center;justify-content:center;background:var(--mint);color:var(--green);vertical-align:middle;font-weight:800}\n.community-launch{position:fixed;bottom:20px;right:20px;z-index:90;box-shadow:var(--shadow)}\n#communityModal{padding:16px;background:#12342680;backdrop-filter:blur(6px)}\n.community-window{width:min(1000px,100%);height:min(760px,92dvh);min-height:0;display:flex;flex-direction:column;overflow:hidden;background:#fff;border:1px solid var(--line);border-radius:24px;box-shadow:0 24px 80px #12342630;color:var(--ink);font-family:Inter,system-ui,sans-serif}\n.community-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:20px 24px;border-bottom:1px solid var(--line);flex-shrink:0}.community-header h2{margin:0;font-size:20px;color:var(--green-dark)}.community-header p{margin:4px 0 0;font-size:12px;color:var(--muted)}\n#communityStatus{margin:0;padding:8px 24px;background:#f0f8f2;font-size:12px;flex-shrink:0;overflow-wrap:anywhere}#communityStatus:empty{display:none}\n.community-layout{display:grid;grid-template-columns:300px minmax(0,1fr);flex:1;min-height:0;gap:0}.community-sidebar{padding:18px;background:#f8fbf9;border-right:1px solid var(--line);overflow-y:auto;min-width:0}.community-section-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 12px}.community-section-head h3,.community-sidebar h3{font-size:13px;margin:0;color:var(--green-dark)}.community-sidebar>h3{margin:22px 0 12px}.community-list{display:grid;gap:8px;min-width:0}.community-peer{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;padding:10px;background:#fff;border:1px solid var(--line);border-radius:12px}.community-peer label{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;font-weight:650;overflow-wrap:anywhere}.community-peer input{flex:0 0 auto;accent-color:var(--green)}.community-peer .community-avatar{width:28px;height:28px;flex-basis:28px}.community-peer button{font-size:10px;padding:7px;max-width:85px;justify-content:center}.community-window button:disabled{opacity:.55;cursor:default}.community-room{width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere;justify-content:flex-start;min-height:42px}.community-room[aria-current=true]{background:var(--mint);border-color:#9dc8ac;color:var(--green-dark)}\n.community-main{display:flex;flex-direction:column;min-height:0;min-width:0;background:white}.community-chat-head{padding:18px 22px;border-bottom:1px solid var(--line)}#communityTitle{margin:0;font-size:15px;overflow-wrap:anywhere}#communityMessages{flex:1;min-height:0;overflow-y:auto;padding:20px;background:#fcfdfc;overscroll-behavior:contain}.community-message{padding:12px 14px;border:1px solid var(--line);border-radius:16px;background:white;margin:0 0 12px;max-width:90%;font-size:13px}.community-message.is-mine{margin-left:auto;background:var(--mint-2);border-color:#cde4d5}.community-message-head{display:flex;align-items:center;gap:8px;min-width:0}.community-message-head b{overflow-wrap:anywhere;font-size:12px}.community-message p{white-space:pre-wrap;overflow-wrap:anywhere;margin:10px 0;line-height:1.65}.community-message small{font-size:10px;color:var(--muted)}.community-empty{text-align:center;color:var(--muted);padding:28px 12px;font-size:12px;line-height:1.7}\n#communityForm{padding:16px 22px;border-top:1px solid var(--line);display:grid;gap:8px;margin:0;flex-shrink:0}#communityForm label{font-size:11px;font-weight:700;color:var(--muted)}.community-compose{display:flex;gap:10px;align-items:flex-end}#communityInput{min-width:0;flex:1;resize:vertical;max-height:140px;min-height:44px;width:100%;border:1px solid var(--line);border-radius:12px;padding:11px;font:inherit;font-size:13px;background:#f8fbf9}.community-compose button{height:44px;flex-shrink:0}.community-mobile-tabs{display:none}#communityCreate{width:100%;justify-content:center;margin-top:12px}#communityGroupForm{padding:12px;background:#fff;border:1px solid var(--line);border-radius:12px;margin-top:10px;display:grid;gap:9px}#communityGroupForm label{font-size:12px}#communityGroupName{min-width:0;width:100%;padding:9px;border:1px solid var(--line);border-radius:8px;font:inherit;font-size:12px}\n.exam-float{position:fixed;bottom:18px;left:18px;z-index:85;background:white;border:1px solid var(--line);border-radius:16px;padding:12px 16px;box-shadow:var(--shadow);font-size:12px;max-width:220px}.exam-float strong{display:block;color:var(--green);font-size:17px}\n@media(max-width:650px){#communityModal{padding:8px}.community-window{height:calc(100dvh - 16px);border-radius:18px}.community-header{padding:15px}.community-header h2{font-size:18px}.community-mobile-tabs{display:flex;gap:6px;padding:9px 15px;background:#f8fbf9;border-bottom:1px solid var(--line)}.community-mobile-tabs button{flex:1;justify-content:center}.community-mobile-tabs button[aria-selected=true]{background:var(--mint);border-color:#9dc8ac}.community-layout{display:block;position:relative}.community-sidebar,.community-main{height:100%}.community-sidebar{border:0}.community-window[data-view=directory] .community-main{display:none}.community-window[data-view=chat] .community-sidebar{display:none}.community-chat-head{padding:15px}#communityMessages{padding:14px}#communityForm{padding:12px}.community-message{max-width:95%}.exam-float{bottom:75px;max-width:190px}.community-launch{right:12px;bottom:12px}}\n";
  document.head.appendChild(style);
  const host=document.createElement('div');host.innerHTML="<button id=\"communityLaunch\" class=\"primary community-launch\" hidden>💬 Bạn bè & trò chuyện</button><aside id=\"examFloat\" class=\"exam-float\" hidden></aside><div id=\"communityModal\" class=\"modal-wrap\"><section class=\"community-window\" data-view=\"directory\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Bạn bè và trò chuyện\"><header class=\"community-header\"><div><h2>Góc bạn bè</h2><p>Kết nối, trao đổi và cùng nhau tiến bộ.</p></div><button type=\"button\" class=\"secondary\" id=\"communityClose\">Đóng</button></header><nav class=\"community-mobile-tabs\" aria-label=\"Chuyển vùng trò chuyện\"><button type=\"button\" class=\"secondary\" id=\"communityDirectoryTab\" aria-selected=\"true\">Bạn bè & nhóm</button><button type=\"button\" class=\"secondary\" id=\"communityChatTab\" aria-selected=\"false\">Tin nhắn</button></nav><p id=\"communityStatus\" role=\"status\"></p><div class=\"community-layout\"><aside class=\"community-sidebar\"><div class=\"community-section-head\"><h3>Bạn cùng lớp</h3><button id=\"communityReload\" class=\"secondary\" type=\"button\" aria-label=\"Làm mới bạn bè và tin nhắn\">↻ Làm mới</button></div><div id=\"communityPeers\" class=\"community-list\"></div><button class=\"primary\" id=\"communityCreate\" type=\"button\">＋ Tạo nhóm</button><form id=\"communityGroupForm\" hidden><label for=\"communityGroupName\">Chọn bạn ở trên và đặt tên nhóm</label><input id=\"communityGroupName\" required maxlength=\"80\" placeholder=\"Ví dụ: Cùng ôn Sinh 12\"><button type=\"submit\" class=\"primary\">Tạo nhóm đã chọn</button></form><h3>Cuộc trò chuyện</h3><div id=\"communityRooms\" class=\"community-list\"></div></aside><section class=\"community-main\"><header class=\"community-chat-head\"><h3 id=\"communityTitle\">Chọn bạn hoặc nhóm để trò chuyện</h3></header><div id=\"communityMessages\"><div class=\"community-empty\">Chọn một cuộc trò chuyện để bắt đầu.<br>Kết bạn với học viên cùng lớp để nhắn tin riêng.</div></div><form id=\"communityForm\"><label for=\"communityInput\">Tin nhắn của bạn</label><div class=\"community-compose\"><textarea id=\"communityInput\" required maxlength=\"2000\" rows=\"2\" placeholder=\"Viết lời nhắn…\" disabled></textarea><button class=\"primary\" id=\"communitySend\" disabled>Gửi ↗</button></div></form></section></div></section></div>";document.body.appendChild(host);
  const el=id=>document.getElementById(id);let state,roomId=null,busy=false,lastUid=null;const drafts=new Map();let directoryFingerprint='',directoryPromise=null,sessionGeneration=0,activeRoom=null,membersFingerprint='',lastChatActivity=0,groupCreating=false;const roomCaches=new Map(),messageRequests=new Map();
  const countdown=el('examFloat');let countdownDrag=null,countdownPositionUser=null;
  countdown.tabIndex=0;countdown.title='Kéo để di chuyển · Dùng phím mũi tên khi được chọn';countdown.setAttribute('aria-label','Đếm ngược ngày thi, có thể kéo hoặc dùng phím mũi tên để di chuyển');
  Object.assign(countdown.style,{touchAction:'none',cursor:'grab',userSelect:'none'});
  const positionKey=()=> 'biobling_countdown_position_'+(currentUser?.id||'guest');
  function moveCountdown(x,y,save=false){
    const w=countdown.offsetWidth,h=countdown.offsetHeight;
    const left=Math.max(8,Math.min(x,innerWidth-w-8)),top=Math.max(8,Math.min(y,innerHeight-h-8));
    Object.assign(countdown.style,{left:left+'px',top:top+'px',right:'auto',bottom:'auto'});
    if(save)safeStorage.setItem(positionKey(),JSON.stringify({x:left/Math.max(1,innerWidth-w),y:top/Math.max(1,innerHeight-h)}));
  }
  function restoreCountdownPosition(){
    try{const p=JSON.parse(safeStorage.getItem(positionKey())||'null');if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))moveCountdown(p.x*(innerWidth-countdown.offsetWidth),p.y*(innerHeight-countdown.offsetHeight));else Object.assign(countdown.style,{left:'18px',top:'auto',bottom:innerWidth<=650?'75px':'18px'});}catch{}
  }
  countdown.addEventListener('pointerdown',e=>{if(e.button!==0)return;const r=countdown.getBoundingClientRect();countdownDrag={id:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top};countdown.setPointerCapture(e.pointerId);countdown.style.cursor='grabbing';});
  countdown.addEventListener('pointermove',e=>{if(countdownDrag?.id===e.pointerId)moveCountdown(e.clientX-countdownDrag.dx,e.clientY-countdownDrag.dy);});
  const finishDrag=e=>{if(countdownDrag?.id!==e.pointerId)return;countdownDrag=null;countdown.style.cursor='grab';const r=countdown.getBoundingClientRect();moveCountdown(r.left,r.top,true);};
  countdown.addEventListener('pointerup',finishDrag);countdown.addEventListener('pointercancel',finishDrag);
  countdown.addEventListener('keydown',e=>{const delta={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];if(!delta)return;e.preventDefault();const r=countdown.getBoundingClientRect();moveCountdown(r.left+delta[0],r.top+delta[1],true);});
  window.addEventListener('resize',restoreCountdownPosition);
  const panel=host.querySelector('.community-window');
  host.querySelector('.community-chat-head').insertAdjacentHTML('beforeend','<button id="communityMembersToggle" class="secondary" type="button" aria-expanded="false" aria-controls="communityMembers" hidden>Thành viên</button>');
  host.querySelector('.community-chat-head').insertAdjacentHTML('afterend','<section id="communityMembers" aria-label="Thành viên cuộc trò chuyện" hidden><header><strong>Thành viên</strong><button id="communityMembersClose" type="button" class="secondary" aria-label="Đóng danh sách thành viên">×</button></header><div id="communityMembersList"></div></section>');
  el('communityMessages').insertAdjacentHTML('afterend','<button id="communityNewMessages" class="secondary" type="button" hidden>Tin nhắn mới ↓</button>');
  style.textContent+=`
    #communityMembers[hidden],#communityMembersToggle[hidden],#communityNewMessages[hidden]{display:none!important}
    .community-chat-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0}
    #communityMembersToggle{white-space:nowrap;min-height:36px;font-size:12px}
    #communityMembers{padding:12px 18px;background:var(--mint-2);border-bottom:1px solid var(--line);flex-shrink:0}
    #communityMembers>header{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-size:13px}
    #communityMembersClose{min-width:34px;min-height:34px;padding:4px;font-size:20px}
    #communityMembersList{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;max-height:200px;overflow:auto}
    .community-member-card{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--line);border-radius:10px;background:white;text-align:left;min-width:0;color:var(--ink)}
    .community-member-card>span:last-child{min-width:0}.community-member-card strong{display:block;font-size:12px;overflow-wrap:anywhere}.community-member-card small{display:block;margin-top:4px;color:var(--muted);font-size:11px}
    .community-member-card:hover{border-color:#8cbea3;background:#f4faf6}.community-member-card:focus-visible{outline:2px solid var(--green);outline-offset:2px}
    .community-peer .member-profile-link{max-width:none;padding:0;font-size:12px;text-align:left}
    .community-delivery{display:block;font-size:11px;color:var(--muted);margin-top:6px}.community-retry{margin-top:6px;font-size:12px}
    #communityNewMessages{align-self:center;margin:4px 12px;font-size:12px;flex-shrink:0}
    #communityMessages{overflow-anchor:none;position:relative}.community-message .community-avatar{width:28px;height:28px;flex-basis:28px}
    @media(max-width:650px){#communityMembersList{grid-template-columns:1fr;max-height:160px}#communityMembers{padding:10px 14px}}
  `;

  const view=value=>{panel.dataset.view=value;el('communityDirectoryTab').setAttribute('aria-selected',String(value==='directory'));el('communityChatTab').setAttribute('aria-selected',String(value==='chat'));};
  el('communityDirectoryTab').onclick=()=>view('directory');el('communityChatTab').onclick=()=>{view('chat');markRead();};
  const privacy=document.createElement('details');privacy.className='panel';privacy.style.marginTop='18px';privacy.innerHTML='<summary style="cursor:pointer;font-size:13px;font-weight:700;color:var(--green)">Quyền riêng tư của trò chuyện</summary><p class="account-description">Quản trị viên có thể xem các cuộc trò chuyện trong hệ thống, kể cả tin nhắn riêng. Học viên chỉ kết nối với người cùng lớp.</p>';document.getElementById('account_settings').appendChild(privacy);
  const status=message=>el('communityStatus').textContent=message;
  async function chatCall(path,body={}){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
    try{return await BioBling.call(path,body,{signal:controller.signal});}
    catch(e){if(controller.signal.aborted)throw Error('Kết nối chậm hoặc bị gián đoạn. Bạn thử lại nhé.');throw e;}
    finally{clearTimeout(timeout);}
  }
  async function run(fn){try{await fn();}catch(e){status(e.message);}}
  function peers(){const checked=new Set([...el('communityPeers').querySelectorAll('input:checked')].map(c=>c.value));el('communityPeers').replaceChildren();for(const p of state.peers){const row=document.createElement('div');row.className='community-peer';row.innerHTML=`<label><input type="checkbox" value="${Number(p.id)}"> ${socialAvatar(p)}<span><button type="button" class="member-profile-link" data-member-profile="${Number(p.id)}">${escapeHTML(p.name)}</button>${p.role==='admin'?'<small style="display:block;font-weight:500;color:var(--muted)">Giảng viên</small>':''}</span></label>`;const f=state.friends.find(f=>f.members.includes(String(p.id)));const button=document.createElement('button');button.className='secondary';button.textContent=f?.accepted?'Nhắn tin':f?(f.from===String(currentUser.id)?'Đã gửi lời mời':'Chấp nhận'):'Kết bạn';button.disabled=!!f&&!f.accepted&&f.from===String(currentUser.id);row.querySelector('input').checked=checked.has(String(p.id));button.onclick=()=>run(async()=>{button.disabled=true;try{if(f?.accepted){const existing=state.rooms.find(r=>!r.group&&r.members.includes(String(p.id))&&r.members.includes(String(currentUser.id)));if(existing)return selectRoom(existing);await createRoom([p],false);}else{await chatCall('/social/friend',{userId:p.id,accept:!!f});await reload(true);status(f?'Đã kết bạn. Bạn có thể nhắn tin ngay.':'Đã gửi lời mời. Người nhận cần bấm Chấp nhận trong Góc bạn bè.');}}finally{if(button.isConnected)button.disabled=!!f&&!f.accepted&&f.from===String(currentUser.id);}});row.append(button);el('communityPeers').append(row);}}
  let directoryUpdatedAt=0;
  function reload(force=false){
    if(directoryPromise)return force?directoryPromise.then(()=>reload()):directoryPromise;
    const uid=currentUser?.id,generation=sessionGeneration;
    const request=(async()=>{try{
      const next=await chatCall('/social/list');if(generation!==sessionGeneration||uid!==currentUser?.id)return;
      const fingerprint=JSON.stringify(next);state=next;directoryUpdatedAt=Date.now();window.memberProfilePeers=next.peers;
      if(fingerprint===directoryFingerprint)return;directoryFingerprint=fingerprint;peers();
      const fragment=document.createDocumentFragment();
      for(const r of state.rooms){const b=document.createElement('button');b.className='secondary community-room';b.dataset.room=r.id;b.setAttribute('aria-current',String(r.id===roomId));b.textContent=r.title;b.onclick=()=>run(()=>selectRoom(r));fragment.append(b);}
      el('communityRooms').replaceChildren(fragment);paintUnread();
      if(roomId&&!state.rooms.some(r=>r.id===roomId)){roomCaches.delete(roomId);drafts.delete(roomId);roomId=null;activeRoom=null;el('communityMessages').replaceChildren();el('communityInput').value='';el('communityInput').disabled=true;el('communitySend').disabled=true;el('communityMembers').hidden=true;el('communityTitle').textContent='Chọn bạn hoặc nhóm để trò chuyện';}
      renderMembers();
      const count=state.friends.filter(f=>!f.accepted&&f.from!==String(currentUser.id)).length;
      el('communityLaunch').textContent=count?'💬 Bạn bè · '+count+' lời mời':'💬 Bạn bè & trò chuyện';
      status(count?'Bạn có '+count+' lời mời kết bạn. Bấm Chấp nhận bên cạnh tên người gửi.':state.peers.length?'':'Chưa có tài khoản đã liên kết Google trong lớp để kết nối.');
    }finally{if(directoryPromise===request)directoryPromise=null;}})();directoryPromise=request;return request;
  }
  async function createRoom(selected,group){if(!selected.length)return status('Chọn ít nhất một người cùng lớp.');const students=selected.filter(p=>p.role!=='admin');const mine=currentUser.role==='admin'?(students[0]?.classIds||['staff']):[...(currentUser.classIds||[]),currentUser.classId];const shared=mine.filter(c=>c&&students.every(p=>p.classIds.includes(c)));if(group&&!shared.length)return status('Các thành viên phải có cùng một lớp.');const title=group?el('communityGroupName').value:selected[0].name+' · '+currentUser.fullName;if(!title?.trim())return;const generation=sessionGeneration,uid=currentUser.id;const result=await chatCall('/social/create',{roomId:crypto.randomUUID(),classId:shared[0],members:selected.map(p=>String(p.id)),title:title.trim(),group});if(generation!==sessionGeneration||uid!==currentUser?.id)return;await reload(true);if(generation!==sessionGeneration||uid!==currentUser?.id)return;await selectRoom(result.room);}
  let unreadRooms=new Set(),unreadRequest=null,unreadVersion=0;
  const readRequests=new Map(),readAcknowledged=new Map();
  function paintUnread(){
    const unread=unreadRooms.size>0,launch=el('communityLaunch');launch.dataset.unread=String(unread);
    launch.setAttribute('aria-label',unread?'Bạn bè và trò chuyện, có tin nhắn chưa đọc':'Bạn bè và trò chuyện');
    launch.title=unread?'Bạn có tin nhắn chưa đọc':'Bạn bè & trò chuyện';
    host.querySelectorAll('[data-room]').forEach(button=>{button.dataset.unread=String(unreadRooms.has(button.dataset.room));});
  }
  function refreshUnread(force=false){
    if(!currentUser||document.hidden)return Promise.resolve();
    if(unreadRequest)return force?unreadRequest.then(()=>refreshUnread()):unreadRequest;
    const uid=currentUser.id,generation=sessionGeneration,version=unreadVersion;
    const request=(async()=>{try{const result=await chatCall('/social/unread');if(uid===currentUser?.id&&generation===sessionGeneration&&version===unreadVersion){unreadRooms=new Set(result.roomIds||[]);paintUnread();}}catch{}finally{if(unreadRequest===request)unreadRequest=null;}})();
    unreadRequest=request;return request;
  }
  function markRead(){
    if(!roomId||!chatVisible()||panel.dataset.view!=='chat'||!roomCache(roomId).atBottom)return;
    const requested=roomId,uid=currentUser.id,generation=sessionGeneration;
    const latest=new Map();for(const m of roomCache(requested).messages){if(String(m.author)!==String(uid))latest.set(String(m.author),{author:String(m.author),id:m.id,time:m.time});}
    const seen=[...latest.values()],fingerprint=JSON.stringify(seen);
    if(!seen.length||readAcknowledged.get(requested)===fingerprint||readRequests.has(requested))return;
    const request=(async()=>{try{await chatCall('/social/read',{roomId:requested,seen});if(uid!==currentUser?.id||generation!==sessionGeneration)return;readAcknowledged.set(requested,fingerprint);unreadVersion++;refreshUnread(true);}catch{}finally{if(readRequests.get(requested)===request)readRequests.delete(requested);}})();readRequests.set(requested,request);
  }
  const profileActions=new Map();
  function relationship(id){
    id=String(id);
    if(id===String(currentUser?.id))return {kind:'self',label:''};
    const peer=state?.peers.find(p=>String(p.id)===id);
    if(!peer)return {kind:'unavailable',label:'Không thể kết bạn với tài khoản này',disabled:true};
    const friend=state.friends.find(f=>f.members.includes(id));
    if(friend?.accepted)return {kind:'friend',label:'Nhắn tin'};
    if(friend)return friend.from===String(currentUser.id)?{kind:'sent',label:'Đã gửi lời mời',disabled:true}:{kind:'incoming',label:'Chấp nhận kết bạn'};
    return {kind:'none',label:'Kết bạn'};
  }
  window.BioBlingSocial={
    async relationship(id){syncSession();if(!currentUser)return {kind:'unavailable',disabled:true,label:'Hãy đăng nhập lại'};if(String(id)===String(currentUser.id))return relationship(id);if(!state||Date.now()-directoryUpdatedAt>15000)await reload();return relationship(id);},
    act(id){
      id=String(id);syncSession();const key=String(currentUser?.id)+':'+id;
      if(profileActions.has(key))return profileActions.get(key);
      const uid=currentUser?.id,generation=sessionGeneration;
      const request=(async()=>{
        const relation=await window.BioBlingSocial.relationship(id);
        if(uid!==currentUser?.id||generation!==sessionGeneration)throw Error('Phiên đăng nhập đã thay đổi.');
        if(relation.disabled||relation.kind==='self')return relation;
        if(relation.kind==='friend'){
          const peer=state.peers.find(p=>String(p.id)===id);
          const existing=state.rooms.find(r=>!r.group&&r.members.includes(id)&&r.members.includes(String(uid)));
          el('communityModal').classList.add('open');view('chat');
          if(existing)run(()=>selectRoom(existing));else await createRoom([peer],false);
          if(uid!==currentUser?.id||generation!==sessionGeneration)throw Error('Phiên đăng nhập đã thay đổi.');
          startMessagePolling();return {kind:'chat',label:'Nhắn tin'};
        }
        await chatCall('/social/friend',{userId:id,accept:relation.kind==='incoming'});
        if(uid!==currentUser?.id||generation!==sessionGeneration)throw Error('Phiên đăng nhập đã thay đổi.');
        await reload(true);return relationship(id);
      })().finally(()=>{if(profileActions.get(key)===request)profileActions.delete(key);});
      profileActions.set(key,request);return request;
    }
  };
  function roomCache(id){
    if(!roomCaches.has(id))roomCaches.set(id,{messages:[],pending:new Map(),loaded:false,version:0,revision:'',fingerprint:'',scrollTop:0,atBottom:true});
    return roomCaches.get(id);
  }
  function rememberScroll(){if(!roomId)return;const box=el('communityMessages'),cache=roomCache(roomId);cache.scrollTop=box.scrollTop;cache.atBottom=box.scrollHeight-box.scrollTop-box.clientHeight<72;}
  function mergeMessages(id,result){
    const cache=roomCache(id),previous=cache.messages.at(-1)?.id;
    if(result.unchanged)return false;
    const fingerprint=result.revision||JSON.stringify([result.messages||[],result.avatars||{}]);
    if(cache.loaded&&cache.fingerprint===fingerprint)return false;
    cache.fingerprint=fingerprint;cache.revision=result.revision||'';
    cache.messages=(result.messages||[]).map(m=>({...m,avatar:m.avatar??result.avatars?.[m.author]??''}));cache.loaded=true;
    for(const m of cache.messages)cache.pending.delete(m.id);
    if(previous!==cache.messages.at(-1)?.id)lastChatActivity=Date.now();
    return true;
  }
  function renderMessages(forceBottom=false){
    if(!roomId)return;
    const cache=roomCache(roomId),box=el('communityMessages');
    const rows=[...cache.messages,...cache.pending.values()];
    const bottom=forceBottom||cache.atBottom;
    const oldTop=box.scrollTop;
    const anchor=[...box.children].find(n=>n.dataset.message&&n.offsetTop+n.offsetHeight>=oldTop);
    const anchorTop=anchor?.offsetTop;
    const nodes=new Map([...box.children].filter(n=>n.dataset.message).map(n=>[n.dataset.message,n]));
    let cursor=box.firstElementChild;
    for(const m of rows){
      let node=nodes.get(m.id);
      if(!node){node=document.createElement('article');node.dataset.message=m.id;}
      const fingerprint=JSON.stringify([m.author,m.name,m.content,m.time,m.delivery,m.error]);
      if(node._fingerprint!==fingerprint||node._avatar!==m.avatar){
        node._fingerprint=fingerprint;node._avatar=m.avatar;
        node.className='community-message'+(String(m.author)===String(currentUser.id)?' is-mine':'');
        node.innerHTML=`<div class="community-message-head">${socialAvatar(m)}<button type="button" class="member-profile-link" data-member-profile="${Number(m.author)}">${escapeHTML(m.name)}</button></div><p>${escapeHTML(m.content)}</p><small>${escapeHTML(new Date(m.time).toLocaleString('vi-VN'))}</small>`;
        if(m.delivery){const note=document.createElement('span');note.className='community-delivery';note.textContent=m.delivery==='sending'?'Đang gửi…':'Chưa gửi được. '+(m.error||'');node.append(note);if(m.delivery==='failed'){const retry=document.createElement('button');retry.type='button';retry.className='secondary community-retry';retry.textContent='Gửi lại';retry.onclick=()=>sendPending(roomId,m.id);node.append(retry);}}
      }
      if(node!==cursor)box.insertBefore(node,cursor);cursor=node.nextElementSibling;nodes.delete(m.id);
    }
    while(cursor){const next=cursor.nextElementSibling;cursor.remove();cursor=next;}
    if(!rows.length){box.innerHTML=`<div class="community-empty">${cache.loaded?'Chưa có tin nhắn. Gửi lời chào đầu tiên nhé!':'Đang tải cuộc trò chuyện…'}</div>`;}
    if(bottom)box.scrollTop=box.scrollHeight;
    else if(anchor?.isConnected)box.scrollTop=oldTop+(anchor.offsetTop-anchorTop);
    else box.scrollTop=oldTop;
    rememberScroll();el('communityNewMessages').hidden=cache.atBottom||!rows.length;markRead();
  }
  function roomMembers(){
    const room=state?.rooms.find(r=>r.id===roomId)||activeRoom;
    return (room?.members||[]).map(id=>String(id)===String(currentUser?.id)?{...currentUser,name:currentUser.fullName}:state?.peers.find(p=>String(p.id)===String(id))||{id,name:'Thành viên không còn trong danh sách lớp',unavailable:true});
  }
  function renderMembers(){
    const room=state?.rooms.find(r=>r.id===roomId)||activeRoom;
    const members=roomMembers();el('communityMembersToggle').hidden=!room;
    el('communityMembersToggle').textContent=members.length+' thành viên';
    if(el('communityMembers').hidden)return;
    const fingerprint=JSON.stringify([roomId,members]);if(fingerprint===membersFingerprint)return;membersFingerprint=fingerprint;
    const fragment=document.createDocumentFragment();
    for(const p of members){const item=document.createElement(p.unavailable?'div':'button');item.className='community-member-card';
      if(!p.unavailable){item.type='button';item.dataset.memberProfile=String(p.id);}
      const level=p.role==='admin'?'Mentor':'Level '+Math.min(4,Math.max(1,Number(p.studyLevel)||1));
      item.innerHTML=`${socialAvatar(p)}<span><strong>${escapeHTML(p.name||p.fullName||'Thành viên')}</strong><small>${p.unavailable?'Không khả dụng':escapeHTML(level)}${String(room?.createdBy)===String(p.id)?' · Người tạo nhóm':''}</small></span>`;fragment.append(item);}
    el('communityMembersList').replaceChildren(fragment);
  }
  async function selectRoom(r){
    if(roomId===r.id){view('chat');return messages();}
    if(roomId){drafts.set(roomId,el('communityInput').value);rememberScroll();}
    roomId=r.id;activeRoom=r;lastChatActivity=Date.now();view('chat');status('');
    el('communityInput').disabled=false;el('communitySend').disabled=busy;
    host.querySelectorAll('[data-room]').forEach(b=>b.setAttribute('aria-current',String(b.dataset.room===roomId)));
    el('communityTitle').textContent=r.title;el('communityInput').value=drafts.get(roomId)||'';
    el('communityMembers').hidden=true;el('communityMembersToggle').setAttribute('aria-expanded','false');membersFingerprint='';renderMembers();
    const cache=roomCache(roomId),savedTop=cache.scrollTop,savedBottom=cache.atBottom;
    el('communityMessages').replaceChildren();renderMessages(savedBottom);
    if(!savedBottom){el('communityMessages').scrollTop=savedTop;rememberScroll();}
    // Keep a bounded, memory-only cache; never write private conversations to storage.
    for(const [key,value] of roomCaches){if(roomCaches.size<=12)break;if(key!==roomId&&!value.pending.size&&!messageRequests.has(key))roomCaches.delete(key);}
    await messages();
  }
  function messages(){
    const requested=roomId,uid=currentUser?.id,generation=sessionGeneration;
    if(!requested||!uid)return Promise.resolve();
    if(messageRequests.has(requested))return messageRequests.get(requested);
    const cache=roomCache(requested),version=cache.version;
    const request=(async()=>{
      try{const result=await chatCall('/social/messages',{roomId:requested,compact:true,conditional:true,revision:cache.revision});
        if(generation!==sessionGeneration||uid!==currentUser?.id||version!==cache.version)return;
        const changed=mergeMessages(requested,result);if(roomId===requested){if(changed)renderMessages();else markRead();}
      }catch(e){if(generation===sessionGeneration&&roomId===requested){if(e.status===403||e.status===401){roomCaches.delete(requested);el('communityMessages').replaceChildren();el('communityInput').disabled=true;el('communitySend').disabled=true;}status(e.message);}}
      finally{if(messageRequests.get(requested)===request)messageRequests.delete(requested);}
    })();messageRequests.set(requested,request);return request;
  }
  async function sendPending(requested,messageId){
    if(busy)return;
    const cache=roomCache(requested),message=cache.pending.get(messageId);if(!message)return;
    const uid=currentUser?.id,generation=sessionGeneration;busy=true;message.delivery='sending';delete message.error;
    el('communitySend').disabled=true;if(roomId===requested)renderMessages(true);
    try{
      const result=await chatCall('/social/send',{roomId:requested,content:message.content,messageId,compact:true,conditional:true});
      if(generation!==sessionGeneration||uid!==currentUser?.id)return;
      cache.version++;mergeMessages(requested,result);cache.pending.delete(messageId);lastChatActivity=Date.now();
      if(roomId===requested){status('');renderMessages();}
    }catch(e){if(generation===sessionGeneration&&uid===currentUser?.id){message.delivery='failed';message.error=e.message;if(roomId===requested)renderMessages();}}
    finally{if(generation===sessionGeneration){busy=false;el('communitySend').disabled=!roomId;}}
  }
  el('communityMessages').addEventListener('scroll',()=>{rememberScroll();if(roomId&&roomCache(roomId).atBottom){el('communityNewMessages').hidden=true;markRead();}},{passive:true});
  el('communityNewMessages').onclick=()=>{el('communityMessages').scrollTop=el('communityMessages').scrollHeight;rememberScroll();el('communityNewMessages').hidden=true;markRead();};
  el('communityMembersToggle').onclick=()=>{el('communityMembers').hidden=!el('communityMembers').hidden;el('communityMembersToggle').setAttribute('aria-expanded',String(!el('communityMembers').hidden));renderMembers();};
  el('communityMembersClose').onclick=()=>{el('communityMembers').hidden=true;el('communityMembersToggle').setAttribute('aria-expanded','false');el('communityMembersToggle').focus();};
  el('communityLaunch').onclick=()=>{syncSession();el('communityModal').classList.add('open');view(roomId?'chat':'directory');if(!state)el('communityPeers').innerHTML='<div class="community-empty">Đang tải danh sách bạn bè…</div>';el('communityClose').focus();lastChatActivity=Date.now();run(reload);startMessagePolling();};
  el('communityClose').onclick=()=>{rememberScroll();el('communityModal').classList.remove('open');pollingGeneration++;clearTimeout(messageTimer);el('communityLaunch').focus();};
  el('communityModal').addEventListener('keydown',e=>{if(e.key==='Escape')el('communityClose').click();});
  el('communityReload').onclick=()=>run(()=>Promise.all([reload(),messages()]));
  el('communityCreate').onclick=()=>{el('communityGroupForm').hidden=!el('communityGroupForm').hidden;if(!el('communityGroupForm').hidden)el('communityGroupName').focus();};
  el('communityGroupForm').onsubmit=event=>{event.preventDefault();if(!state||groupCreating)return;groupCreating=true;const button=el('communityGroupForm').querySelector('button');button.disabled=true;run(async()=>{try{await createRoom(state.peers.filter(p=>[...el('communityPeers').querySelectorAll('input:checked')].some(c=>c.value===String(p.id))),true);}finally{groupCreating=false;button.disabled=false;}});};
  el('communityInput').addEventListener('input',()=>{if(roomId)drafts.set(roomId,el('communityInput').value);lastChatActivity=Date.now();});
  el('communityForm').onsubmit=event=>{
    event.preventDefault();if(busy||!roomId||!currentUser)return;
    const content=el('communityInput').value.trim();if(!content)return;
    const id=crypto.randomUUID(),requested=roomId;
    roomCache(requested).pending.set(id,{id,author:String(currentUser.id),name:currentUser.fullName||currentUser.username,avatar:currentUser.avatar||'',content,time:Date.now(),delivery:'sending'});
    drafts.delete(requested);el('communityInput').value='';el('communityInput').focus();sendPending(requested,id);
  };
  const chatVisible=()=>!!currentUser&&!document.hidden&&el('communityModal').classList.contains('open');
  let messageTimer,pollingGeneration=0;
  async function startMessagePolling(){
    const cycle=++pollingGeneration;
    clearTimeout(messageTimer);if(!chatVisible())return;
    await messages();
    if(cycle===pollingGeneration&&chatVisible())messageTimer=setTimeout(startMessagePolling,Date.now()-lastChatActivity<120000?2500:6000);
  }
  document.addEventListener('visibilitychange',()=>{pollingGeneration++;clearTimeout(messageTimer);if(chatVisible()){lastChatActivity=Date.now();startMessagePolling();run(reload);}});
  window.addEventListener('online',()=>{if(chatVisible()){startMessagePolling();run(reload);}});

  window.updateExamWidget=()=>{const date=currentUser?safeStorage.getItem(TARGET_EXAM_DATE_KEY+'_'+currentUser.id):null,box=el('examFloat');box.hidden=!date||!currentUser;if(box.hidden)return;if(countdownPositionUser!==currentUser.id){countdownPositionUser=currentUser.id;requestAnimationFrame(restoreCountdownPosition);}const target=new Date(date+'T00:00:00'),diff=target-Date.now();box.innerHTML=diff>0?`🎯 Kỳ thi mục tiêu<strong>${Math.floor(diff/86400000)} ngày · ${Math.floor(diff/3600000)%24} giờ</strong>${Math.floor(diff/60000)%60} phút · ${Math.floor(diff/1000)%60} giây`:`🎯 ${target.toDateString()===new Date().toDateString()?'Hôm nay là ngày thi. Chúc bạn thi tốt!':'Đã đến mốc thi mục tiêu.'}`;};
  document.addEventListener('biobling-session-reset',()=>syncSession(true));
  function syncSession(force=false){
    if(force||lastUid!==currentUser?.id){
      el('communityLaunch').hidden=!currentUser;
      el('communityLaunch').textContent='💬 Bạn bè & trò chuyện';
      el('communityTitle').textContent='Trò chuyện';
      el('communityMembersList').replaceChildren();membersFingerprint='';
      el('communityGroupName').value='';el('communityGroupForm').hidden=true;
      el('examFloat').hidden=true;el('examFloat').replaceChildren();
      status('');directoryUpdatedAt=0;
      lastUid=currentUser?.id;sessionGeneration++;pollingGeneration++;unreadVersion++;unreadRooms=new Set();unreadRequest=null;readRequests.clear();readAcknowledged.clear();paintUnread();state=null;window.memberProfilePeers=[];directoryFingerprint='';directoryPromise=null;roomId=null;activeRoom=null;busy=false;roomCaches.clear();messageRequests.clear();clearTimeout(messageTimer);drafts.clear();el('communityMembers').hidden=true;el('communityMembersToggle').hidden=true;el('communityModal').classList.remove('open');el('communityMessages').replaceChildren();el('communityPeers').replaceChildren();el('communityRooms').replaceChildren();el('communityInput').value='';
    }
  }
  setInterval(()=>{el('communityLaunch').hidden=!currentUser;const changed=lastUid!==currentUser?.id;syncSession();if(changed)refreshUnread();if(!document.hidden)updateExamWidget();},1000);
  setInterval(()=>{if(chatVisible())run(reload);},30000);
  setInterval(()=>{if(currentUser&&!document.hidden)refreshUnread();},8000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshUnread();markRead();}});
});
