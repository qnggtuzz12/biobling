import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {dispatch} from '../src/worker.mjs';

const source=readFileSync(new URL('../../secure-client.js',import.meta.url),'utf8');
const epoch=Date.now();
const size=120,horizon=90000;
const users=Array.from({length:size},(_,i)=>({id:i+1,uid:'learner_'+i,username:'learner_'+i,status:'approved',role:'student',classId:'class1'}));

async function runCohort(code){
 let elapsed=0,timerId=0,writes=0,starts=0;
 const timers=new Map(),buckets=new Map(),status={};
 const accounts=Object.fromEntries(users.map(u=>[u.id,u]));
 const store={
  async get(path){
   if(path==='accounts')return accounts;
   if(path==='status')return status;
   if(path==='catalog')return {classes:[{id:'class1',name:'Test Class'}],sessions:[],media:[]};
   return null;
  },
  async put(path,value){assert.match(path,/^status\/learner_/);writes++;status[path.slice(7)]=value;return value;}
 };
 const clients=users.map((user,i)=>{
  let observer;
  // Deterministic, different pseudorandom sequence for each browser.
  let value=(Math.imul(0x9e3779b9,i+1))>>>0;
  const math=Object.create(Math);math.random=()=>((value=(Math.imul(1664525,value)+1013904223)>>>0)/2**32);
  const auth={currentUser:{uid:user.uid,getIdTokenResult:async()=>({token:'local',claims:{auth_time:Math.floor(epoch/1000)}})},
   setPersistence:async()=>{},onAuthStateChanged:cb=>{observer=cb;}};
  const firebase={auth:()=>auth};firebase.auth.Auth={Persistence:{LOCAL:'local'}};
  const context={firebase,Math:math,AbortController,document:{hidden:false,addEventListener(){}},
   Date:class extends Date{static now(){return epoch+elapsed;}},
   BIOBLING_API_URL:'https://biobling-api.biobling-secure-api.workers.dev',
   setTimeout(cb,delay){timers.set(++timerId,{at:elapsed+delay,cb});return timerId;},
   clearTimeout(id){timers.delete(id);},
   async fetch(url,opts){
    const path=new URL(url).pathname;
    if(path==='/bootstrap')starts++;
    if(path==='/snapshot'){const bucket=Math.floor(elapsed/1000);buckets.set(bucket,(buckets.get(bucket)||0)+1);}
    const result=await dispatch(path,JSON.parse(opts.body),{uid:user.uid},{},store);
    return {ok:true,json:async()=>JSON.parse(JSON.stringify(result))};
   }};
  context.window=context;vm.runInNewContext(code,context);
  const api=context.BioBling;api.init();
  return {api,open:()=>observer(auth.currentUser)};
 });
 await Promise.all(clients.map(c=>c.open()));
 while(true){
  const next=Math.min(...Array.from(timers.values(),t=>t.at));
  if(next>horizon)break;
  elapsed=next;
  const due=[...timers].filter(([,t])=>t.at===next);
  for(const [i] of due)timers.delete(i);
  await Promise.all(due.map(([,t])=>t.cb()));
 }
 assert.equal(starts,size);
 assert.ok(clients.every((c,i)=>c.api.profile.uid===users[i].uid));
 return {writes,peak:Math.max(...buckets.values()),polls:[...buckets.values()].reduce((a,b)=>a+b,0)};
}

test('120 concurrent classroom sessions spread periodic reads and reduce presence writes',async(t)=>{
 // Recreate fixed 15s cadence with a presence write on every successful poll.
 const prior=source.replace('active=duePresence(sentAt);\n      const result','active=!document.hidden;\n      const result')
   .replace('12000+Math.floor(Math.random()*6001)','15000').replace('&&(!recent||duePresence(now))','');
 const before=await runCohort(prior),after=await runCohort(source);
 assert.deepEqual(before,{writes:840,peak:120,polls:720});
 assert.ok(after.peak<=45);
 assert.ok(after.writes<=360);
 assert.ok(after.polls>=600&&after.polls<=750);
 t.diagnostic(JSON.stringify({sessions:size,simulatedSeconds:horizon/1000,before,after}));
});
