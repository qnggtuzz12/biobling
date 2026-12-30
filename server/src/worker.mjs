import {claimRender} from './free-drive.mjs';
import {browse,freeAction,freeActive,freeExam,discardExpiredUploads} from './free-library.mjs';
import {syncFolders} from './drive-import.mjs';
import {sourceId,driveAction,driveBridge,markDrive,prepareVideos,showVideo,backupTicket,activateBackup} from './drive.mjs';
import {documents,readDocument,documentForStudent,validateMedia,guardCatalog,discardRemoved} from './documents.mjs';
import {saveWord,readWord,withPaper} from './word.mjs';
import {Store,verifyIdentity} from './firebase.mjs';
import {social} from './social.mjs';
import {conditionalResult,snapshotDelta} from './conditional.mjs';
import {freeMember,HttpError,requireValue,object,list,text,id,httpsUrl,classesOf,assigned,admin,canAccess,requireAdmin,safeUser,validateKeys,scoringFor,validEssayPoints,publicExam,cleanAnswers,grade,deadlineMs,studentSubmission} from './domain.mjs';

function abandoned(a,now=Date.now()) {return !a.result && (a.cancelledAt || (Number.isFinite(a.absentSince)?now-a.absentSince>=300000:Number.isFinite(a.lastSeenAt)&&now-a.lastSeenAt>=300000));}
function cancelledAttempt(a,now){
  const {draft,draftSavedAt,...record}=a;
  return {...record,cancelledAt:a.cancelledAt||now};
}
async function clearCancelledLive(store,user,a){
  if(a.examSnapshot?.scope==='free')return;
  await store.transaction('live/'+user.id+'/'+a.examCode,row=>row?.attemptId===a.id?
    {...row,status:'cancelled',answers:{},answeredCount:0,updatedAt:Date.now()}:row);
}
// A delayed request from an older attempt must not replace a new session or its chat.
async function publishAttempt(store,user,a,status){
  if(a.examSnapshot?.scope==='free')return;
  const e=a.examSnapshot, result=a.result, answers=a.cancelledAt?{}:result?.answers||a.draft||{};
  const total=Object.keys(e.mcqKeys||{}).length+Object.keys(e.tfKeys||{}).length+Object.keys(e.saKeys||{}).length;
  const answered=Object.keys(answers.mcq||{}).length+Object.keys(answers.sa||{}).length+
    Object.values(answers.tf||{}).filter(parts=>Object.keys(parts).length===4).length;
  const next={
    attemptId:a.id,sessionKey:user.id+'_'+a.examCode,userId:user.id,username:user.username,
    fullName:user.fullName,classNames:classesOf(user).join(', '),examCode:a.examCode,examTitle:e.title,
    status:a.cancelledAt?'cancelled':result?'submitted':status==='paused'?'paused':'active',
    startedAt:a.startedAt,expiresAt:a.expiresAt,updatedAt:Date.now(),draftSavedAt:a.draftSavedAt||0,
    scoring:scoringFor(e),totalItems:total,totalCount:total,answeredCount:answered,answers
  };
  if(result)Object.assign(next,{score:result.score,submittedAt:result.submittedAt});
  return store.transaction('live/'+user.id+'/'+a.examCode,old=>{
    if(!old)return next;
    if(old.attemptId!==a.id)return old.startedAt>a.startedAt?old:next;
    if(old.status==='cancelled'||(old.status==='submitted'&&!result))return old;
    if(!result&&!a.cancelledAt&&old.draftSavedAt>next.draftSavedAt)return old;
    return {...next,signals:old.signals||{}};
  });
}
// A closed browser cannot run a timer. Recheck only this user's stale drafts on sync.
// Keep the cancelled ID so a stale client can never reopen it as a fresh attempt.
async function expireOwnDrafts(store,user,rows){
  const stale=Object.values(rows||{}).filter(a=>a?.uid===user.uid&&a.id&&a.examCode&&
    (a.draft||!a.cancelledAt)&&abandoned(a)).slice(0,2);
  for(const candidate of stale){
    const path='attempts/'+user.uid+'/'+candidate.id;
    const saved=await store.transaction(path,a=>a&&abandoned(a)?cancelledAttempt(a,Date.now()):a);
    if(saved?.cancelledAt)await clearCancelledLive(store,user,saved);
  }
}
const cancelledMessage='Lượt làm đã bị hủy vì rời bài quá 5 phút. Hãy bắt đầu lượt mới.';
const normalizedEmail=value=>String(value||'').trim().toLowerCase();
function designated(user,env){
  return !!env.BIOBLING_SUPER_ADMIN_EMAIL&&!!user?.uid&&normalizedEmail(user.email)===normalizedEmail(env.BIOBLING_SUPER_ADMIN_EMAIL);
}
function verifiedMaster(identity,env){
  return designated(identity,env)&&identity.email_verified===true&&identity.firebase?.sign_in_provider==='google.com';
}
function owner(user,env,identity){
  return admin(user)&&(user.uid===env.OWNER_UID||user.uid===identity?.uid&&designated(user,env)&&verifiedMaster(identity,env));
}
function profileFor(user,env,identity){
  const profile=safeUser(user,true);
  if(owner(user,env,identity))profile.superAdmin=true;
  return profile;
}
function assertApproved(user){requireValue(user?.status==='approved','Tài khoản đang chờ giảng viên phê duyệt.',403);}
function uidUser(accounts,uid){return Object.values(accounts||{}).find(u=>u.uid===uid);}
function profileChanges(value){
  const out={};
  if(value.fullName!==undefined)out.fullName=text(value.fullName,100,true);
  if(value.bio!==undefined)out.bio=text(value.bio,1000);
  if(value.avatar!==undefined){text(value.avatar,180000);requireValue(!value.avatar || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value.avatar) || httpsUrl(value.avatar));out.avatar=value.avatar;}
  if(value.vipTheme!==undefined){requireValue(['emerald','ocean','royal','amber','rose','teal','midnight','sunset','lagoon','plum','coffee','olive','garnet','indigo','orchid','slate','copper','pine'].includes(value.vipTheme));out.vipTheme=value.vipTheme;}
  if(value.studyLevel!==undefined){requireValue(Number.isInteger(value.studyLevel)&&value.studyLevel>=1&&value.studyLevel<=4);out.studyLevel=value.studyLevel;}
  return out;
}
function validateCatalog(kind, rows){
  requireValue(Array.isArray(rows) && rows.length<=1500); const ids=new Set();
  for(const r of rows){
    requireValue(object(r));id(String(r.id));requireValue(!ids.has(String(r.id)));ids.add(String(r.id));
    if(kind==='classes')text(r.name,150,true);else text(r.title,300,true);
    requireValue(JSON.stringify(r).length<=15000);
    if(kind==='media')validateMedia(r);
    for(const k of ['classId','sessionId'])if(r[k])id(r[k]);
    if(r.classIds){requireValue(Array.isArray(r.classIds)&&r.classIds.length<=100);r.classIds.forEach(id);}
    for(const [k,v] of Object.entries(r))requireValue(!['__proto__','constructor','prototype','password'].includes(k) && (typeof v==='string'?v.length<=10000:true));
  }
  return rows;
}
function validateExam(input,word=false,free=false){
  requireValue(object(input));const e={};
  if(input.studentHidden!==undefined){
    requireValue(typeof input.studentHidden==='boolean','Trạng thái hiển thị không hợp lệ.');
    e.studentHidden=input.studentHidden;
  }
  if(input.scoring!==undefined)e.scoring=scoringFor(input);
  e.code=id(input.code);e.title=text(input.title,300,true);
  if(word){
    requireValue(Array.isArray(input.targetClassIds));
    if(input.essayNumbers!==undefined){
      e.essayNumbers=input.essayNumbers;
      e.essayMax=input.essayMax;
    }
    e.format='word';e.rawDocsUrl='';e.embedUrl='';
  }else{
    e.rawDocsUrl=httpsUrl(input.rawDocsUrl);e.embedUrl=httpsUrl(input.embedUrl||input.rawDocsUrl);
  }
  e.timeLimit=Number(input.timeLimit);requireValue(Number.isInteger(e.timeLimit)&&e.timeLimit>=1&&e.timeLimit<=600);
  if(free)e.targetClassIds=[];
  else {e.targetClassIds=[...new Set(input.targetClassIds||[input.targetClassId])];requireValue(e.targetClassIds.length>0&&e.targetClassIds.length<=100);e.targetClassIds.forEach(id);e.targetClassId=e.targetClassIds[0];}
  e.isUnlimited=!!input.isUnlimited;e.practiceOnly=!!input.practiceOnly;e.deadline=text(input.deadline||'',50);deadlineMs(e.deadline);
  for(const k of ['mcqKeys','tfKeys','saKeys'])e[k]=input[k]||{};validateKeys(e);
  for(const k of ['rawMcq','rawTf','rawSa'])e[k]=text(input[k]||'',15000);
  e.updatedAt=new Date().toISOString();e.revision=crypto.randomUUID();return e;
}
async function snapshot(store,user,active=false,accounts,env,identity){
  const presence=active&&!freeMember(user)?store.put(`status/${user.username}`,{state:'online',lastChanged:Date.now()}):Promise.resolve();
  const elevated=admin(user);
  // No classroom catalog, roster, live sessions or legacy answer keys for a free account.
  if(freeMember(user)){
    const attempts=await store.get('attempts/'+user.uid);
    await expireOwnDrafts(store,user,attempts);
    const rows=list(attempts).filter(a=>a.uid===user.uid&&a.result&&a.examSnapshot?.scope==='free');
    const library=rows.length?await store.get('freeLibrary'):null;
    const submissions=rows.filter(a=>library?.[a.examCode]?.published&&library[a.examCode].examId===a.examSnapshot.wordId)
      .map(a=>studentSubmission(a.result,a.examSnapshot));
    return {profile:profileFor(user,env,identity),classes:[],sessions:[],media:[],users:[safeUser(user,true)],
      exams:[],submissions,hiddenExamCodes:[],live_exams:{},status:{},serverTime:Date.now()};
  }
  const [catalog,exams,attempts,legacy,live,status,legacyKeys,hidden,videoState,watermark]=await Promise.all([
    store.get('catalog'),store.get('exams'),store.get(elevated?'attempts':`attempts/${user.uid}`),store.get('legacySubmissions'),store.get(elevated?'live':`live/${user.id}`),presence.then(()=>store.get('status')),store.get('legacyPrivateKeys'),elevated?store.get('examHidden/'+user.uid):null,store.get('drive/videos'),store.get('drive/setup/folders/watermark')
  ]);
  await expireOwnDrafts(store,user,elevated?attempts?.[user.uid]:attempts);
  const visibleToUser=code=>elevated||!exams?.[code]?.studentHidden;
  const submissions=elevated?Object.values(attempts||{}).flatMap(x=>Object.values(x||{})):Object.values(attempts||{});
  const library=submissions.some(a=>a.examSnapshot?.scope==='free')?await store.get('freeLibrary'):null;
  const mayReview=a=>a.examSnapshot?.scope==='free'
    ?a.uid===user.uid&&library?.[a.examCode]?.published&&library[a.examCode].examId===a.examSnapshot.wordId
    :elevated||visibleToUser(a.examCode)&&canAccess(user,a.examSnapshot||exams?.[a.examCode]||{},true)&&(!exams?.[a.examCode]||canAccess(user,exams[a.examCode],true));
  const mine=classesOf(user);
  const users=Object.values(accounts||{}).filter(u=>elevated||u.id===user.id||(u.status==='approved'&&classesOf(u).some(c=>mine.includes(c)))) .map(u=>{
    const publicUser=safeUser(u,elevated||u.id===user.id);
    if(elevated&&admin(u)&&(u.uid===env.OWNER_UID||designated(u,env)))publicUser.superAdmin=true;
    return publicUser;
  });
  const userNames=new Set(users.map(u=>u.username));
  const liveRows=elevated?Object.values(live||{}).flatMap(x=>Object.values(x||{})):Object.values(live||{});
  return {hiddenExamCodes:Object.entries(hidden||{}).filter(([,value])=>value===true).map(([code])=>code),profile:profileFor(user,env,identity),classes:list(catalog?.classes).filter(c=>elevated||mine.includes(String(c.id))),
    sessions:list(catalog?.sessions).filter(s=>canAccess(user,s)),media:list(catalog?.media).filter(m=>canAccess(user,m)).map(m=>m.driveKey?showVideo(m,videoState?.[m.driveKey],watermark!==false,elevated):elevated?m:documentForStudent(m)),users,
    exams:Object.values(exams||{}).filter(e=>!e.archived && visibleToUser(e.code) && canAccess(user,e,true)).map(e=>elevated?e:publicExam(e)),
    submissions:[...submissions.filter(a=>a.result&&mayReview(a)).map(a=>elevated?{...a.result,gradingKeys:{mcq:a.examSnapshot.mcqKeys||{},tf:a.examSnapshot.tfKeys||{},sa:a.examSnapshot.saKeys||{}}}:studentSubmission(a.result,a.examSnapshot)),...Object.values(legacy||{}).filter(s=>elevated||(String(s.userId)===String(user.id)&&visibleToUser(s.examCode)&&(!s.examCode||canAccess(user,exams?.[s.examCode]||s,true)))).map(s=>elevated?{...s,...(legacyKeys?.[s.id]?{gradingKeys:legacyKeys[s.id]}:{})}:!s.examCode?{id:s.id,userId:s.userId,score:s.score,submittedAt:s.submittedAt||null}:studentSubmission(s,legacyKeys?.[s.id]?{...s,mcqKeys:legacyKeys[s.id].mcq,tfKeys:legacyKeys[s.id].tf,saKeys:legacyKeys[s.id].sa}:null))],
    live_exams:Object.fromEntries(liveRows.filter(row=>row&&visibleToUser(row.examCode)).map(s=>[s.sessionKey,s])),status:Object.fromEntries(Object.entries(status||{}).filter(([k])=>userNames.has(k)).map(([k,s])=>[k.toLowerCase(),{state:s?.state==='online'&&Number.isFinite(s.lastChanged)&&Date.now()-s.lastChanged>=0&&Date.now()-s.lastChanged<90000?'online':'offline',lastChanged:s?.lastChanged||0}])),serverTime:Date.now()};
}
export async function dispatch(path,body,identity,env,store,signupIp='unknown'){
  if(path==='/documents/page'||path==='/documents/download'){
    // A hint selects one database row, never the identity or privileges to grant.
    const account=async()=>{
      if(typeof body.readerId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(body.readerId)){
        const row=await store.get('accounts/'+body.readerId);
        if(row?.uid===identity.uid&&String(row.id)===body.readerId)return row;
      }
      // Older readers and imported accounts may not have a matching index.
      return uidUser(await store.get('accounts'),identity.uid);
    };
    const [reader,media]=await Promise.all([account(),store.get('catalog/media')]);
    requireValue(reader?.uid&&reader.uid===identity.uid,'Hãy đăng nhập lại.',401);
    assertApproved(reader);
    return readDocument(path,body,reader,store,media);
  }
  let accounts=await store.get('accounts')||{};
  let user=uidUser(accounts,identity.uid);
  const verified=verifiedMaster(identity,env);
  if(verified&&user&&(!admin(user)||!user.email)&&['/session','/bootstrap','/snapshot'].includes(path)){
    accounts=await store.transaction('accounts',old=>{
      const prior=uidUser(old,identity.uid);
      requireValue(prior&&(!prior.email||designated(prior,env)),'Gmail quản trị không khớp với tài khoản.',403);
      old[prior.id]={...prior,email:identity.email,role:'admin',status:'approved'};
      return old;
    });
    user=uidUser(accounts,identity.uid);
  }
  if(path==='/session'||path==='/bootstrap') {
    if(!user){
      if(env.SIGNUP_LIMITER&&!verified){
        const quota=await env.SIGNUP_LIMITER.limit({key:signupIp});
        requireValue(quota.success,'Có nhiều lượt đăng ký từ mạng này. Vui lòng thử sau một phút.',429);
      }
      const candidate=Date.now()*100+crypto.getRandomValues(new Uint8Array(1))[0]%100;
      const fullName=text(identity.name||'Học viên',100,true);
      accounts=await store.transaction('accounts',old=>{
        old=old||{};
        if(uidUser(old,identity.uid))return old;
        // The transaction can retry with a newer roster. Reserve the ID against
        // that exact snapshot, including legacy records keyed by another name.
        const ids=new Set(),names=new Set();
        for(const row of Object.values(old)){
          ids.add(String(row.id));
          names.add(String(row.username||'').toLowerCase());
        }
        let newId=candidate;
        while(Object.hasOwn(old,newId)||ids.has(String(newId))||names.has('hv_'+newId))newId++;
        requireValue(Number.isSafeInteger(newId),'Chưa thể tạo hồ sơ. Vui lòng thử lại.',503);
        const p={id:newId,uid:identity.uid,username:'hv_'+newId,email:identity.email,fullName,role:verified?'admin':'student',status:'approved',classId:'',classIds:[],avatar:'',bio:'',createdAt:new Date().toLocaleDateString('vi-VN')};
        return {...old,[newId]:p};
      });
      user=uidUser(accounts,identity.uid);
    }
    if(path==='/bootstrap'&&user.status==='approved'){
      const result=await snapshot(store,user,body.active===true,accounts,env,identity);
      return body.delta===true?snapshotDelta(result):result;
    }
    return {profile:profileFor(user,env,identity)};
  }
  requireValue(user,'Hãy đăng nhập lại.',401);assertApproved(user);
  if(path==='/snapshot'){
    const result=await snapshot(store,user,body.active===true,accounts,env,identity);
    return body.delta===true?snapshotDelta(result,body.revisions):result;
  }
  if(path.startsWith('/free/'))return freeAction(path,body,user,store,validateExam);
  if(freeMember(user)&&['/signals','/signals/ack','/live','/drive/my-access'].includes(path))throw new HttpError(403,'Bạn chưa được thêm vào lớp.');
  if(path.startsWith('/drive/'))return driveAction(path,body,user,identity,env,store);
  if(path==='/documents/publish'||path==='/exam/word/save'){
    requireAdmin(user);
    const ticket=await backupTicket(body,path==='/documents/publish'?'pdf':'docx',user,store);
    const result=await (path==='/documents/publish'?documents(path,body,user,store,validateCatalog):saveWord(body,user,store,validateExam));
    if(ticket)try{await activateBackup(ticket,store);result.backupQueued=true;}
    catch{result.backupQueued=false;}
    return result;
  }
  if(path.startsWith('/documents/'))return documents(path,body,user,store,validateCatalog);
  if(path.startsWith('/social/')){
    if(freeMember(user)){
      if(path==='/social/unread')return {roomIds:[]};
      if(path==='/social/list')return {peers:[],rooms:[],friends:[]};
      throw new HttpError(403,'Bạn chưa được thêm vào lớp.');
    }
    return social(path,body,user,accounts,store);
  }
  if(path==='/comments/list'||path==='/comments/add'){
    const mediaId=id(String(body.mediaId));
    const media=list(await store.get('catalog/media')).find(m=>String(m.id)===mediaId);
    requireValue(media&&media.type==='drive_video'&&canAccess(user,media),'Bạn không có quyền xem video này.',403);
    const location=`comments/${mediaId}`;
    let comments;
    if(path==='/comments/add'){
      const content=text(body.content,2000,true).trim();requireValue(content.length>0);
      const commentId=id(body.commentId);
      comments=await store.transaction(location,old=>{
        old=old||{};if(old[commentId]){requireValue(old[commentId].uid===user.uid,'Bình luận không hợp lệ.',403);return old;}
        const recent=Object.values(old).filter(c=>c.uid===user.uid).sort((a,b)=>b.createdAt-a.createdAt)[0];
        requireValue(!recent||Date.now()-recent.createdAt>=5000,'Bạn đợi vài giây rồi gửi tiếp nhé.',429);
        return {...old,[commentId]:{id:commentId,uid:user.uid,name:user.fullName||user.username,content,createdAt:Date.now(),teacher:admin(user)}};
      });
    }
    return {comments:Object.values(comments??await store.get(location)??{}).sort((a,b)=>b.createdAt-a.createdAt).map(({uid,...c})=>({...c,avatar:uidUser(accounts,uid)?.avatar||''}))};
  }
  if(path==='/profile'){
    const patch=profileChanges(body);await store.transaction('accounts',old=>{requireValue(old?.[user.id]?.uid===identity.uid,'Tài khoản đã thay đổi.',403);return {...old,[user.id]:{...old[user.id],...patch,studyLevel:Math.max(old[user.id].studyLevel||1,patch.studyLevel||1)}};});return {ok:true};
  }
  if(path==='/users'){
    requireAdmin(user);requireValue(Array.isArray(body.users)&&body.users.length<=3000);
    await store.transaction('accounts',old=>{
      const current=uidUser(old,identity.uid);requireAdmin(current);
      for(const proposed of body.users){
        const prior=old?.[proposed.id];requireValue(prior,'Không tạo tài khoản bằng mật khẩu cũ. Học viên cần đăng nhập Google trước.');
        if((prior.role==='admin'||proposed.role==='admin') && !(prior.uid===identity.uid&&prior.role===proposed.role&&prior.status===proposed.status))requireValue(owner(current,env,identity),'Chỉ chủ hệ thống quản lý giảng viên.',403);
        requireValue(proposed.uid===prior.uid,'Không được thay liên kết tài khoản bằng thao tác này.',403);
        requireValue(['student','admin'].includes(proposed.role)&&['approved','pending','suspended'].includes(proposed.status));
        if(prior.uid===env.OWNER_UID||designated(prior,env))requireValue(proposed.role==='admin'&&proposed.status==='approved','Không thể khóa chủ hệ thống.');
        const classIds=[...new Set(proposed.classIds||[proposed.classId].filter(Boolean))];requireValue(classIds.length<=100);classIds.forEach(id);
        old[prior.id]={...prior,...profileChanges(proposed),role:proposed.role,status:proposed.status,classIds,classId:classIds[0]||''};
      }
      return old;
    });return {ok:true};
  }
  if(path==='/users/link'){
    requireAdmin(user);const sourceId=Number(body.pendingId),targetId=Number(body.legacyId);
    await store.transaction('accounts',old=>{
      const current=uidUser(old,identity.uid);requireAdmin(current);
      const source=old?.[sourceId],target=old?.[targetId];
      requireValue(source?.uid&&(source.status==='pending'||freeMember(source))&&target&&!target.uid&&target.migrationRequired,'Liên kết tài khoản không hợp lệ.');
      if(target.role==='admin')requireValue(owner(current,env,identity),'Chỉ chủ hệ thống liên kết giảng viên.',403);
      old[targetId]={...target,uid:source.uid,email:source.email,migrationRequired:false,status:'approved'};delete old[sourceId];return old;
    });return {ok:true};
  }
  if(path==='/catalog'){
    requireAdmin(user);requireValue(['classes','sessions','media'].includes(body.kind));
    const rows=validateCatalog(body.kind,body.rows);
    const current=await store.request(`catalog/${body.kind}`);requireValue(body.etag===current.etag,'Dữ liệu đã được thay đổi. Hãy tải lại.',409);
    if(body.kind==='media'){
      guardCatalog(rows,current.value);
      await prepareVideos(rows,current.value,user,identity,env,store);
    }
    await store.put(`catalog/${body.kind}`,rows,current.etag);
    if(body.kind==='media')await discardRemoved(store,current.value,rows);
    return {ok:true};
  }
  if(path==='/catalog/read') {requireAdmin(user);requireValue(['classes','sessions','media'].includes(body.kind));return store.request(`catalog/${body.kind}`);}
  // Publication is shared by all teachers. Personal folding remains a separate preference.
  if(path==='/exam/publication'){
    requireAdmin(user);
    const code=id(body.code);
    requireValue(typeof body.studentHidden==='boolean');
    const updated=await store.transaction('exams/'+code,old=>{
      requireValue(old&&!old.archived,'Không tìm thấy đề.',404);
      requireValue((old.revision??null)===(body.revision??null),'Đề đã thay đổi. Tải lại và kiểm tra trước khi tiếp tục.',409);
      return {...old,studentHidden:body.studentHidden,revision:crypto.randomUUID(),updatedAt:new Date().toISOString()};
    });
    return {exam:updated};
  }
  if(path==='/exam/visibility'){
    requireAdmin(user);const code=id(body.code);requireValue(typeof body.hidden==='boolean');requireValue(await store.get('exams/'+code),'Không tìm thấy đề.',404);
    await store.put('examHidden/'+identity.uid+'/'+code,body.hidden?true:null);return {ok:true};
  }
  if(path==='/attempt/essay-grade'){
    requireAdmin(user);
    const attemptId=id(body.attemptId),code=id(body.examCode);
    const target=Object.values(accounts).find(a=>String(a.id)===String(body.userId));
    requireValue(target?.uid,'Không tìm thấy học viên.',404);
    const gradedAt=new Date().toISOString(),revision=crypto.randomUUID();
    const saved=await store.transaction('attempts/'+target.uid+'/'+attemptId,old=>{
      requireValue(old?.result&&old.uid===target.uid&&old.id===attemptId&&old.examCode===code&&old.result.userId===target.id,'Không tìm thấy lượt nộp.',404);
      const exam=old.examSnapshot,result=old.result;
      requireValue(exam.essayNumbers?.length&&!exam.practiceOnly,'Bài này không cần chấm tự luận.');
      requireValue(validEssayPoints(body.score,exam.essayMax),'Điểm tự luận không hợp lệ.');
      requireValue((body.revision??null)===(result.essayRevision??null),'Điểm vừa thay đổi. Hãy tải lại bảng điểm.',409);
      return {...old,result:{...result,...grade(result.answers||{},exam,body.score),
        essayRevision:revision,essayGradedAt:gradedAt,essayGradedBy:identity.uid}};
    });
    // Only the grading UI needs this revision to confirm a subsequent edit.
    return {result:{...studentSubmission(saved.result,saved.examSnapshot),essayRevision:saved.result.essayRevision}};
  }
  if(path==='/exam/regrade') {
    requireAdmin(user);const code=id(body.code),keys={mcqKeys:body.mcqKeys,tfKeys:body.tfKeys,saKeys:body.saKeys};validateKeys(keys);
    const shape=e=>JSON.stringify(['mcqKeys','tfKeys','saKeys'].map(k=>Object.keys(e[k]||{}).sort()));
    const revision=crypto.randomUUID(),at=new Date().toISOString();let graded=0,active=0,skipped=0;
    const root=await store.transaction('',data=>{
      requireAdmin(uidUser(data?.accounts,identity.uid));graded=0;active=0;skipped=0;
      const exam=data.exams?.[code];requireValue(exam,'Không tìm thấy đề.',404);
      requireValue(exam.revision===body.revision,'Đáp án đã thay đổi. Hãy đóng và mở lại bài trước khi sửa.',409);
      requireValue(shape(exam)===shape(keys),'Cấu trúc đề đã thay đổi; không thể chấm lại bằng bộ đáp án này.',409);
      data.regradeHistory??={};data.regradeHistory[revision]={code,at,by:identity.uid,previousRevision:exam.revision||null,previousKeys:{mcqKeys:exam.mcqKeys||{},tfKeys:exam.tfKeys||{},saKeys:exam.saKeys||{}},newKeys:keys};
      data.exams[code]={...exam,...keys,revision,updatedAt:at};
      const regrade=(result,e)=>({...result,...grade(result.answers||{mcq:{},tf:{},sa:{}},e,result.essayScore??null),previousScore:result.score??null,regradedAt:at,regradedBy:identity.uid,questionStructure:publicExam(e)});
      for(const attempts of Object.values(data.attempts||{}))for(const a of Object.values(attempts||{})){
        if(a.examCode!==code)continue;
        if(shape(a.examSnapshot)!==shape(keys)){skipped++;continue;}
        a.examSnapshot={...a.examSnapshot,...keys,revision,updatedAt:at};
        if(a.result){a.result=regrade(a.result,a.examSnapshot);graded++;}else active++;
      }
      for(const [sid,s] of Object.entries(data.legacySubmissions||{})){
        if(s.examCode!==code)continue;
        const old=data.legacyPrivateKeys?.[sid];
        if(!old||!s.answers||shape({mcqKeys:old.mcq,tfKeys:old.tf,saKeys:old.sa})!==shape(keys)){skipped++;continue;}
        const e={...exam,...keys,scoring:undefined,essayMax:undefined,essayNumbers:undefined,practiceOnly:!!s.practiceOnly};data.legacySubmissions[sid]=regrade(s,e);
        data.legacyPrivateKeys[sid]={mcq:keys.mcqKeys,tf:keys.tfKeys,sa:keys.saKeys};graded++;
      }
      data.regradeHistory[revision].counts={graded,active,skipped};return data;
    });
    return {exam:root.exams[code],graded,active,skipped};
  }
  if(path==='/exam/word/read')return readWord(body,user,store,accounts);
  if(path==='/exam/save') {
    requireAdmin(user);const e=validateExam(body.exam);const current=await store.get(`exams/${e.code}`);
    requireValue(!current?.wordId,'Hãy mở phần Nhập đề Word để chỉnh sửa.',409);
    requireValue(body.creating?!current:!!current,body.creating?'Mã đề đã tồn tại.':'Không tìm thấy đề.',409);
    if(current?.studentHidden&&e.studentHidden===undefined)e.studentHidden=true;
    if(current)requireValue(!current.archived&&body.revision===current.revision,'Đề đã được người khác chỉnh sửa. Hãy tải lại.',409);
    await store.transaction(`exams/${e.code}`,old=>{requireValue(!old?.archived&&(old?.revision||null)===(current?.revision||null),'Đề đã thay đổi.',409);return e;});return {exam:e};
  }
  if(path==='/exam/archive') {requireAdmin(user);id(body.code);await store.transaction(`exams/${body.code}`,e=>{requireValue(e,'Không tìm thấy đề.',404);return {...e,archived:true};});return {ok:true};}
  if(path==='/attempt/start'){
    const code=id(body.code),exam=body.free===true?await freeExam(store,code):await store.get(`exams/${code}`);requireValue(exam&&!exam.archived&&(admin(user)||!exam.studentHidden)&&(body.free===true||canAccess(user,exam,true)),'Không có quyền làm đề này.',403);
    validateKeys(exam);const now=Date.now(),deadline=deadlineMs(exam.deadline);
    const attemptId=id(body.attemptId),slot=`attempts/${identity.uid}/${attemptId}`;
    const attempt=await store.transaction(slot,old=>{
      if(old){requireValue(old.examCode===code&&old.examSnapshot?.scope===exam.scope&&(exam.scope!=='free'||exam.wordId===old.examSnapshot.wordId),'Lượt thi không khớp.',409);return abandoned(old,now)?cancelledAttempt(old,now):{...old,lastSeenAt:now,absentSince:null};}
      requireValue(!deadline||now<deadline,'Đề đã hết hạn.',403);
      const timer=exam.isUnlimited?null:now+exam.timeLimit*60000;
      return {id:attemptId,uid:identity.uid,userId:user.id,examCode:code,examSnapshot:exam,startedAt:now,lastSeenAt:now,expiresAt:deadline&&timer?Math.min(timer,deadline):(deadline||timer),draft:{mcq:{},tf:{},sa:{}},draftSavedAt:now};
    });
    if(attempt.cancelledAt)await clearCancelledLive(store,user,attempt);
    requireValue(!attempt.cancelledAt,cancelledMessage,409);
    return {attemptId,startedAt:attempt.startedAt,expiresAt:attempt.expiresAt,answers:attempt.draft||{},exam:await withPaper(store,attempt.examSnapshot,publicExam(attempt.examSnapshot)),result:attempt.result?studentSubmission(attempt.result,attempt.examSnapshot):null,serverTime:Date.now()};
  }
  if(path==='/attempt/presence'){
    const key='attempts/'+identity.uid+'/'+id(body.attemptId),now=Date.now();
    const a=await store.transaction(key,old=>{
      requireValue(old&&old.uid===identity.uid,'Không tìm thấy lượt thi.',404);
      if(old.result)return old;
      if(abandoned(old,now))return cancelledAttempt(old,now);
      return body.visible===true?{...old,lastSeenAt:now,absentSince:null}:{...old,absentSince:old.absentSince??now};
    });if(a.cancelledAt)await clearCancelledLive(store,user,a);
    return {cancelled:!!a.cancelledAt,serverTime:now};
  }
  if(path==='/attempt/draft'||path==='/attempt/submit'){
    const attemptId=id(body.attemptId),slot=`attempts/${identity.uid}/${attemptId}`,submit=path.endsWith('/submit'),now=Date.now();
    const a=await store.transaction(slot,async old=>{
      requireValue(old&&old.uid===identity.uid,'Không tìm thấy lượt thi.',404);
      requireValue(old.examSnapshot.scope==='free'?await freeActive(store,old.examSnapshot):canAccess(user,old.examSnapshot,true),'Không còn quyền làm đề này.',403);
      requireValue(!abandoned(old,now),cancelledMessage,409);
      if(old.result)return old; // Idempotent retry returns the first accepted result.
      const expired=old.expiresAt&&now>old.expiresAt;
      if(!submit)requireValue(!expired,'Đã hết giờ; hãy nộp bản nháp cuối cùng đã đồng bộ.',409);
      // Late submissions grade only the draft accepted before the server deadline.
      const answers=expired?(old.draft||{mcq:{},tf:{},sa:{}}):cleanAnswers(body.answers,old.examSnapshot);
      if(!submit)return {...old,draft:answers,draftSavedAt:now};
      const e=old.examSnapshot,result={...grade(answers,e),id:attemptId,attemptId,userId:user.id,username:user.username,fullName:user.fullName,classId:e.scope==='free'?'':user.classId||'',examCode:e.code,examTitle:e.title,rawDocsUrl:e.rawDocsUrl,embedUrl:e.embedUrl,practiceOnly:!!e.practiceOnly,startedAt:new Date(old.startedAt).toISOString(),submittedAt:new Date(now).toISOString(),examUpdatedAt:e.updatedAt,gradedBy:'server',lateSubmission:!!expired,questionStructure:publicExam(e)};
      return {...old,result,draft:answers};
    });
    const result = a.result ? studentSubmission(a.result, a.examSnapshot) : null;
    // A live board outage must not turn a committed grade into a failed submission.
    if (submit && result) {
      try { await publishAttempt(store,user,a); }
      catch { return {result,savedAt:a.draftSavedAt,livePending:true}; }
    }
    return {result,savedAt:a.draftSavedAt};
  }
  if(path==='/live/feed'){
    requireAdmin(user);const rows=await store.get('live');
    const result={live_exams:Object.fromEntries(Object.values(rows||{}).flatMap(x=>Object.values(x||{})).filter(Boolean).map(s=>[s.sessionKey,s]))};
    return {...(body.conditional===true?await conditionalResult(result,body.revision):result),serverTime:Date.now()};
  }
  if(path==='/live/view'){
    requireAdmin(user);const target=id(body.userId),code=id(body.examCode);
    const session=await store.get('live/'+target+'/'+code);requireValue(session,'Phiên theo dõi không còn tồn tại.',404);
    const account=Object.values(accounts).find(u=>String(u.id)===target);
    let attempt;
    if(account?.uid){
      const path='attempts/'+account.uid;
      if(session.attemptId)attempt=await store.get(path+'/'+id(session.attemptId));
      else attempt=Object.values(await store.get(path)||{}).find(a=>a.examCode===code&&a.startedAt===session.startedAt);
    }
    requireValue(attempt?.examCode===code&&(!session.attemptId||attempt.id===session.attemptId),'Không tìm thấy lượt làm bài tương ứng. Hãy tải lại danh sách live.',404);
    return {exam:await withPaper(store,attempt.examSnapshot,attempt.examSnapshot),serverTime:Date.now(),session:{...session,expiresAt:attempt.expiresAt??null,answers:attempt.result?.answers||attempt.draft||{},status:attempt.result?'submitted':session.status}};
  }
  if(path==='/live'){
    id(body.examCode);
    const mine=await store.get('attempts/'+identity.uid+'/'+id(body.attemptId));
    requireValue(mine&&mine.examCode===body.examCode,'Lượt thi không hợp lệ.',403);
    await publishAttempt(store,user,mine,body.data?.status);
    return {ok:true};
  }
  if(path==='/signals/ack'){
    const code=id(body.examCode);requireValue(Array.isArray(body.ids)&&body.ids.length<=20);
    await store.transaction('live/'+user.id+'/'+code+'/signals',old=>{old=old||{};for(const key of body.ids){id(key);if(old[key])old[key].receivedAt=old[key].receivedAt||Date.now();}return old;});return {ok:true};
  }
  if(path==='/signals'){
    const code=id(body.examCode);return {signals:await store.get(`live/${user.id}/${code}/signals`)||{}};
  }
  if(path==='/signal'){
    requireAdmin(user);const target=id(body.userId),code=id(body.examCode),s=await store.get(`live/${target}/${code}`);requireValue(s,'Lượt thi không còn hoạt động.',404);
    const signalId=body.signalId?id(body.signalId):crypto.randomUUID(),signal={senderName:user.fullName||user.username,kind:body.kind==='emote'?'emote':'banner',content:text(body.content,500,true),time:Date.now()};
    await store.transaction(`live/${target}/${code}/signals`,old=>old?.[signalId]?old:Object.fromEntries([...Object.entries(old||{}).sort((a,b)=>a[1].time-b[1].time).slice(-19),[signalId,signal]]));return {ok:true,signalId};
  }
  if(path==='/live/remove'){requireAdmin(user);id(body.userId);id(body.examCode);await store.put(`live/${body.userId}/${body.examCode}`,null);return {ok:true};}
  if(path==='/presence') {await store.put(`status/${user.username}`,{state:body.state==='offline'?'offline':'online',lastChanged:Date.now()});return {ok:true};}
  throw new HttpError(404,'Không tìm thấy thao tác.');
}

export function createHandler({identityVerifier=verifyIdentity,storeFactory=env=>new Store(env)}={}){
  return async function handle(request,env){
    const origin=request.headers.get('Origin'),allowed=(env.ALLOWED_ORIGINS||'').split(',');
    const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',...(allowed.includes(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'}:{})};
    if(['/free/read','/free/page','/free/preview','/documents/page'].includes(new URL(request.url).pathname)){
      headers['Content-Disposition']='inline';
      headers['Cache-Control']='private, no-store';
    }
    const reply=(v,status=200)=>new Response(JSON.stringify(v),{status,headers});
    try{
      requireValue(!origin||allowed.includes(origin),'Nguồn yêu cầu không được phép.',403);
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
      if(new URL(request.url).pathname==='/health')return reply({service:'BioBling',documentTags:true,freeTree:true,freeDocuments:true,freeLibrary:true,wordExams:true,essayGrading:true,customScoring:true,examPublication:true,documentReader:true,fastReader:true,driveSync:!!env.BIOBLING_DRIVE_EMAIL,driveFolders:true,folderPermissions:true,extraSuperAdmin:!!env.BIOBLING_SUPER_ADMIN_EMAIL,maintenance:env.RELEASE_ENABLED!=='true'});
      const url=new URL(request.url);
      if(request.method==='GET'&&(url.pathname==='/free/list'||url.pathname==='/free/preview')){
        requireValue(env.RELEASE_ENABLED==='true','Hệ thống đang bảo trì.',503);
        if(env.PUBLIC_LIMITER)requireValue((await env.PUBLIC_LIMITER.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'})).success,'Vui lòng thử lại sau một phút.',429);
        return reply(await browse(storeFactory(env),url.pathname==='/free/list'?null:id(url.searchParams.get('code'))));
      }
      requireValue(request.method==='POST','Phương thức không hợp lệ.',405);
      const token=request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      const path=new URL(request.url).pathname;
      if(path==='/free/claim'){
        requireValue(env.RELEASE_ENABLED==='true','Hệ thống đang bảo trì.',503);
        return reply(await claimRender(storeFactory(env),token));
      }
      if(path==='/drive/bridge'){
        requireValue(env.RELEASE_ENABLED==='true'&&token?.length===72,'Không có quyền kết nối.',403);
        const chunks=request.body?.getReader(),decoder=new TextDecoder();
        const maxBytes=request.headers.get('X-BioBling-Scan')==='3'?21000000:request.headers.get('X-BioBling-Scan')==='2'?1500000:8192;
        let bytes=0;
        let raw='';
        while(chunks){
          const {done,value}=await chunks.read();if(done)break;
          bytes+=value.byteLength;
          if(bytes>maxBytes){await chunks.cancel();throw new HttpError(413,'Yêu cầu quá lớn.');}
          raw+=decoder.decode(value,{stream:true});
        }
        raw+=decoder.decode();
        let body;try{body=JSON.parse(raw);}catch{throw new HttpError(400,'Dữ liệu không hợp lệ.');}
        requireValue(object(body));
        return reply(await driveBridge(body,token,env,storeFactory(env)));
      }
      const identity=await identityVerifier(token,env.FIREBASE_PROJECT);
      requireValue(env.RELEASE_ENABLED==='true'||identity.uid===env.OWNER_UID,'Hệ thống đang bảo trì.',503);
      if(env.API_RATE_LIMITER){const limit=await env.API_RATE_LIMITER.limit({key:identity.uid});requireValue(limit.success,'Bạn thao tác quá nhanh. Vui lòng thử lại sau một phút.',429);}
      const store=storeFactory(env);
      if(path==='/free/upload'||path==='/free/save'||path==='/documents/publish'||path==='/drive/part')requireAdmin(uidUser(await store.get('accounts'),identity.uid));
      const limit=path==='/free/upload'||path==='/free/save'?21000000:path==='/drive/part'?4250000:path==='/documents/publish'?10100000:path==='/exam/word/save'?2400000:400000;
      const reader=request.body?.getReader();let raw='',size=0;const decoder=new TextDecoder();
      if(reader)for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw new HttpError(413,'Dữ liệu quá lớn.');}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();
      let body;try{body=JSON.parse(raw);}catch{throw new HttpError(400,'Dữ liệu không hợp lệ.');}requireValue(object(body));
      const result=await dispatch(path,body,identity,env,store,request.headers.get('CF-Connecting-IP')||'unknown');
      if(env.BIOBLING_DRIVE_EMAIL&&(path==='/users'||path==='/users/link'||path==='/catalog'&&body.kind!=='sessions')){
        // Polling also performs a periodic full check if the change signal fails.
        await markDrive(store).catch(()=>{});
      }
      return reply(result);
    }catch(e){return reply({error:e instanceof HttpError?e.message:'Không thể xử lý yêu cầu. Vui lòng thử lại.'},e instanceof HttpError?e.status:500);}
  };
}
export default {
  fetch:createHandler(),
  // Configure the Worker cron as "* * * * *". Folder discovery runs daily. Keep the heartbeat for manual scans and upload cleanup.
  async scheduled(event,env){
    if(env.RELEASE_ENABLED!=='true')return;
    if(new Date(event.scheduledTime).getUTCMinutes()===20)await discardExpiredUploads(new Store(env),event.scheduledTime);
    if(!env.BIOBLING_DRIVE_EMAIL)return;
    const result=await syncFolders(new Store(env),sourceId);
    if(result)console.log('BioBling folder sync',JSON.stringify(result.ok?{
      added:result.added,videos:result.videos,documents:result.documents,newSessions:result.newSessions,ignored:result.ignored
    }:{ok:false}));
  }
};
