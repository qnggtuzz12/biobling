import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler,dispatch} from '../src/worker.mjs';
import {firebaseVerificationKey} from '../src/firebase.mjs';

const learner={uid:'learner',email:'learner@example.test',name:'Learner'};
const approved={id:12,uid:'returning',username:'returning',fullName:'Returning',
  role:'student',status:'approved',classIds:['biology']};
const env={RELEASE_ENABLED:'true',OWNER_UID:'owner',ALLOWED_ORIGINS:'https://class.example.test'};
const profile=(id,uid)=>({...approved,id,uid,username:'hv_'+id});

function roster(accounts={}) {
  return {
    accounts,
    async get(path){return path==='accounts'?structuredClone(this.accounts):null;},
    async transaction(path,update){
      assert.equal(path,'accounts');
      const before=structuredClone(this.accounts);
      const proposed=await update(before);
      if(this.concurrentChange){
        this.accounts=this.concurrentChange(proposed);
        this.concurrentChange=null;
        this.accounts=await update(structuredClone(this.accounts));
      }else this.accounts=proposed;
      return structuredClone(this.accounts);
    }
  };
}

test('first Google login preserves concurrent and imported rows on registration retry',async()=>{
  const store=roster({12:approved});
  let concurrent;
  store.concurrentChange=proposed=>{
    const first=Object.values(proposed).find(row=>row.uid===learner.uid).id;
    concurrent={
      12:approved,[first]:profile(first,'joined'),
      old:{...profile(first+1,'legacy'),username:'legacy'},
      another:{...profile(13,'imported'),username:'HV_'+(first+2)}
    };
    return concurrent;
  };
  const {profile:p}=await dispatch('/bootstrap',{},learner,env,store);
  assert.equal(p.role,'student');assert.equal(p.status,'pending');
  assert.equal(p.id,concurrent.old.id+2);assert.equal(p.username,'hv_'+p.id);
  for(const [key,row] of Object.entries(concurrent))assert.deepEqual(store.accounts[key],row);
  assert.equal(Object.keys(store.accounts).length,5);
  assert.deepEqual((await dispatch('/session',{},learner,env,store)).profile,p);
});

test('two sign-ins by the same new user retain one existing profile, including approval',async()=>{
  const store=roster();
  store.concurrentChange=()=>({12:{...approved,uid:learner.uid}});
  const result=await dispatch('/session',{},learner,env,store);
  assert.deepEqual(Object.keys(store.accounts),['12']);
  assert.equal(result.profile.id,12);
  assert.equal(result.profile.status,'approved');
});

test('a first-time or returning login receives only the appropriate bootstrap data',async()=>{
  const store=roster({12:approved});
  for(const identity of [learner,{uid:approved.uid}]){
    const handler=createHandler({identityVerifier:async()=>identity,storeFactory:()=>store});
    const response=await handler(new Request('https://api.example.test/bootstrap',{
      method:'POST',headers:{Origin:env.ALLOWED_ORIGINS},body:'{}'
    }),env);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const body=await response.json();
    assert.equal(body.profile.uid,identity.uid);
    if(identity===learner)assert.deepEqual(Object.keys(body),['profile']);
    else assert.deepEqual(body.users.map(u=>u.id),[12]);
  }
});

test('login key service failures are temporary, not a forced logout or a database read',async()=>{
  let reads=0;
  const handler=createHandler({
    identityVerifier:()=>firebaseVerificationKey('fixture',async()=>{throw Error('Offline');}),
    storeFactory:()=>{reads++;return roster();}
  });
  const res=await handler(new Request('https://api.example.test/bootstrap',{method:'POST',body:'{}'}),env);
  assert.equal(res.status,503);assert.equal(reads,0);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.doesNotMatch((await res.json()).error,/Offline/);
});

test('Workers fetch accepts the key request and refuses redirects without reading their body',async()=>{
  let calls=0,reads=0,redirect;
  const fetcher=async(url,options)=>{
    calls++;
    // Node also accepts redirect: 'error', which the Workers runtime rejects.
    redirect=new Request(url,options).redirect;
    const response=Response.redirect('https://other.example.test/keys',302);
    response.json=async()=>{reads++;throw Error('Redirect body must not be trusted');};
    return response;
  };
  await assert.rejects(firebaseVerificationKey('fixture',fetcher),{status:503});
  assert.equal(redirect,'manual');assert.equal(calls,1);assert.equal(reads,0);
});

test('Google public keys respect age and cache policy, then fail closed until recovery',async t=>{
  const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['verify','sign']);
  const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'classroom',use:'sig'};
  let now=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>now);
  const sources=[
    ()=>Response.json({keys:[jwk]},{headers:{'Cache-Control':'public, max-age=60, must-revalidate',Age:'58'}}),
    ()=>Response.json({keys:[]}),
    ()=>Response.json({keys:[jwk]},{headers:{'Cache-Control':'no-store, max-age=600'}}),
    ()=>Response.json({keys:[jwk]},{headers:{'Cache-Control':'no-cache'}}),
    ()=>Response.json({keys:[jwk]},{headers:{'Cache-Control':'max-age=0'}})
  ];
  const fetcher=async(url,opts)=>{
    assert.equal(new URL(url).origin,'https://www.googleapis.com');
    assert.equal(opts.redirect,'manual');assert.equal(opts.signal.aborted,false);
    return sources[calls++]();
  };
  const read=()=>firebaseVerificationKey(jwk.kid,fetcher);
  const key=await read();
  assert.deepEqual(key.usages,['verify']);assert.equal(key.extractable,false);
  now+=1999;assert.equal(await read(),key);assert.equal(calls,1);
  now+=1;
  await assert.rejects(read(),{status:503});assert.equal(calls,2);
  assert.ok(await read());assert.ok(await read());assert.ok(await read());
  assert.equal(calls,5);
});

test('privileged roster writes use the latest role record on a transaction retry',async()=>{
  const admin={...approved,uid:'mentor',role:'admin',email:'mentor@example.test'};
  const actor={uid:admin.uid,email:admin.email,email_verified:true,firebase:{sign_in_provider:'google.com'}};
  const config={...env,BIOBLING_SUPER_ADMIN_EMAIL:admin.email};
  const student=profile(13,'another');
  const pending={...profile(14,'waiting'),status:'pending'};
  const legacy={...profile(15,''),role:'admin',migrationRequired:true};
  const initial={12:admin,13:student,14:pending,15:legacy};
  const latest={...initial,12:{...admin,email:'updated@example.test'}};
  for(const [path,body] of [
    ['/users',{users:[{...student,role:'admin'}]}],
    ['/users/link',{pendingId:14,legacyId:15}]
  ]){
    const store=roster(initial);
    store.concurrentChange=()=>latest;
    await assert.rejects(dispatch(path,body,actor,config,store),{status:403});
    assert.deepEqual(store.accounts,latest);
  }
});
