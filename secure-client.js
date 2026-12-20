/* All database access goes through the authenticated API. Firebase client Rules stay deny-all. */
window.BioBling = (() => {
  let auth, profile, data = {}, timer, loading, epoch=0, draftTimer, draftPromise=Promise.resolve(), loginPromise;
  let persistenceReady=false, persistenceError, expiryTimer, expiresAt=0, lockedUser=null, snapshotReceivedAt=0;
  let submissionVersion=0,draftVersion=0,logoutPromise=null,logoutUser=null;
  let revisions={},needsBootstrap=false,lastPresenceAt=null;const requests=new Set();
  const PRESENCE_INTERVAL=36000,RECENT_SNAPSHOT=5000;
  const duePresence=now=>!document.hidden&&(lastPresenceAt===null||now<lastPresenceAt||now-lastPresenceAt>=PRESENCE_INTERVAL);
  let hiddenVersion=0;const hiddenPending=new Map();
  const SESSION_MAX_AGE_MS=30*24*60*60*1000;
  const expiredMessage='Phiên đăng nhập đã đủ 30 ngày. Vui lòng đăng nhập Google lại để tiếp tục.';
  function loginError(error){
    const messages={
      'auth/popup-closed-by-user':'Đăng nhập chưa hoàn tất. Bạn có thể chọn lại tài khoản Google.',
      'auth/cancelled-popup-request':'Một cửa sổ đăng nhập đang mở. Hãy hoàn tất trong cửa sổ Google đó.',
      'auth/popup-blocked':'Trình duyệt đang chặn cửa sổ Google. Cho phép cửa sổ bật lên tại biobling.vercel.app, rồi bấm đăng nhập lại. Nếu mở từ Zalo hoặc Facebook, hãy mở trang bằng Chrome, Edge hoặc Safari.',
      'auth/web-storage-unsupported':'Trình duyệt đang chặn lưu đăng nhập. Hãy cho phép dữ liệu trang web và mở BioBling trong cửa sổ duyệt web thông thường.',
      'auth/network-request-failed':'Chưa kết nối được với Google. Kiểm tra mạng rồi thử đăng nhập lại.',
      'auth/unauthorized-domain':'Địa chỉ website này chưa được cho phép đăng nhập. Hãy truy cập https://biobling.vercel.app.',
      'auth/too-many-requests':'Có quá nhiều lần đăng nhập liên tiếp. Bạn đợi một lúc rồi thử lại nhé.'
    };
    return {message:messages[error?.code]||error?.userMessage||'Chưa thể đăng nhập Google. Vui lòng thử lại bằng Chrome, Edge hoặc Safari.',neutral:['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(error?.code)};
  }
  function preparePersistence(){
    persistenceReady=false;persistenceError=null;
    return auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).then(()=>{persistenceReady=true;},e=>{persistenceError=e;});
  }
  const locked=()=>!!lockedUser&&lockedUser===auth?.currentUser;
  const elapsed=()=>expiresAt>0&&Date.now()>=expiresAt;
  async function expireSession(user,message=expiredMessage){
    if(!user||auth.currentUser!==user||locked())return;
    lockedUser=user;
    clear();
    try{await auth.signOut();}
    catch{
      message+=' Chưa xác nhận được đăng xuất trên trình duyệt này.';
      if(auth.currentUser===user)BioBling.onReady?.();
    }
    if(!auth.currentUser||auth.currentUser===user)BioBling.onError?.(Object.assign(Error(message),{userMessage:message}));
  }
  function armExpiry(user){
    clearTimeout(expiryTimer);
    const when=epoch;
    // Expiry is local once Firebase has supplied the original sign-in time.
    // It must not wait for a token refresh, the network, or another API call.
    expiryTimer=setTimeout(()=>{
      if(when!==epoch||auth.currentUser!==user||locked())return;
      if(elapsed())return expireSession(user);
      armExpiry(user);
    },Math.min(Math.max(0,expiresAt-Date.now()),300000));
  }
  async function rejectExpired(user){
    await expireSession(user);
    throw Object.assign(Error(expiredMessage),{status:401,reported:true});
  }
  async function sessionToken(user){
    const tokenEpoch=epoch;
    if(elapsed())return rejectExpired(user);
    const token=await user.getIdTokenResult();
    if(tokenEpoch!==epoch||auth.currentUser!==user||locked())throw Error('Phiên đăng nhập đã thay đổi.');
    const signedInAt=token.claims?.auth_time;
    const deadline=Number.isFinite(signedInAt)?signedInAt*1000+SESSION_MAX_AGE_MS:0;
    if(!Number.isFinite(deadline)||deadline<=Date.now()||elapsed())return rejectExpired(user);
    expiresAt=expiresAt?Math.min(expiresAt,deadline):deadline;
    armExpiry(user);
    return token.token;
  }
  const listeners=new Map();
  const clone=x=>JSON.parse(JSON.stringify(x??null));
  const configuredApi=window.BIOBLING_API_URL;
  const trustedApi='https://biobling-api.biobling-secure-api.workers.dev';
  function apiUrl(path){
    // Configuration and redirects must never choose the bearer token's origin.
    if(configuredApi!==trustedApi||typeof path!=='string'||!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(path))
      throw Error('Cấu hình kết nối chưa hợp lệ. Vui lòng tải lại trang.');
    return trustedApi+path;
  }
  async function call(path,body={},options={}) {
    if(logoutPromise&&logoutUser===auth?.currentUser)throw Error('Đang đăng xuất.');
    if(!auth?.currentUser||locked())throw Error('Hãy đăng nhập để tiếp tục.');
    const url=apiUrl(path);
    const user=auth.currentUser,currentEpoch=epoch,token=await sessionToken(user);
    if(currentEpoch!==epoch||auth.currentUser!==user)throw Error('Phiên đăng nhập đã thay đổi.');
    const controller=new AbortController(),abort=()=>controller.abort();let timedOut=false;
    requests.add(controller);options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted)abort();
    const timeout=setTimeout(()=>{timedOut=true;controller.abort();},path==='/documents/publish'||path==='/drive/part'||path==='/free/upload'||path==='/free/legacy'||path==='/free/save'||path==='/free/resource'?100000:path==='/exam/regrade'||path.startsWith('/documents/')?60000:20000);
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
      let result;
      try{result=await response.json();}
      catch(error){
        if(controller.signal.aborted||response.ok)throw error;
        result={};
      }
      if(currentEpoch!==epoch||auth.currentUser!==user)throw Error('Phiên đăng nhập đã thay đổi.');
      if(elapsed())return rejectExpired(user);
      if(!response.ok){const e=Error(result.error||'Không thể kết nối máy chủ.');e.status=response.status;if(e.status===401){await expireSession(user,'Phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập Google lại.');e.reported=true;}throw e;}return result;
    }catch(error){if(timedOut)throw Error('Kết nối chậm hoặc bị gián đoạn. Vui lòng thử lại.');throw error;}
    finally{clearTimeout(timeout);requests.delete(controller);options.signal?.removeEventListener('abort',abort);}
  }
  const normalized=p=>p.replace(/^\//,'');
  function valueAt(p){return p.split('/').reduce((v,k)=>v?.[k],data)??null;}
  function notify(force=false,onlyPath=null,changed=null){
    for(const [p,set] of listeners){if(onlyPath!==null&&p!==onlyPath)continue;if(!force&&changed&&!changed.has(p.split('/')[0]))continue;const value=valueAt(p),fingerprint=JSON.stringify(value);
      for(const listener of set){if(force||listener.previous!==fingerprint){listener.previous=fingerprint;listener.cb({val:()=>clone(value)});}}
    }
  }
  function clear(){
    hiddenVersion++;hiddenPending.clear();snapshotReceivedAt=0;lastPresenceAt=null;expiresAt=0;
    data={};revisions={};profile=null;needsBootstrap=false;epoch++;loading=null;draftPromise=Promise.resolve();
    for(const request of requests)request.abort();
    requests.clear();clearTimeout(timer);clearTimeout(expiryTimer);clearTimeout(draftTimer);
    BioBling.onProfile?.(null);notify(true);
  }
  function unpackSnapshot(result){
    const {delta,revisions:nextRevisions,...values}=result;
    revisions=nextRevisions||{};
    return {next:delta?{...data,...values}:values,changed:delta?new Set(Object.keys(values)):null};
  }
  function validateProfile(value,user){
    if(!user?.uid||value?.uid!==user.uid)throw Error('Phiên đăng nhập không khớp.');
  }
  function roleChanged(before,after){
    return before?.status==='approved'&&(after.status!=='approved'||before.role!==after.role||
      before.id!==after.id||!!before.superAdmin!==!!after.superAdmin);
  }
  async function refresh(options={}){
    if(!auth?.currentUser||locked()||logoutPromise)return;
    if(elapsed())return expireSession(auth.currentUser);
    if(loading){
      const waitingEpoch=epoch;
      return options.after?loading.then(()=>waitingEpoch===epoch?refresh():undefined):loading;
    }
    if(needsBootstrap)return bootstrap(auth.currentUser);
    const currentEpoch=epoch,hiddenAtStart=hiddenVersion,submissionsAtStart=submissionVersion;
    const request=(async()=>{try{
      if(profile?.status!=='approved'){
        const session=await call('/session');if(currentEpoch!==epoch)return;
        validateProfile(session.profile,auth.currentUser);
        if(session.profile.status!=='approved'){
          profile=session.profile;BioBling.onProfile?.(profile);return;
        }
      }
      const sentAt=Date.now(),active=duePresence(sentAt);
      const result=await call('/snapshot',{active,delta:true,revisions});if(currentEpoch!==epoch)return;
      // A delta may omit an unchanged profile. Never carry a previous role's
      // listeners, cached sections, or in-flight responses into a different role.
      if(!result.delta||Object.hasOwn(result,'profile')){
        try{validateProfile(result.profile,auth.currentUser);}
        catch(error){clear();schedule();throw error;}
        if(roleChanged(profile,result.profile)){
          const user=auth.currentUser;
          clear();
          if(result.profile.status!=='approved'){
            profile=result.profile;BioBling.onProfile?.(profile);schedule();return;
          }
          needsBootstrap=true;
          return bootstrap(user);
        }
      }
      const {next,changed}=unpackSnapshot(result);
      if(submissionsAtStart!==submissionVersion){
        next.submissions=data.submissions||[];
        changed?.delete('submissions');
        delete revisions.submissions;
      }
      if(hiddenAtStart!==hiddenVersion)next.hiddenExamCodes=data.hiddenExamCodes||[];
      const hiddenSet=new Set(next.hiddenExamCodes||[]);for(const [code,hidden] of hiddenPending){if(hidden)hiddenSet.add(code);else hiddenSet.delete(code);}next.hiddenExamCodes=[...hiddenSet];
      const profileChanged=JSON.stringify(profile)!==JSON.stringify(next.profile);
      profile=next.profile;data=next;snapshotReceivedAt=Date.now();
      if(active&&profile?.status==='approved')lastPresenceAt=sentAt;
      if(profileChanged)BioBling.onProfile?.(profile);notify(false,null,changed);
    }catch(e){
      if(e.reported||currentEpoch!==epoch)return;
      if(e.status===403){
        // Hide stale data immediately even if the second request goes offline.
        clear();
        const deniedEpoch=epoch;
        try{
          const s=await call('/session');
          if(deniedEpoch!==epoch)return;
          validateProfile(s.profile,auth.currentUser);
          if(s.profile.status!=='approved'){
            profile=s.profile;BioBling.onProfile?.(profile);
          }
        }catch(error){
          if(!error.reported&&deniedEpoch===epoch)BioBling.onError?.(error);
        }finally{if(deniedEpoch===epoch)schedule();}
      }
      else BioBling.onError?.(e);
    }finally{if(loading===request)loading=null;}})();loading=request;return request;
  }
  function schedule(){
    clearTimeout(timer);
    if(!auth?.currentUser||locked()||logoutPromise)return;
    const scheduledEpoch=epoch;
    // Spread regular reads when a class opens the app together. Do not delay
    // the initial load, manual refreshes, or the dedicated exam/proctor calls.
    const delay=document.hidden?60000:12000+Math.floor(Math.random()*6001);
    timer=setTimeout(async()=>{
      const now=Date.now(),age=now-snapshotReceivedAt;
      const recent=snapshotReceivedAt>0&&age>=0&&age<RECENT_SNAPSHOT;
      if(!document.hidden&&window.navigator?.onLine!==false&&(!recent||duePresence(now)))await refresh();
      if(scheduledEpoch===epoch)schedule();
    },delay);
  }
  function openSession(user){
    needsBootstrap=true;
    BioBling.onSessionLoading?.();
    return bootstrap(user);
  }
  function bootstrap(user){
    const startingEpoch=epoch;
    const valid=()=>startingEpoch===epoch&&auth.currentUser===user&&!logoutPromise;
    const request=(async()=>{
      try{
        const sentAt=Date.now(),active=duePresence(sentAt);
        const result=await call('/bootstrap',{active,delta:true});
        if(!valid())return;
        validateProfile(result.profile,user);
        data=result.profile.status==='approved'?unpackSnapshot(result).next:{profile:result.profile};
        profile=data.profile;needsBootstrap=false;
        snapshotReceivedAt=Date.now();
        if(active&&profile?.status==='approved')lastPresenceAt=sentAt;
        BioBling.onProfile?.(profile);notify(true);
      }catch(e){if(!e.reported&&valid())BioBling.onError?.(e);}
      finally{
        if(loading===request)loading=null;
        // A transient first-load failure must not strand a restored session.
        if(valid()){schedule();BioBling.onReady?.();}
      }
    })();
    loading=request;
    return request;
  }
  async function mutate(path,body){
    const currentEpoch=epoch,r=await call(path,body);
    if(currentEpoch!==epoch)throw Error('Phiên đăng nhập đã thay đổi.');
    await refresh({after:true});
    if(currentEpoch!==epoch)throw Error('Phiên đăng nhập đã thay đổi.');
    return r;
  }
  function splitLive(p){const key=p.split('/')[1],match=/^(\d+)_(.+)$/.exec(key||'');if(!match)throw Error('Lượt thi không hợp lệ.');return {userId:match[1],examCode:match[2]};}
  function ref(path){
    const p=normalized(path);return {
      on(event,cb){if(p==='.info/connected'){cb({val:()=>true});return cb;}if(!listeners.has(p))listeners.set(p,new Set());const l={cb};listeners.get(p).add(l);if(profile?.status==='approved'){l.previous=JSON.stringify(valueAt(p));cb({val:()=>clone(valueAt(p))});}return cb;},
      off(){listeners.delete(p);},
      onDisconnect(){return {set:async()=>{}};},
      async set(value){
        if(p==='users'){
          const previous=new Map((data.users||[]).map(u=>[u.id,u]));
          const changed=value.filter(u=>JSON.stringify(u)!==JSON.stringify(previous.get(u.id)));
          return mutate(profile?.role==='admin'?'/users':'/profile',profile?.role==='admin'?{users:changed}:value.find(u=>u.id===profile.id)||{});
        }
        if(p.startsWith('status/'))return call('/presence',{state:value.state});
        throw Error('Thao tác không được hỗ trợ.');
      },
      async update(value){
        if(p.startsWith('live_exams/')){
          if(typeof activeDraftAttemptId==='undefined'||!activeDraftAttemptId)return;
          await draftPromise;
          return call('/live',{...splitLive(p),attemptId:activeDraftAttemptId,data:{status:value.status}});
        }
        throw Error('Thao tác không được hỗ trợ.');
      },
      async transaction(modifier){
        const base=await call('/catalog/read',{kind:p});const rows=modifier(base.value);
        await mutate('/catalog',{kind:p,rows,etag:base.etag});return {committed:true,snapshot:{val:()=>rows}};
      },
      async push(value){return call('/signal',{...splitLive(p),kind:value.kind,content:value.content});},
      async remove(){if(p.startsWith('status/'))return;return mutate('/live/remove',splitLive(p));}
    };
  }
  const db={collection(name){return {
    onSnapshot(cb){return ref(name).on('value',snap=>{const rows=snap.val()||[];cb({forEach:fn=>rows.forEach(row=>fn({id:row.id||row.code,data:()=>row}))});});},
    doc(code){return {
      async set(value,options){
        if(name!=='exams')throw Error('Điểm được tính và lưu trên máy chủ.');
        const prior=(data.exams||[]).find(e=>e.code===code);
        return mutate('/exam/save',{exam:options?.merge?{...prior,...value,code}:{...value,code},creating:!prior,revision:prior?.revision});
      },
      async delete(){if(name!=='exams')throw Error('Không thể xóa bài nộp.');return mutate('/exam/archive',{code});}
    };}
  };}};
  async function browseFree(code,signal){
    const path=code?'/free/preview':'/free/list';
    const url=apiUrl(path)+(code?'?code='+encodeURIComponent(code):'');
    const response=await fetch(url,{credentials:'omit',redirect:'error',cache:'no-store',signal});
    if(!response.ok)throw Error(response.status===429?'Vui lòng thử lại sau một phút.':'Chưa tải được kho tài liệu.');
    return response.json();
  }
  return {call,browseFree,mutate,refresh,ref,db,loginError,get profile(){return profile;},get auth(){return auth;},
    async setExamHidden(code,hidden){
      code=String(code);if(hiddenPending.has(code))return;
      const mine=epoch,previous=(data.hiddenExamCodes||[]).includes(code);
      const apply=value=>{const set=new Set(data.hiddenExamCodes||[]);if(value)set.add(code);else set.delete(code);data.hiddenExamCodes=[...set];notify(false,'hiddenExamCodes');};
      hiddenPending.set(code,hidden);hiddenVersion++;apply(hidden);
      try{return await call('/exam/visibility',{code,hidden});}
      catch(error){if(mine===epoch)apply(previous);throw error;}
      finally{if(mine===epoch){hiddenPending.delete(code);hiddenVersion++;}}
    },
    isOnline(status){const now=Number(data.serverTime)+Math.max(0,Date.now()-snapshotReceivedAt);return status?.state==='online'&&Number.isFinite(status.lastChanged)&&now>=status.lastChanged&&now-status.lastChanged<90000;},
    init(){
      auth=firebase.auth();preparePersistence();auth.onAuthStateChanged(async user=>{
        clear();
        if(!user||user!==lockedUser)lockedUser=null;
        if(!user||locked()){BioBling.onReady?.();return;}
        await openSession(user);
      });
      const wake=()=>{
        if(elapsed())return expireSession(auth.currentUser);
        if(!document.hidden&&window.navigator?.onLine!==false)return refresh();
      };
      document.addEventListener('visibilitychange',wake);
      window.addEventListener?.('online',wake);
      window.addEventListener?.('pageshow',event=>{if(event.persisted)return wake();});
    },
    async login(){
      if(logoutPromise)throw {userMessage:'Đang đăng xuất. Hãy chờ giây lát rồi thử lại.'};
      if(loginPromise)return loginPromise;
      if(!persistenceReady){if(persistenceError){const error=persistenceError;preparePersistence();throw error;}throw {userMessage:'Đang chuẩn bị đăng nhập. Bạn bấm lại sau giây lát nhé.'};}
      const loginEpoch=epoch,previousUid=auth.currentUser?.uid;
      // Open directly in the click handler: no persistence await before the popup.
      loginPromise=auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
      try{
        const result=await loginPromise;
        // Firebase can skip the observer for the same UID (e.g. retry after a
        // failed bootstrap or local sign-out). Never duplicate a newer session.
        if(loginEpoch===epoch&&previousUid&&result?.user?.uid===previousUid&&
           result.user===auth.currentUser&&!logoutPromise&&profile?.status!=='approved'){
          lockedUser=null;clear();
          await openSession(result.user);
        }
        return result;
      }catch(e){
        // A late popup event must not refresh or report over another session.
        if(loginEpoch!==epoch)throw Object.assign(Error('Phiên đăng nhập đã thay đổi.'),{reported:true});
        throw e;
      }finally{loginPromise=null;}
    },
    logout(){
      if(logoutPromise)return logoutPromise;
      const user=auth.currentUser,approved=profile?.status==='approved';
      logoutUser=user;
      clear();
      // Presence is best effort. It must not keep the UI unlocked or hold up sign-out.
      const offline=approved?call('/presence',{state:'offline'}).catch(()=>{}):Promise.resolve();
      let timeout;
      logoutPromise=(async()=>{
        try{
          await Promise.race([offline,new Promise(resolve=>{timeout=setTimeout(resolve,650);})]);
          if(user===auth.currentUser){
            try{await auth.signOut();}
            catch(error){
              if(user&&user===auth.currentUser){lockedUser=user;clear();}
              throw error;
            }
          }
        }finally{clearTimeout(timeout);logoutPromise=null;logoutUser=null;}
      })();
      return logoutPromise;
    },
    queueDraft(attemptId,answers,urgent=false){
      clearTimeout(draftTimer);
      const snapshot=clone(answers),draftEpoch=epoch,version=++draftVersion;
      const current=()=>draftEpoch===epoch&&version===draftVersion;
      const save=()=>{
        draftPromise=draftPromise.then(async()=>{
          if(!current())return;
          await call('/attempt/draft',{attemptId,answers:snapshot});
          if(current())BioBling.onDraftSaved?.(attemptId);
        }).catch(error=>{if(current())BioBling.onDraftError?.(error,attemptId);});
      };
      if(urgent)save();
      else draftTimer=setTimeout(save,400);
    },
    async submit(attemptId,answers,expired=false){
      clearTimeout(draftTimer);
      const snapshot=clone(answers),submitEpoch=epoch;
      // Late submissions use only drafts accepted before the deadline. Let that write finish.
      if(expired)await draftPromise;
      if(submitEpoch!==epoch)throw Error('Phiên đăng nhập đã thay đổi.');
      draftVersion++;
      const {result,livePending}=await call('/attempt/submit',{attemptId,answers:snapshot});
      if(result&&submitEpoch===epoch){
        submissionVersion++;
        if(livePending)call('/live',{attemptId,examCode:result.examCode,data:{status:'submitted'}}).catch(()=>{});
        // The receipt is authoritative. Update the rest of the dashboard in the background.
        refresh({after:true}).catch(()=>{});
      }
      return result;
    }
  };
})();
