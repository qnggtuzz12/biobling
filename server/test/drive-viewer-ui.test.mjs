import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
const src=readFileSync(new URL('../../drive-client.js',import.meta.url),'utf8');
test('closing and switching a Drive viewer cancels outdated access checks and ignores their results',async()=>{
  const {document}=parseHTML('<button id="bbDriveSetup"></button><button id="bbVideoFull"></button><div id="driveVideoContainer"></div><div id="bbDocHelp"></div><iframe id="frame"></iframe>');
  const requests=[];
  const ctx={document,window:{},URL,AbortController,currentUser:{role:'student',email:'reader@example.com'},BioBling:{
    call:(path,data,options)=>new Promise(resolve=>requests.push({path,data,signal:options?.signal,resolve}))
  }};
  vm.runInNewContext(src,ctx);
  const api=ctx.window.BioDrive, help=document.getElementById('bbDocHelp'), frame=document.getElementById('frame');
  const url='https://drive.google.com/file/d/file123/view';
  api.accessHelp(help,'first',url,frame);
  api.accessHelp(help,'second',url,frame);
  assert.equal(requests[0].signal?.aborted,true);
  assert.equal(requests[1].signal?.aborted,false);
  requests[0].resolve({status:'problem'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(help.querySelector('[role=status]').textContent,/Đang kiểm tra quyền/);
  requests[1].resolve({status:'granted',scope:'folder'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(help.querySelector('[role=status]').textContent,/Đã có quyền thư mục/);
  api.accessHelp(help,'third',url,frame);api.clearHelp(help);
  assert.equal(requests[2].signal.aborted,true);assert.equal(help.hidden,true);
  requests[2].resolve({status:'granted'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(help.textContent,'');
});
