import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';

const source = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
function part(start,end) {
  const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a,start);
  return source.slice(a,b);
}
const library = [
  part('function safeWebUrl(','function safeAvatarUrl('),
  part('function setElText(','function getAssignedClassNames('),
  part('function getUserEnrolledClassIds(','function isUserInClass('),
  part('function canUserAccessMedia(','async function commitRtdbList('),
  part('function getUserAccessibleClasses(','function countExamsForClass('),
  part('function formatDeadline(','/* ================= KHO'),
  part('let currentVidClassFilter','// V6:'),
  part('function mediaClassSessionId(','function mediaSessionLabelForAdmin(')
].join('\n');
const video=(id,props={})=>({id,type:'drive_video',classIds:['c'],sessionId:'s',
  title:'Bài '+id,url:'https://example.invalid/'+id,...props});

function setup() {
  const {document}=parseHTML('<html><body>'+part('<section id="videos"','<!-- 4. TÀI LIỆU')+'</body></html>');
  const el=id=>document.getElementById(id), list=el('videoPlaylistContainer');
  const plays=[],reads=[];
  const drive={play:(item,url)=>plays.push({item,url}),exitVideo(){}};
  const ctx=vm.createContext({
    URL,document,AbortController,window:{BioDrive:drive},BioDrive:drive,
    BioBling:{call:(path,{mediaId})=>{reads.push(mediaId);return Promise.resolve({comments:[]});}},
    currentUser:{id:1,uid:'test',role:'student',classIds:['c']},
    classDatabase:[{id:'c',name:'Sinh học'},{id:'d',name:'Lớp khác'}],
    sessionDatabase:[{id:'s',classId:'c',title:'Buổi 1'},{id:'t',classId:'c',title:'Buổi 2'}]
  });
  vm.runInContext(library,ctx);
  const render=rows=>{ctx.mediaDatabase=structuredClone(rows);ctx.initVideosView();};
  return {ctx,el,list,plays,reads,render,pick:id=>ctx.window.loadDriveVideoPlayer(id),
    ids:()=>[...list.querySelectorAll('[data-video-id]')].map(n=>n.dataset.videoId)};
}

test('document deltas leave every video, filter, pending comment and selection intact',async()=>{
  const h=setup(),rows=Array.from({length:180},(_,i)=>video(String(i)));
  h.render(rows);h.pick('37');await new Promise(setImmediate);
  const original=[...h.list.children],tab=h.el('videoClassToolbar').firstElementChild;
  const session=h.el('videoSessionToolbar').firstElementChild;
  h.el('videoCommentText').value='Ghi chú riêng';
  for(let i=0;i<5;i++)h.render([...rows,{id:'doc',type:'drive_doc',title:'Tài liệu '+i}]);
  assert.equal(original.length,180);
  assert.ok(original.every((node,i)=>node===h.list.children[i]));
  assert.ok(tab.isConnected && session.isConnected);
  assert.equal(h.el('videoCommentText').value,'Ghi chú riêng');
  assert.equal(h.plays.at(-1).item.id,'37');
  assert.deepEqual(h.reads,['0','37']);
});

test('an existing playlist row uses only the latest URL, note and policy',()=>{
  const h=setup(),a=video('a'),b=video('b');
  h.render([a,b]);const old=h.ctx.window.loadDriveVideoPlayer,row=h.list.lastElementChild;
  const next={...b,url:'https://example.invalid/new',note:'Mới',driveKey:'source',driveWatermark:false};
  h.render([a,next]);assert.ok(row.isConnected);
  old('b');assert.equal(h.plays.at(-1).item.id,'a');
  h.pick(row.dataset.videoId);
  assert.equal(h.plays.at(-1).url,next.url);
  assert.equal(h.plays.at(-1).item.driveWatermark,false);
  assert.equal(h.el('currentVideoNote').textContent,next.note);
  h.render([a,{...next,driveWaiting:true,url:''}]);
  assert.equal(h.plays.at(-1).item.id,'b');assert.equal(h.plays.at(-1).url,'');
});

test('video edits and reorder update only changed rows; session names and local deadlines stay fresh',()=>{
  const h=setup(),a=video('a'),b=video('b',{sessionId:'t'}),c=video('c');
  h.render([a,b,c]);const [first,second,last]=h.list.children;
  const deadline='2031-12-11T02:17:00Z';
  h.render([c,{...b,title:'Mới <B>',deadline},a,video('d')]);
  assert.deepEqual(h.ids(),['c','b','a','d']);
  assert.ok(first.isConnected && last.isConnected && !second.isConnected);
  assert.equal(h.list.children[1].querySelector('b').textContent,'Mới <B>');
  const expected=new Date(deadline).toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'});
  assert.ok(h.list.children[1].textContent.includes(expected));
  h.ctx.sessionDatabase=[{id:'s',classId:'c',title:'Buổi mới'}];
  h.render([a,c]);
  assert.deepEqual(h.ids(),['a','c']);assert.equal(h.list.querySelector('span').textContent,'Buổi mới');
  assert.equal(h.el('currentVideoSessionBadge').textContent,'Buổi mới');
});

test('the active session, class and membership still exclude other videos and stale callbacks',()=>{
  const h=setup(),a=video('a'),b=video('b',{sessionId:'t'}),other=video('c',{classIds:['d']});
  h.render([a,b,other,video('e',{url:''})]);assert.deepEqual(h.ids(),['a','b']);
  const previous=h.ctx.window.loadDriveVideoPlayer;
  vm.runInContext("currentVidFilter='t';initVideosView()",h.ctx);
  assert.deepEqual(h.ids(),['b']);
  previous('a');h.pick('c');h.pick('a');
  assert.equal(h.plays.at(-1).item.id,'b');
  h.render([a,other]);
  assert.deepEqual(h.ids(),['a']);assert.equal(h.plays.at(-1).item.id,'a');
  const handler=h.ctx.window.loadDriveVideoPlayer,total=h.plays.length;
  h.ctx.currentUser.classIds=[];h.ctx.initVideosView();handler('a');
  assert.equal(h.plays.length,total);assert.deepEqual(h.ids(),[]);
  assert.equal(h.ctx.window.loadDriveVideoPlayer,null);assert.equal(h.el('currentVideoTitle').textContent,'');
});

test('mentor filters report current counts and rebuild safely after an empty class',()=>{
  const h=setup(),a=video('a'),b=video('b',{classIds:['all']});
  h.ctx.currentUser.role='admin';h.render([a,b]);assert.deepEqual(h.ids(),[]);
  h.ctx.selectVideoClassFilter('c');
  const counts=()=>[...h.el('videoClassToolbar').querySelectorAll('.chip-count')].map(n=>n.textContent);
  assert.deepEqual(counts(),['2 video','1 video']);
  h.ctx.selectVideoClassFilter('d');assert.deepEqual(h.ids(),['b']);
  h.render([a]);assert.deepEqual(h.ids(),[]);assert.deepEqual(counts(),['1 video','0 video']);
  h.render([b]);assert.deepEqual(h.ids(),['b']);assert.equal(h.list.childElementCount,1);
});
