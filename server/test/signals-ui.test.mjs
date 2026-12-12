import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('    const pendingLiveSignals'),html.indexOf('    async function clearFinishedLiveSessions'));

function harness(){
  const sends=[],notices=[],errors=[],input={value:'Hello'},status={};
  const context={
    requireAdmin:()=>true,currentUser:{uid:'teacher',role:'admin'},spectatingSessionKey:'2_BIO_1',
    rtdb:{ref:path=>({push:value=>new Promise((resolve,reject)=>sends.push({path,value,resolve,reject}))})},
    showToast:x=>notices.push(x),safeAlert:x=>errors.push(x),setElText:(id,text)=>status[id]=text,
    document:{getElementById:id=>id==='inpSpectatorSignalText'?input:null,querySelectorAll:()=>[],querySelector:()=>null}
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  const submit=()=>context.handleSpectatorSignalSubmit({preventDefault(){}});
  return {context,sends,notices,errors,input,status,submit};
}

test('signal sender waits for acknowledgement, reports failures and keeps the typed message',async()=>{
  const {submit,sends,notices,errors,input,status}=harness();
  const pending=submit();
  assert.match(status.liveSignalStatus,/Đang gửi/);
  await submit();
  assert.equal(sends.length,1);
  assert.equal(notices.length,0);
  sends[0].reject(Error('Network failed'));
  await pending;
  assert.equal(notices.length,0);
  assert.equal(errors.length,1);
  assert.equal(input.value,'Hello');
  assert.equal(status.liveSignalStatus,'');
  const success=submit();
  sends[1].resolve({ok:true});
  await success;
  assert.equal(input.value,'');
  assert.equal(notices.length,1);
});

test('a pending emote is scoped to one student and a delayed response preserves new text',async()=>{
  const {context,sends,submit,input,status}=harness();
  const text=submit();
  input.value='New message';
  const fire=key=>context.sendMentorSignalToTarget(key,'🔥','emote');
  const first=fire('2_BIO_1'),duplicate=fire('2_BIO_1'),second=fire('3_BIO_1');
  assert.equal(sends.length,3);
  assert.match(status.liveSignalStatus,/🔥/);
  sends.forEach(x=>x.resolve({ok:true}));
  await Promise.all([text,first,duplicate,second]);
  assert.equal(input.value,'New message');
  assert.equal(status.liveSignalStatus,'');
});

test('broadcast limits simultaneous requests and counts partial failures',async()=>{
  const {context,sends,status,notices}=harness();
  context.liveExamsDataMap=Array.from({length:7},(_,i)=>({sessionKey:i+'_BIO',status:'active'}));
  const result=context.broadcastSignalToAllActive('Hello');
  assert.equal(sends.length,4);
  sends[0].reject(Error('offline'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(status.liveSignalStatus,/1\/7/);
  assert.equal(sends.length,5);
  sends.slice(1).forEach(x=>x.resolve({ok:true}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sends.length,7);
  sends.slice(5).forEach(x=>x.resolve({ok:true}));
  assert.equal(await result,false);
  assert.match(notices[0],/6\/7/);
  assert.equal(status.liveSignalStatus,'');
});
