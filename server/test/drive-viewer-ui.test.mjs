import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
function clock(){
 const timers=new Map();
 return {setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},
   tick(ms){for(const [fn,delay] of [...timers])if(delay===ms){timers.delete(fn);fn();}},timers};
}
const src=readFileSync(new URL('../../drive-client.js',import.meta.url),'utf8');
test('closing and switching a Drive viewer cancels outdated access checks and ignores their results',async()=>{
  const {document}=parseHTML('<button id="bbDriveSetup"></button><button id="bbVideoFull"></button><div id="driveVideoContainer"></div><div id="bbDocHelp"></div><iframe id="frame"></iframe>');
  const requests=[];
  const ctx={...clock(),document,window:{},URL,AbortController,currentUser:{role:'student',email:'reader@example.com'},BioBling:{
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


function videoHarness(){
 const {document}=parseHTML('<button id="bbDriveSetup"></button><button id="bbVideoFull"></button><div id="driveVideoContainer"></div><div id="bbVideoHelp" hidden></div><a id="btnOpenExternalVideo"></a>');
 const requests=[];let time=1000;
 const by=id=>document.getElementById(id);
 const ctx={...clock(),document,window:{},URL,AbortController,currentUser:{role:'student',email:'reader@example.com',fullName:'Test Student'},
  Date:class extends Date{static now(){return time;}},
  convertToDrivePreviewUrl:value=>value.replace('/view','/preview'),
  BioBling:{call:(path,data,options)=>new Promise(resolve=>requests.push({path,data,signal:options?.signal,resolve}))}};
 vm.runInNewContext(src,ctx);
 const item={id:'demo',title:'Video',type:'drive_video'},url='https://drive.google.com/file/d/sample/view';
 const api=ctx.window.BioDrive;
 return {api,item,url,requests,by,ctx,frame:()=>by('driveVideoContainer').querySelector('iframe'),advance:ms=>{time+=ms;}};
}
test('catalog updates reuse the playing frame and the Drive permission check',async()=>{
 const h=videoHarness(),help=h.by('bbVideoHelp');
 h.api.play(h.item,h.url);
 const frame=h.frame();
 for(let i=0;i<10;i++)h.api.play({...h.item,title:'Video mới'},h.url);
 assert.equal(h.frame(),frame);
 assert.equal(frame.title,'Video mới');
 assert.equal(h.requests.length,1);assert.equal(h.requests[0].signal.aborted,false);
 h.requests[0].resolve({status:'granted'});await new Promise(setImmediate);
 const retry=help.querySelector('button');assert.match(help.textContent,/Đã được cấp quyền tệp/);
 h.api.play(h.item,h.url);assert.equal(help.querySelector('button'),retry);
 h.advance(45000);h.api.play(h.item,h.url);assert.equal(h.requests.length,2);
 assert.equal(h.frame(),frame);
});

test('switching video sources clears outdated checks and restores the correct viewer settings',async()=>{
 const h=videoHarness(),help=h.by('bbVideoHelp');
 h.api.play(h.item,h.url);const first=h.frame();
 h.api.play({...h.item,id:'managed',driveKey:'a'},h.url);
 const managed=h.frame();
 assert.notEqual(first,managed);
 assert.equal(h.requests[0].signal.aborted,true);
 assert.equal(managed.getAttribute('sandbox'),'allow-scripts allow-same-origin allow-presentation');
 assert.ok(h.by('driveVideoContainer').querySelector('.bb-video-mark'));
 h.requests[0].resolve({status:'problem'});await new Promise(setImmediate);
 assert.match(help.textContent,/Nếu Google báo/);
 h.api.play({...h.item,id:'other'},h.url);
 assert.notEqual(h.frame(),managed);assert.equal(h.frame().getAttribute('sandbox'),null);
 assert.equal(h.by('driveVideoContainer').querySelector('.bb-video-mark'),null);
 h.api.exitVideo();
 assert.equal(h.requests[1].signal.aborted,true);
 assert.equal(help.hidden,true);
});

test('manual permission recheck still works and waiting videos keep their placeholder',async()=>{
 const h=videoHarness(),help=h.by('bbVideoHelp');
 h.api.play(h.item,h.url);
 h.requests[0].resolve({status:'pending'});await new Promise(setImmediate);
 help.querySelector('button').click();
 assert.equal(h.requests[1].data.retry,true);
 h.api.play(h.item,h.url);assert.equal(h.requests.length,2);
 h.api.play({...h.item,driveKey:'pending',driveWaiting:true},'');
 const panel=h.by('driveVideoContainer'),placeholder=panel.firstElementChild;
 assert.equal(h.requests[1].signal.aborted,true);
 assert.equal(h.by('bbVideoFull').hidden,true);
 h.api.play({...h.item,driveKey:'pending',driveWaiting:true},'');
 assert.equal(panel.firstElementChild,placeholder);
 assert.equal(panel.querySelector('iframe'),null);
});

test('a stalled Drive access check unlocks retry and never overwrites the newer result',async()=>{
 const h=videoHarness(),help=h.by('bbVideoHelp'),frame=h.ctx.document.createElement('iframe');
 h.by('driveVideoContainer').append(frame);
 h.api.accessHelp(help,'a',h.url,frame);
 const retry=help.querySelector('button');
 h.ctx.tick(20000);await new Promise(setImmediate);
 assert.equal(h.requests[0].signal.aborted,true);assert.equal(retry.disabled,false);
 assert.match(help.querySelector('[role=status]').textContent,/Chưa kiểm tra/);
 retry.click();assert.equal(h.requests[1].data.retry,true);
 h.requests[1].resolve({status:'granted',scope:'folder'});await new Promise(setImmediate);
 h.requests[0].resolve({status:'problem'});await new Promise(setImmediate);
 assert.match(help.querySelector('[role=status]').textContent,/Đã có quyền thư mục/);
 assert.equal(h.ctx.timers.size,0);
 retry.click();h.api.clearHelp(help);
 assert.equal(h.ctx.timers.size,0);assert.equal(h.requests[2].signal.aborted,true);
});
