import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
import {parseHTML} from 'linkedom';
const source=readFileSync(new URL('../../social-client.js',import.meta.url),'utf8');
const user={id:2,fullName:'Alice',role:'student',classIds:['a']};
const directory={peers:[{id:3,name:'Bob',role:'student',classIds:['a'],studyLevel:3,bio:'Sinh học',vipTheme:'royal'}],friends:[],rooms:[{id:'a',title:'Nhóm A',group:true,members:['2','3'],createdBy:'2'},{id:'b',title:'Nhóm B',group:true,members:['2','3']}]};
const message=(id,content=id)=>({id,content,author:'3',name:'Bob',time:1700000000000});
function harness(){
 const {document}=parseHTML('<html><head></head><body><div id="account_settings"></div></body></html>');
 document.hidden=false;
 const calls=[],events={},timers=new Map(),intervals=new Map();let timerId=0;
 const c={document,currentUser:{...user},innerWidth:1000,innerHeight:800,crypto:{randomUUID},safeStorage:{getItem:()=>null,setItem(){}},TARGET_EXAM_DATE_KEY:'exam',safeAvatarUrl:()=>'',escapeHTML:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),requestAnimationFrame:cb=>cb(),addEventListener:(n,cb)=>events[n]=cb,setTimeout:(cb,delay)=>{timers.set(++timerId,{cb,delay});return timerId;},clearTimeout:id=>timers.delete(id),setInterval:(cb,delay)=>{intervals.set(delay,cb);},BioBling:{call:(path,body)=>new Promise((resolve,reject)=>calls.push({path,body,resolve,reject,done:false}))}};
 c.AbortController=AbortController;c.window=c;vm.createContext(c);vm.runInContext(source,c);events.DOMContentLoaded();
 const el=id=>document.getElementById(id),next=(path,room)=>{const r=calls.find(r=>!r.done&&r.path===path&&(!room||r.body?.roomId===room));assert.ok(r,`pending ${path} ${room||''}`);r.done=true;return r;};
 const resolve=async(path,result,room)=>{next(path,room).resolve(result);await tick();};
 const select=id=>document.querySelector(`[data-room="${id}"]`).onclick();
 const submit=content=>{el('communityInput').value=content;el('communityForm').onsubmit({preventDefault(){}});};
 return {c,document,calls,events,timers,intervals,el,next,resolve,select,submit,async open(){el('communityLaunch').onclick();await resolve('/social/list',structuredClone(directory));}};
}
test('room switches load independently, show cached messages immediately, and reject late responses',async()=>{
 const h=harness();await h.open();h.select('a');h.select('b');
 await h.resolve('/social/messages',{messages:[message('a1')]},'a');assert.ok(!h.el('communityMessages').textContent.includes('a1'));
 await h.resolve('/social/messages',{messages:[message('b1')]},'b');assert.match(h.el('communityMessages').textContent,/b1/);
 h.el('communityInput').value='draft B';h.select('a');assert.match(h.el('communityMessages').textContent,/a1/);
 await h.resolve('/social/messages',{messages:[message('a1')]},'a');h.select('b');assert.equal(h.el('communityInput').value,'draft B');
});
test('message reconciliation preserves old nodes and does not rebuild the entire conversation',async()=>{
 const h=harness();await h.open();h.select('a');await h.resolve('/social/messages',{messages:[message('m1')]},'a');
 const first=h.document.querySelector('[data-message="m1"]');h.el('communityReload').onclick();
 await h.resolve('/social/messages',{messages:[message('m1'),message('m2')]},'a');assert.equal(h.document.querySelector('[data-message="m1"]'),first);
 assert.equal(h.document.querySelectorAll('[data-message]').length,2);
});
test('send displays immediately, uses acknowledgement without refetch, and preserves the next draft',async()=>{
 const h=harness();await h.open();h.select('a');await h.resolve('/social/messages',{messages:[]},'a');
 h.el('communityReload').onclick();const stale=h.next('/social/messages','a');
 const reads=h.calls.filter(c=>c.path==='/social/messages').length;
 h.submit('hello');assert.match(h.el('communityMessages').textContent,/Đang gửi/);assert.equal(h.el('communityInput').value,'');
 h.el('communityInput').value='next draft';const sent=h.next('/social/send');sent.resolve({messages:[{...message(sent.body.messageId,'hello'),author:'2'}]});await tick();
 assert.equal(h.el('communityInput').value,'next draft');assert.equal(h.calls.filter(c=>c.path==='/social/messages').length,reads);
 stale.resolve({messages:[]});await tick();assert.match(h.el('communityMessages').textContent,/hello/);assert.doesNotMatch(h.el('communityMessages').textContent,/Đang gửi/);
});
test('failed send is retryable with the same ID, without duplicate messages',async()=>{
 const h=harness();await h.open();h.select('a');await h.resolve('/social/messages',{messages:[]},'a');h.submit('retry me');
 const failed=h.next('/social/send');failed.reject(Error('Mất mạng'));await tick();
 assert.match(h.el('communityMessages').textContent,/Chưa gửi được/);h.document.querySelector('.community-retry').onclick();
 const retry=h.next('/social/send');assert.equal(retry.body.messageId,failed.body.messageId);retry.resolve({messages:[{...message(retry.body.messageId,'retry me'),author:'2'}]});await tick();
 assert.equal(h.document.querySelectorAll('[data-message]').length,1);assert.equal(h.document.querySelector('.community-retry'),null);
});
test('group members use the same profile trigger as class members and show level',async()=>{
 const h=harness();await h.open();h.select('a');h.el('communityMembersToggle').onclick();
 assert.equal(h.el('communityMembers').hidden,false);assert.match(h.el('communityMembersList').textContent,/Bob/);assert.match(h.el('communityMembersList').textContent,/Level 3/);
 assert.ok(h.el('communityMembersList').querySelector('button[data-member-profile="3"]'));
 h.el('communityMembersClose').onclick();assert.equal(h.el('communityMembers').hidden,true);
});
test('changing account clears all cached conversations and ignores old network responses',async()=>{
 const h=harness();await h.open();h.select('a');const stale=h.next('/social/messages','a');
 h.c.currentUser={id:99,fullName:'Other'};h.el('communityLaunch').onclick();
 stale.resolve({messages:[message('private-old')]});await tick();assert.doesNotMatch(h.el('communityMessages').textContent,/private-old/);
 assert.equal(h.el('communityInput').value,'');assert.equal(h.document.querySelectorAll('[data-room]').length,0);
});
test('active polling is separate from directory refresh and stops when chat closes',async()=>{
 const h=harness();await h.open();await tick();assert.ok([...h.timers.values()].some(t=>t.delay===2500));assert.ok(h.intervals.has(30000));
 h.el('communityClose').onclick();assert.equal(h.timers.size,0);
});
