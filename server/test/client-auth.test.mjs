import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
const source=readFileSync(new URL('../../secure-client.js',import.meta.url),'utf8');
const MAX_AGE=30*86400*1000;
function harness(age=0,origin='https://biobling-api.biobling-secure-api.workers.dev'){
  let now=1805500000000,observer,timerId=0,popupCalls=0,signouts=0;
  const timers=new Map(),events={},persist=[],requests=[],requestBodies=[],errors=[],profiles=[];
  const user={uid:'student',getIdTokenResult:async()=>({token:'signed-token',claims:{auth_time:(1805500000000-age)/1000}})};
  const auth={currentUser:user,setPersistence:async mode=>{persist.push(mode);},onAuthStateChanged:cb=>{observer=cb;},signOut:async()=>{signouts++;auth.currentUser=null;await observer(null);},signInWithPopup:()=>{popupCalls++;return Promise.resolve({user});}};
  const firebase={auth:()=>auth};firebase.auth.Auth={Persistence:{LOCAL:'local',SESSION:'session'}};firebase.auth.GoogleAuthProvider=class {};
  const context=vm.createContext({AbortController,firebase,Date:class extends Date{static now(){return now;}},document:{hidden:false,addEventListener:(type,cb)=>{events[type]=cb;}},setTimeout:(cb,delay)=>{timers.set(++timerId,{cb,delay});return timerId;},clearTimeout:id=>timers.delete(id),fetch:async(url,options)=>{requests.push(url);requestBodies.push(JSON.parse(options.body));return {ok:true,json:async()=>({profile:{uid:'student',status:'approved'},users:[],serverTime:now-3600000})};}});
  context.Math=Object.create(Math);context.Math.random=()=>0.5;
  context.window=context;context.addEventListener=(type,cb)=>{events[type]=cb;};context.BIOBLING_API_URL=origin;vm.runInContext(source,context);
  const api=context.BioBling;api.onError=e=>errors.push(e);api.onProfile=p=>profiles.push(p);api.init();
  return {context,api,auth,user,persist,requests,requestBodies,errors,profiles,timers,events,document:context.document,observe:()=>observer(auth.currentUser),advance:ms=>{now+=ms;},get popupCalls(){return popupCalls;},get signouts(){return signouts;}};
}
test('persistent login is prepared once and popup opens in click call without awaiting storage',async()=>{
  const h=harness();await tick();assert.deepEqual(h.persist,['local']);
  const pending=h.api.login();assert.equal(h.popupCalls,1);await pending;assert.deepEqual(h.persist,['local']);
});
test('repeated clicks share one popup; cancellation can be retried and is explained in Vietnamese',async()=>{
  const h=harness();await tick();h.auth.currentUser=null;
  let reject;let calls=0;h.auth.signInWithPopup=()=>{calls++;return new Promise((_,r)=>{reject=r;});};
  const a=h.api.login(),b=h.api.login();assert.equal(calls,1);
  reject({code:'auth/popup-closed-by-user'});await Promise.all([assert.rejects(a),assert.rejects(b)]);
  const notice=h.api.loginError({code:'auth/popup-closed-by-user',message:'Firebase internal error'});
  assert.equal(notice.neutral,true);assert.match(notice.message,/chưa hoàn tất/);assert.ok(!notice.message.includes('Firebase'));
  h.auth.signInWithPopup=async()=>({user:h.user});assert.equal((await h.api.login()).user.uid,'student');
});
test('login help and the old host redirect point to the authorized production origin',()=>{
  const {api}=harness();
  const origin='https://biobling.id.vn';
  const readConfig=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
  const {redirects}=readConfig('../../vercel.json');
  // QR and hash links request "/" without a path segment.
  for(const path of ['/','/:path*']){
    const rule=redirects.find(r=>r.source===path);
    assert.deepEqual(rule.has,[{type:'host',value:'biobling.vercel.app'}]);
    assert.equal(rule.destination,origin+path);
  }
  assert.ok(readConfig('../wrangler.jsonc').vars.ALLOWED_ORIGINS.split(',').includes(origin));
  for(const code of ['auth/popup-blocked','auth/unauthorized-domain']){
    assert.ok(api.loginError({code}).message.includes(new URL(origin).hostname));
  }
});
test('restored 29-day session remains valid; reopening does not reset its age',async()=>{
  for(let reopen=0;reopen<2;reopen++){const h=harness(29*86400*1000);await h.observe();assert.equal(h.signouts,0);assert.equal(h.requests.length,1);assert.equal(h.api.profile.uid,'student');}
});
test('expired restored session signs out before data fetch and reports the 30-day limit',async()=>{
  const h=harness(MAX_AGE);await h.observe();assert.equal(h.signouts,1);assert.equal(h.requests.length,0);assert.equal(h.api.profile,null);assert.match(h.errors[0].message,/30 ngày/);
});
test('active session expires at its original deadline and signout clears timers',async()=>{
  const h=harness(MAX_AGE-1000);await h.observe();const deadline=[...h.timers.values()].find(t=>t.delay===1000);assert.ok(deadline);
  h.advance(1000);await deadline.cb();await tick();assert.equal(h.signouts,1);assert.equal(h.api.profile,null);assert.equal(h.timers.size,0);
});
test('tab wake-up rejects expired session before any new data request',async()=>{
  const h=harness(MAX_AGE-1000);await h.observe();const count=h.requests.length;h.advance(2000);await h.events.visibilitychange();await tick();assert.equal(h.signouts,1);assert.equal(h.requests.length,count);
});
test('manual logout clears the saved Firebase session and future polling',async()=>{
  const h=harness();await h.observe();await h.api.logout();assert.equal(h.auth.currentUser,null);assert.equal(h.signouts,1);assert.equal(h.timers.size,0);
});


test('visible tabs renew presence, hidden tabs do not; cached status expires even with local clock skew',async()=>{
 const h=harness();await h.observe();assert.equal(h.requestBodies[0].active,true);
 const status={state:'online',lastChanged:1805500000000-3600000};assert.equal(h.api.isOnline(status),true);
 h.advance(90000);assert.equal(h.api.isOnline(status),false);
 h.document.hidden=true;await h.api.refresh();assert.equal(h.requestBodies.at(-1).active,false);
 h.document.hidden=false;h.events.visibilitychange();await tick();assert.equal(h.requestBodies.at(-1).active,true);
 assert.equal(h.api.isOnline({state:'online'}),false);
});
test('submission captures answers at click time while pending work is awaited',async()=>{
 const h=harness();await h.observe();const answers={mcq:{1:'A'},tf:{},sa:{1:'0'}};
 const pending=h.api.submit('attempt',answers);answers.mcq[1]='B';answers.sa[1]='99';await pending;
 const i=h.requests.findIndex(url=>url.endsWith('/attempt/submit'));assert.ok(i>=0);assert.deepEqual(h.requestBodies[i].answers,{mcq:{1:'A'},tf:{},sa:{1:'0'}});
});

test('exam hide updates immediately, sends one write and does not reload the snapshot',async()=>{
 const h=harness();await h.observe();const seen=[];h.api.ref('hiddenExamCodes').on('value',s=>seen.push(JSON.parse(JSON.stringify(s.val()))));const before=h.requests.length;
 const write=h.api.setExamHidden('BIO_1',true);assert.deepEqual(seen.at(-1),['BIO_1']);await h.api.setExamHidden('BIO_1',true);await write;
 assert.equal(h.requests.length,before+1);assert.ok(h.requests.at(-1).endsWith('/exam/visibility'));
});
test('failed hide restores its previous state and allows a retry',async()=>{
 const h=harness();await h.observe();const seen=[];h.api.ref('hiddenExamCodes').on('value',s=>seen.push(JSON.parse(JSON.stringify(s.val()))));
 const original=h.context.fetch;h.context.fetch=async()=>{throw Error('Offline');};
 await assert.rejects(h.api.setExamHidden('BIO_1',true));assert.deepEqual(seen.at(-1),[]);
 h.context.fetch=original;await h.api.setExamHidden('BIO_1',true);assert.deepEqual(seen.at(-1),['BIO_1']);
});
test('a snapshot started before a hide cannot undo the confirmed change',async()=>{
 const h=harness();await h.observe();const seen=[];h.api.ref('hiddenExamCodes').on('value',s=>seen.push(JSON.parse(JSON.stringify(s.val()))));const original=h.context.fetch;let resolve;
 h.context.fetch=async(url,opts)=>url.endsWith('/snapshot')?new Promise(r=>{resolve=r;}):original(url,opts);
 const refresh=h.api.refresh();await tick();await h.api.setExamHidden('BIO_1',true);
 resolve({ok:true,json:async()=>({profile:{uid:'student',status:'approved'},users:[],hiddenExamCodes:[]})});await refresh;
 assert.deepEqual(seen.at(-1),['BIO_1']);
});

test('partial snapshots preserve unchanged sections and notify only changed listeners',async()=>{
 const h=harness();await h.observe();let result={delta:true,profile:{uid:'student',status:'approved'},users:[{id:1}],media:[{id:'a'}],revisions:{users:'u1',media:'m1'},serverTime:Date.now()};
 h.context.fetch=async()=>({ok:true,json:async()=>result});
 await h.api.refresh();let users=0,media=0;h.api.ref('users').on('value',()=>users++);h.api.ref('media').on('value',()=>media++);
 result={delta:true,media:[],revisions:{users:'u1',media:'m2'},serverTime:Date.now()};await h.api.refresh();
 assert.equal(users,1);assert.equal(media,2);assert.equal(h.api.profile.uid,'student');
 let data;h.api.ref('users').on('value',s=>data=s.val());assert.equal(data[0].id,1);
});

test('a mutation waits for a snapshot begun after its write instead of reusing stale in-flight data',async()=>{
 const h=harness();await h.observe();let finishOld,finishNew,reads=0;
 h.context.fetch=async url=>url.endsWith('/snapshot')?new Promise(resolve=>{reads++;if(reads===1)finishOld=resolve;else finishNew=resolve;}):{ok:true,json:async()=>({ok:true})};
 const old=h.api.refresh();await tick();let done=false;const write=h.api.mutate('/profile',{bio:'new'}).then(()=>done=true);await tick();assert.equal(reads,1);assert.equal(done,false);
 finishOld({ok:true,json:async()=>({profile:{uid:'student',status:'approved',bio:'old'}})});await old;await tick();assert.equal(reads,2);assert.equal(done,false);
 finishNew({ok:true,json:async()=>({profile:{uid:'student',status:'approved',bio:'new'}})});await write;assert.equal(h.api.profile.bio,'new');
});

test('a stalled read times out and a subsequent refresh can recover',async()=>{
 const h=harness();await h.observe();const original=h.context.fetch;
 h.context.fetch=async(_,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('Aborted'))));
 const waiting=h.api.refresh();await tick();const timeout=[...h.timers.values()].find(t=>t.delay===20000);assert.ok(timeout);timeout.cb();await waiting;
 assert.match(h.errors.at(-1).message,/Kết nối chậm/);h.context.fetch=original;await h.api.refresh();assert.equal(h.api.profile.uid,'student');
});

test('changing authentication abandons old refreshes without blocking the new account',async()=>{
 const h=harness();await h.observe();const original=h.context.fetch;let stale;
 h.context.fetch=async url=>url.endsWith('/snapshot')?new Promise(resolve=>{stale=resolve;}):{ok:true,json:async()=>({profile:{uid:'other',status:'approved'}})};
 const old=h.api.refresh();await tick();h.auth.currentUser={uid:'other',getIdTokenResult:h.user.getIdTokenResult};await h.observe();assert.equal(h.api.profile.uid,'other');
 h.context.fetch=async()=>({ok:true,json:async()=>({profile:{uid:'other',status:'approved',bio:'fresh'}})});await h.api.refresh();assert.equal(h.api.profile.bio,'fresh');
 stale({ok:true,json:async()=>({profile:{uid:'student',status:'approved'}})});await old;assert.equal(h.api.profile.uid,'other');assert.equal(h.api.profile.bio,'fresh');
});

test('waking the tab during bootstrap shares the same request instead of downloading twice',async()=>{
 const h=harness();let finish,calls=0;h.context.fetch=async()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
 const boot=h.observe();await tick();const refresh=h.api.refresh();h.events.visibilitychange();await tick();assert.equal(calls,1);
 finish({ok:true,json:async()=>({profile:{uid:'student',status:'approved'}})});await Promise.all([boot,refresh]);assert.equal(calls,1);
});

test('a slow draft and dashboard refresh do not block a manual submission receipt',async()=>{
  const h=harness();await h.observe();
  const original=h.context.fetch,saved=[];let release,refresh,received;
  h.api.onDraftSaved=id=>saved.push(id);
  h.context.fetch=async(url,opts)=>{
    if(url.endsWith('/attempt/draft'))await new Promise(r=>{release=r;});
    if(url.endsWith('/snapshot'))await new Promise(r=>{refresh=r;});
    if(url.endsWith('/attempt/submit'))return {ok:true,json:async()=>({result:JSON.parse(opts.body)})};
    return original(url,opts);
  };
  h.api.queueDraft('one',{mcq:{1:'A'}},true);await tick();
  const submit=h.api.submit('one',{mcq:{1:'B'}}).then(r=>{received=r;});await tick();
  assert.equal(received?.answers.mcq[1],'B');
  release();refresh();await submit;await tick();
  assert.deepEqual(saved,[]);
});
test('at timeout only the latest queued draft is flushed before submit',async()=>{
  const h=harness();await h.observe();
  h.api.queueDraft('one',{sa:{1:'1'}},true);
  h.api.queueDraft('one',{sa:{1:'12'}},true);
  await h.api.submit('one',{},true);
  const paths=h.requests.map(u=>new URL(u).pathname);
  assert.deepEqual(paths.filter(p=>p.startsWith('/attempt/')),['/attempt/draft','/attempt/submit']);
  assert.equal(h.requestBodies[paths.indexOf('/attempt/draft')].answers.sa[1],'12');
});

test('logout clears data immediately and completes even when presence stalls',async()=>{
  const h=harness();await h.observe();
  let users;h.api.ref('users').on('value',s=>{users=s.val();});
  h.context.fetch=async(url,options)=>new Promise((_,reject)=>{
    options.signal.addEventListener('abort',()=>reject(Error('Aborted')));
  });
  const first=h.api.logout();assert.equal(first,h.api.logout());
  assert.equal(h.api.profile,null);assert.equal(users,null);
  await tick();
  const timeout=[...h.timers.values()].find(t=>t.delay===650);
  assert.ok(timeout);timeout.cb();await first;await tick();
  assert.equal(h.signouts,1);assert.equal(h.timers.size,0);
});
test('denied snapshot drops cached classes before a failing account recheck',async()=>{
  const h=harness();await h.observe();let rows;
  h.api.ref('classes').on('value',s=>{rows=s.val();});
  h.context.fetch=async()=>({ok:true,json:async()=>({delta:true,classes:[{id:'c1'}],revisions:{classes:'r1'}})});
  await h.api.refresh();assert.equal(rows.length,1);
  let last;
  h.context.fetch=async url=>{
    if(url.endsWith('/snapshot'))return {status:403,ok:false,json:async()=>{throw Error('No JSON')}};
    last=rows;throw Error('Offline');
  };
  await h.api.refresh();
  assert.equal(last,null);assert.equal(h.api.profile,null);
  let request;
  h.context.fetch=async(url,opts)=>{
    if(url.endsWith('/snapshot'))request=JSON.parse(opts.body);
    return {ok:true,json:async()=>({profile:{uid:'student',status:'approved'},classes:[{id:'c2'}]})};
  };
  await h.api.refresh();assert.deepEqual(request.revisions,{});assert.equal(rows[0].id,'c2');
});
test('API calls keep their initial destination, reject redirects and omit browser credentials',async()=>{
  const h=harness();await h.observe();let seen;
  h.context.BIOBLING_API_URL='https://other.example.workers.dev';
  h.context.fetch=async(url,opts)=>{seen={url,opts};return {ok:true,json:async()=>({})};};
  await h.api.call('/session');
  assert.equal(seen.url,'https://biobling-api.biobling-secure-api.workers.dev/session');
  assert.equal(seen.opts.redirect,'error');assert.equal(seen.opts.credentials,'omit');
  assert.equal(seen.opts.referrerPolicy,'no-referrer');assert.equal(seen.opts.cache,'no-store');
});
test('a profile for another account cannot populate the current workspace',async()=>{
  const h=harness();await h.observe();let rows;
  h.api.ref('media').on('value',s=>{rows=s.val();});
  h.context.fetch=async()=>({ok:true,json:async()=>({profile:{uid:'other',status:'approved'},media:[{id:'other'}]})});
  await h.api.refresh();assert.equal(h.api.profile,null);assert.equal(rows,null);
  await h.observe();assert.equal(h.api.profile,null);assert.equal(rows,null);
});

test('an interrupted initial load recovers when the connection returns without another sign-in',async()=>{
 const h=harness();const normal=h.context.fetch;let attempts=0;
 h.context.navigator={onLine:false};
 h.context.fetch=async(url,opts)=>{attempts++;throw Error('Offline');};
 await h.observe();
 assert.equal(h.api.profile,null);assert.equal(attempts,1);
 const poll=[...h.timers.values()].find(t=>t.delay===15000);assert.ok(poll);
 await poll.cb();assert.equal(attempts,1);
 h.context.navigator.onLine=true;h.context.fetch=normal;
 await Promise.all([h.events.online(),h.events.visibilitychange()]);
 assert.equal(h.api.profile.uid,'student');
 assert.deepEqual(h.requests.map(url=>new URL(url).pathname),['/bootstrap']);
 assert.equal(h.popupCalls,0);
});
test('the visible tab retries an unsuccessful bootstrap even without an online event',async()=>{
 const h=harness();const normal=h.context.fetch;
 h.context.fetch=async()=>{throw Error('Temporary outage');};
 await h.observe();
 assert.equal(h.api.profile,null);
 const poll=[...h.timers.values()].find(t=>t.delay===15000);assert.ok(poll);
 h.context.fetch=normal;await poll.cb();
 assert.equal(h.api.profile.uid,'student');
 assert.ok(h.requests[0].endsWith('/bootstrap'));
 assert.equal([...h.timers.values()].filter(t=>t.delay===15000).length,1);
});

test('normal reads keep working without renewing presence on every snapshot',async()=>{
 const h=harness();await h.observe();
 for(let i=0;i<6;i++){h.advance(15000);await h.api.refresh();}
 assert.deepEqual(h.requestBodies.map(body=>body.active),[true,false,false,true,false,false,true]);
});
test('a recent successful read replaces only the background poll, not a requested refresh',async()=>{
 const h=harness();await h.observe();
 const regular=[...h.timers.values()].find(t=>t.delay===15000);
 h.advance(13000);await h.api.refresh({after:true});
 const count=h.requests.length;h.advance(2000);await regular.cb();
 assert.equal(h.requests.length,count);
 await h.api.refresh({after:true});assert.equal(h.requests.length,count+1);
});
test('an unconfirmed presence update does not postpone the next retry',async()=>{
 const h=harness();await h.observe();h.advance(36000);
 const normal=h.context.fetch;let requested;
 h.context.fetch=async(_,options)=>{requested=JSON.parse(options.body).active;throw Error('Connection lost');};
 await h.api.refresh();assert.equal(requested,true);
 h.context.fetch=normal;await h.api.refresh();assert.equal(h.requestBodies.at(-1).active,true);
});


test('only an authenticated session triggers the login loader, and failure releases it',async()=>{
 const h=harness(),events=[];
 h.api.onSessionLoading=()=>events.push('loading');
 h.api.onReady=()=>events.push('ready');
 h.auth.currentUser=null;
 await h.observe();assert.deepEqual(events,['ready']);
 h.auth.currentUser=h.user;
 const regular=h.context.fetch;
 h.context.fetch=async()=>{throw Error('Temporary outage');};
 await h.observe();assert.deepEqual(events,['ready','loading','ready']);
 h.context.fetch=regular;
 await h.api.refresh();
 assert.equal(h.api.profile.uid,'student');
 assert.deepEqual(events,['ready','loading','ready','ready']);
});

test('the offline deadline clears the workspace without another token read',async()=>{
  const h=harness(MAX_AGE-1000);await h.observe();
  let rows,reads=0;
  h.api.ref('users').on('value',s=>{rows=s.val();});
  h.context.navigator={onLine:false};
  h.user.getIdTokenResult=async()=>{reads++;throw Error('Offline');};
  const deadline=[...h.timers.values()].find(t=>t.delay===1000);
  h.advance(1001);await deadline.cb();
  assert.equal(reads,0);assert.equal(rows,null);assert.equal(h.api.profile,null);
  assert.equal(h.signouts,1);assert.equal(h.timers.size,0);
});
test('restoring an expired page offline checks the deadline before polling',async()=>{
  for(const event of ['visibilitychange','pageshow']){
    const h=harness(MAX_AGE-4000);await h.observe();
    h.context.navigator={onLine:false};
    const before=h.requests.length;
    h.advance(5000);await h.events[event]({persisted:true});
    assert.equal(h.api.profile,null);assert.equal(h.requests.length,before);assert.equal(h.signouts,1);
  }
});
test('classroom responses must still be within the session deadline at delivery',async()=>{
  const h=harness(MAX_AGE-750);await h.observe();
  let deliver;
  h.context.fetch=async()=>({ok:true,json:()=>new Promise(resolve=>{deliver=resolve;})});
  const request=h.api.call('/documents/page');await tick();
  h.advance(1000);deliver({page:1});
  await assert.rejects(request,e=>e.status===401);
  assert.equal(h.api.profile,null);assert.equal(h.signouts,1);
});
test('a failed sign-out stays locally locked until deliberate login, even after wake',async()=>{
  const h=harness();await h.observe();
  h.auth.signOut=async()=>{throw Error('Storage unavailable');};
  await assert.rejects(h.api.logout());
  const before=h.requests.length;
  await h.events.online();await h.events.visibilitychange();await h.observe();
  assert.equal(h.api.profile,null);assert.equal(h.timers.size,0);
  await assert.rejects(h.api.call('/session'));
  assert.equal(h.requests.length,before);
  await h.api.login();
  assert.equal(h.api.profile.uid,'student');assert.equal(h.popupCalls,1);
});
test('changing roles resets old data and waits for a complete newly authorized snapshot',async()=>{
  const h=harness();
  const initial={uid:'student',id:7,status:'approved',role:'admin'};
  const next={...initial,role:'student'};
  let boot=0,finishOld,oldSignal,finishBoot;
  h.context.fetch=async(url,opts)=>{
    const reply=value=>({ok:true,json:async()=>value});
    if(url.endsWith('/bootstrap')){
      assert.equal(JSON.parse(opts.body).revisions,undefined);
      if(++boot===1)return reply({profile:initial,media:[{id:'a'}],users:[{id:8}]});
      return new Promise(resolve=>{finishBoot=()=>resolve(reply({profile:next,media:[{id:'b'}]}));});
    }
    if(url.endsWith('/snapshot'))return reply({delta:true,profile:next});
    oldSignal=opts.signal;
    return new Promise(resolve=>{finishOld=()=>resolve(reply({page:1}));});
  };
  await h.observe();
  let media,users;
  h.api.ref('media').on('value',s=>{media=s.val();});
  h.api.ref('users').on('value',s=>{users=s.val();});
  assert.equal(media[0].id,'a');assert.equal(users[0].id,8);
  const old=h.api.call('/documents/page');await tick();
  const switching=h.api.refresh();await tick();
  assert.equal(oldSignal.aborted,true);assert.equal(media,null);assert.equal(users,null);
  finishBoot();await switching;
  assert.equal(h.api.profile.role,'student');assert.equal(media[0].id,'b');assert.equal(users,null);
  finishOld();await assert.rejects(old,/Phiên đăng nhập/);
  assert.equal(boot,2);
});
test('changing only a display name or adding a class preserves the session',async()=>{
  const h=harness();await h.observe();
  let reads=0;
  h.context.fetch=async url=>{
    assert.ok(url.endsWith('/snapshot'));reads++;
    return {ok:true,json:async()=>({delta:true,profile:{uid:'student',status:'approved',fullName:'Student',classIds:['A','B']}})};
  };
  await h.api.refresh();
  assert.equal(reads,1);assert.equal(h.api.profile.fullName,'Student');assert.equal(h.signouts,0);
});
test('an incomplete API configuration stops before a Firebase token is read',async()=>{
  const h=harness(0,'');let reads=0;
  h.user.getIdTokenResult=async()=>{reads++;};
  await h.observe();
  assert.equal(h.api.profile,null);assert.equal(reads,0);assert.equal(h.requests.length,0);
  assert.match(h.errors.at(-1).message,/Cấu hình/);
});

test('a local expiry releases the loading screen even when Firebase sign-out fails',async()=>{
  const h=harness(MAX_AGE);
  let ready=0;h.api.onReady=()=>{ready++;};
  h.auth.signOut=async()=>{throw Error('Storage unavailable');};
  await h.observe();
  assert.equal(h.api.profile,null);assert.equal(h.requests.length,0);
  assert.equal(ready,1);assert.match(h.errors.at(-1).message,/Chưa xác nhận/);
  await h.events.online();assert.equal(h.requests.length,0);
});
test('an account update clears the previous workspace even if the new bootstrap is offline',async()=>{
  const h=harness();
  const original={uid:'student',id:7,status:'approved',role:'admin',superAdmin:true};
  const current={...original,superAdmin:false};
  let n=0,online=false;
  h.context.fetch=async url=>{
    if(url.endsWith('/snapshot'))return {ok:true,json:async()=>({delta:true,profile:current})};
    if(++n===1)return {ok:true,json:async()=>({profile:original,media:[{id:'a'}]})};
    if(!online)throw Error('Offline');
    return {ok:true,json:async()=>({profile:current,media:[{id:'b'}]})};
  };
  await h.observe();let rows;
  h.api.ref('media').on('value',s=>{rows=s.val();});
  assert.equal(rows[0].id,'a');await h.api.refresh();
  assert.equal(rows,null);assert.equal(h.api.profile,null);
  online=true;await h.events.online();
  assert.equal(rows[0].id,'b');assert.equal(h.api.profile.superAdmin,false);
});
test('a late token lookup cannot arm a timer after the workspace has been closed',async()=>{
  const h=harness();await h.observe();
  let finish;
  h.user.getIdTokenResult=()=>new Promise(resolve=>{finish=resolve;});
  const previous=h.api.call('/session');await tick();
  h.auth.currentUser=null;await h.observe();
  const count=h.requests.length;
  finish({token:'local',claims:{auth_time:1805500000}});
  await assert.rejects(previous,/Phiên đăng nhập/);
  assert.equal(h.requests.length,count);assert.equal(h.timers.size,0);
});

test('temporary identity verification failure keeps the Google session and retries bootstrap',async()=>{
  const h=harness();const original=h.context.fetch;
  h.context.fetch=async()=>({status:503,ok:false,json:async()=>({error:'Chưa xác minh được phiên đăng nhập.'})});
  await h.observe();
  assert.equal(h.signouts,0);assert.equal(h.api.profile,null);assert.equal(h.errors.at(-1).status,503);
  h.context.fetch=original;
  await h.api.refresh();
  assert.equal(h.api.profile.uid,h.user.uid);assert.equal(h.signouts,0);
  assert.deepEqual(h.requests.map(url=>new URL(url).pathname),['/bootstrap']);
});

// Exercise the actual login and registration handlers together with the auth
// observer: a client-only test cannot see a loader opened by the page itself.
async function popupScene(){
  const h=harness(),popups=[],toasts=[];
  const {parseHTML}=await import('linkedom');
  const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
  const {document}=parseHTML(html);
  h.context.document=document;
  h.context.showToast=message=>toasts.push(message);
  const dialog=document.getElementById('sessionLoadingScreen');
  const retry=document.getElementById('sessionLoadingRetry');
  const notice=document.getElementById('authNoticeBox');
  const buttons=[...document.querySelectorAll('.auth-google-button')];
  dialog.open=true;
  dialog.showModal=()=>{assert.equal(dialog.open,false);dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  for(const [start,end] of [
    ['    function showAuthNotice(', '    function safeConfirm('],
    ['    let loginUiBusy=', '    function handleLogout('],
    ["      const sessionLoading=document.getElementById(", '      BioBling.init();checkAuthSession();']
  ]){
    const from=html.indexOf(start),to=html.indexOf(end,from);
    assert.ok(from>=0&&to>from);
    vm.runInContext(html.slice(from,to),h.context);
  }
  h.auth.currentUser=null;
  h.auth.signInWithPopup=()=>new Promise((resolve,reject)=>popups.push({resolve,reject}));
  await h.observe();
  return {...h,popups,toasts,dialog,retry,notice,buttons,
    timer:delay=>[...h.timers.values()].find(t=>t.delay===delay),
    submit:(register=false)=>h.context[register?'handleRegister':'handleLogin']({preventDefault(){}})
  };
}
test('Google chooser never starts the classroom loader or timeout, even during a long wait',async()=>{
  const h=await popupScene();
  const pending=h.submit();
  await h.submit(true);
  assert.equal(h.popups.length,1);
  assert.ok(h.buttons.every(b=>b.disabled&&b.getAttribute('aria-busy')==='true'));
  h.advance(60000);
  await h.events.visibilitychange();
  assert.equal(h.dialog.open,false);
  assert.equal(h.timer(12000),undefined);assert.equal(h.timer(20000),undefined);
  assert.equal(h.requests.length,0);assert.equal(h.notice.style.display,'none');
  assert.equal(h.retry.hidden,true);
  const normal=h.context.fetch;
  let finish;
  h.context.fetch=(...args)=>new Promise(resolve=>{finish=()=>resolve(normal(...args));});
  h.auth.currentUser=h.user;
  const bootstrap=h.observe();
  h.popups[0].resolve({user:h.user});await pending;await tick();
  assert.equal(h.dialog.open,true);assert.ok(h.timer(12000));assert.ok(h.timer(20000));
  assert.equal(h.retry.hidden,true);
  h.timer(12000).cb();assert.equal(h.retry.hidden,false);
  finish();await bootstrap;
  assert.equal(h.requests.length,1);assert.equal(h.api.profile.uid,'student');
  assert.equal(h.dialog.open,false);assert.ok(h.retry.hidden);
  assert.equal(h.timer(12000),undefined);assert.equal(h.timer(20000),undefined);
});
test('cancel, blocked popup and retry keep the registration and login buttons usable',async()=>{
  const h=await popupScene();
  const labels=h.buttons.map(b=>b.innerHTML);
  for(const [i,code] of ['auth/popup-closed-by-user','auth/popup-blocked'].entries()){
    const pending=h.submit(i===0);
    assert.equal(h.dialog.open,false);assert.equal(h.notice.style.display,'none');
    h.popups[i].reject({code});await pending;
    assert.ok(h.buttons.every(b=>!b.disabled&&!b.hasAttribute('aria-busy')));
    assert.deepEqual(h.buttons.map(b=>b.innerHTML),labels);
    assert.equal(h.notice.getAttribute('role'),i?'alert':'status');
    assert.equal(h.toasts.length,i);
    assert.equal(h.dialog.open,false);assert.equal(h.requests.length,0);
  }
  const retry=h.submit(true);
  h.auth.currentUser=h.user;
  h.popups[2].resolve({user:h.user});
  await Promise.all([retry,h.observe()]);
  assert.equal(h.api.profile.uid,h.user.uid);assert.equal(h.requests.length,1);
  assert.equal(h.dialog.open,false);assert.equal(h.notice.style.display,'none');
});
test('a late popup dismissal cannot overwrite a new session or start a second refresh',async()=>{
  const h=await popupScene(),pending=h.submit();
  h.auth.currentUser=h.user;await h.observe();
  h.popups[0].reject({code:'auth/popup-closed-by-user'});await pending;
  assert.equal(h.api.profile.uid,'student');assert.equal(h.requests.length,1);
  assert.equal(h.dialog.open,false);assert.equal(h.notice.style.display,'none');
  assert.equal(h.toasts.length,0);
});
test('same-account sign-in retries a failed bootstrap even without another Firebase auth event',async()=>{
  const h=await popupScene();
  const normal=h.context.fetch;
  h.context.fetch=async()=>{throw Error('Offline');};
  h.auth.currentUser=h.user;await h.observe();
  assert.equal(h.api.profile,null);assert.equal(h.dialog.open,false);
  const pending=h.submit();
  assert.equal(h.dialog.open,false);assert.equal(h.timer(12000),undefined);
  h.context.fetch=normal;h.popups[0].resolve({user:h.user});await pending;
  assert.equal(h.api.profile.uid,'student');assert.equal(h.requests.length,1);
  assert.equal(h.dialog.open,false);
});
test('only a stalled authenticated request times out and releases the classroom loader',async()=>{
  const h=await popupScene();
  const pending=h.submit();
  assert.equal(h.timer(20000),undefined);
  h.context.fetch=(_,options)=>new Promise((_,reject)=>{
    options.signal.addEventListener('abort',()=>reject(Error('Aborted')));
  });
  h.auth.currentUser=h.user;
  const bootstrap=h.observe();
  h.popups[0].resolve({user:h.user});await pending;await tick();
  assert.equal(h.dialog.open,true);
  h.timer(20000).cb();await bootstrap;
  assert.equal(h.dialog.open,false);assert.equal(h.retry.hidden,true);
  assert.match(h.errors.at(-1).message,/Kết nối chậm/);
  assert.ok(h.buttons.every(b=>!b.disabled));
  assert.equal(h.auth.currentUser,h.user);
});
