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
 return {c,document,calls,events,timers,intervals,el,next,resolve,select,submit,async open(data=directory){el('communityLaunch').onclick();await resolve('/social/list',structuredClone(data));}};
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

test('unchanged chat polls preserve the message DOM and send the last content revision',async()=>{
 const h=harness();await h.open();h.select('a');await h.resolve('/social/messages',{messages:[message('m1')],avatars:{},revision:'v1'},'a');
 const first=h.document.querySelector('[data-message="m1"]');
 h.el('communityReload').onclick();const poll=h.next('/social/messages','a');assert.equal(poll.body.revision,'v1');assert.equal(poll.body.conditional,true);
 poll.resolve({unchanged:true,revision:'v1'});await tick();assert.equal(h.document.querySelector('[data-message="m1"]'),first);assert.equal(h.document.querySelectorAll('[data-message]').length,1);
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
test('profile friendship action sends once and shows the outgoing pending state',async()=>{
 const h=harness();await h.open();assert.equal((await h.c.BioBlingSocial.relationship('3')).kind,'none');
 const first=h.c.BioBlingSocial.act('3'),second=h.c.BioBlingSocial.act('3');assert.equal(first,second);await tick();
 const send=h.next('/social/friend');assert.equal(send.body.accept,false);send.resolve({ok:true});await tick();
 await h.resolve('/social/list',{...directory,friends:[{members:['2','3'],from:'2',accepted:false}]});
 assert.equal((await first).kind,'sent');assert.equal((await h.c.BioBlingSocial.relationship('3')).disabled,true);
 assert.equal(h.calls.filter(c=>c.path==='/social/friend').length,1);
});
test('profile can accept an incoming invitation and open an existing direct conversation',async()=>{
 const h=harness();const incoming={...directory,friends:[{members:['2','3'],from:'3',accepted:false}]};await h.open(incoming);
 assert.equal((await h.c.BioBlingSocial.relationship('3')).kind,'incoming');const action=h.c.BioBlingSocial.act('3');await tick();
 const accept=h.next('/social/friend');assert.equal(accept.body.accept,true);accept.resolve({ok:true});await tick();
 const accepted={...incoming,friends:[{members:['2','3'],from:'3',accepted:true}],rooms:[...directory.rooms,{id:'dm',title:'Bob · Alice',members:['2','3'],group:false}]};
 await h.resolve('/social/list',accepted);assert.equal((await action).kind,'friend');
 assert.equal((await h.c.BioBlingSocial.act('3')).kind,'chat');assert.equal(h.el('communityTitle').textContent,'Bob · Alice');assert.equal(h.calls.filter(c=>c.path==='/social/create').length,0);
});
test('self and unavailable profiles cannot issue a friendship request',async()=>{
 const h=harness();await h.open();assert.equal((await h.c.BioBlingSocial.act('2')).kind,'self');assert.equal((await h.c.BioBlingSocial.act('999')).kind,'unavailable');assert.equal(h.calls.filter(c=>c.path==='/social/friend').length,0);
});
test('profile card renders action states and hides friendship for the current user',async()=>{
 const h=harness();await h.open();h.c.userDatabase=directory.peers;h.c.BIOBLING_THEMES={emerald:{card:'#123',dark:'#123'},royal:{card:'#456',dark:'#456'}};h.c.showToast=()=>{};
 const create=h.document.createElement.bind(h.document);
 h.document.createElement=tag=>{const node=create(tag);if(tag==='dialog'){node.showModal=()=>{node.open=true;};node.close=()=>{node.open=false;node.dispatchEvent(new h.document.defaultView.Event('close'));};}return node;};
 vm.runInContext(readFileSync(new URL('../../member-profile.js',import.meta.url),'utf8'),h.c);
 const trigger=create('button');trigger.dataset.memberProfile='3';h.document.body.append(trigger);trigger.click();await tick();
 const actions=h.document.querySelector('.member-profile-actions');assert.equal(actions.hidden,false);assert.equal(actions.querySelector('button').textContent,'Kết bạn');
 h.document.querySelector('.member-profile-banner button').click();trigger.dataset.memberProfile='2';trigger.click();await tick();assert.equal(actions.hidden,true);
});
test('launcher badge works while chat is closed and does not fetch conversation histories',async()=>{
 const h=harness();h.intervals.get(1000)();await h.resolve('/social/unread',{roomIds:['b']});
 assert.equal(h.el('communityLaunch').dataset.unread,'true');assert.match(h.el('communityLaunch').getAttribute('aria-label'),/chưa đọc/);
 assert.equal(h.calls.filter(c=>c.path==='/social/messages').length,0);
 h.intervals.get(8000)();await h.resolve('/social/unread',{roomIds:[]});assert.equal(h.el('communityLaunch').dataset.unread,'false');
 h.document.hidden=true;h.intervals.get(8000)();assert.equal(h.calls.filter(c=>c.path==='/social/unread').length,2);
});
test('reading the active room keeps the badge for unread messages in another room',async()=>{
 const h=harness();await h.open();const box=h.el('communityMessages');Object.assign(box,{scrollHeight:300,clientHeight:100,scrollTop:200});
 h.select('a');await h.resolve('/social/messages',{messages:[message('one')]},'a');
 const read=h.next('/social/read','a');assert.equal(read.body.seen[0].id,'one');read.resolve({ok:true});await tick();
 await h.resolve('/social/unread',{roomIds:['b']});assert.equal(h.el('communityLaunch').dataset.unread,'true');
 assert.equal(h.document.querySelector('[data-room="b"]').dataset.unread,'true');assert.equal(h.document.querySelector('[data-room="a"]').dataset.unread,'false');
});
