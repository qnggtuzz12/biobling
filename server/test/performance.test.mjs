import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
const root=new URL('../../',import.meta.url);
const source=readFileSync(new URL('index.html',root),'utf8');
test('presence heartbeat does not rebuild class list unless online states change',()=>{
 let callback,renders=0;const c={liveOnlineStatus:{},JSON,Object,rtdb:{ref:()=>({on:(_,cb)=>callback=cb})},document:{querySelector:()=>({id:'my_class'})},renderClassMembersView:()=>renders++,currentClassViewId:'a'};vm.createContext(c);
 const start=source.indexOf("    let onlineStateFingerprint=");const end=source.indexOf('// Lắng nghe kết quả',start);
 vm.runInContext(source.slice(start,end),c);
 callback({val:()=>({alice:{state:'online',lastChanged:1}})});
 callback({val:()=>({alice:{state:'online',lastChanged:2}})});assert.equal(renders,1);
 callback({val:()=>({alice:{state:'offline',lastChanged:3}})});assert.equal(renders,2);
 callback({val:()=>({})});assert.equal(renders,3);
});
test('production build retains exact script order and source while emitting versioned cacheable assets',()=>{
 execFileSync(process.execPath,['build-site.cjs'],{cwd:root});
 const html=readFileSync(new URL('dist/index.html',root),'utf8');
 const original=[...source.matchAll(/<script(?:\s+src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)];
 const built=[...html.matchAll(/<script(?:\s+src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)];
 // Instructor shortcuts are appended by the build after the original page scripts.
 const shortcuts=built.pop();
 assert.match(shortcuts[1],/^\/assets\/[0-9a-f]{20}\.js$/);
 const actions=readFileSync(new URL('dist'+shortcuts[1],root),'utf8');
 assert.equal(actions,readFileSync(new URL('media-shortcuts.js',root),'utf8'));
 new vm.Script(actions);
 assert.equal(built.length,original.length);
 for(let i=0;i<built.length;i++){
  const [,src,body]=built[i],old=original[i];
  if(src?.startsWith('/assets/')){
   const content=readFileSync(new URL('dist'+src,root),'utf8');
   assert.equal(content,old[1]?readFileSync(new URL(old[1],root),'utf8'):old[2]);new vm.Script(content);
  }else assert.equal(src||body,old[1]||old[2]);
 }
 for(const m of html.matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g))assert.ok(existsSync(new URL('dist'+m[1],root)));
 assert.ok(Buffer.byteLength(html)<150000,'HTML should no longer carry the application bundle');
 assert.ok(html.includes('src="secure-config.js"'),'Runtime configuration stays uncached');
 assert.equal(html,readFileSync(new URL('dist/security-preview.html',root),'utf8'));
});

test('public motion reveals on intersection, respects pause and cleans up across sessions',async()=>{
 const {parseHTML}=await import('linkedom');
 const {document}=parseHTML(source);
 const overlay=document.getElementById('authOverlay'),hero=overlay.querySelector('.landing-hero');
 const card=overlay.querySelector('.mentor-sec-block'),instances=[],preferences=new Map();
 const media={matches:false,addEventListener(_,fn){this.change=fn;}};
 class Observer {
   constructor(cb,{root}){assert.equal(root,overlay);this.cb=cb;this.items=new Set();instances.push(this);}
   observe(el){this.items.add(el);}
   unobserve(el){this.items.delete(el);}
   disconnect(){this.items.clear();}
   send(target,isIntersecting=true){this.cb([{target,isIntersecting}],this);}
 }
 const window={matchMedia:()=>media,IntersectionObserver:Observer};
 const safeStorage={getItem:k=>preferences.get(k),setItem:(k,v)=>preferences.set(k,v)};
 const code=source.slice(source.indexOf('    const landingMotion='),source.indexOf('    function checkAuthSession()'));
 const motion=vm.runInNewContext(code+';landingMotion',{document,window,IntersectionObserver:Observer,safeStorage});
 motion.start();motion.start();
 assert.equal(instances.length,1);
 const first=instances[0];
 assert.ok(first.items.has(card));first.send(card,false);assert.ok(!card.classList.contains('bb-shown'));
 first.send(card);assert.ok(card.classList.contains('bb-shown'));assert.ok(!first.items.has(card));
 first.send(hero);assert.ok(overlay.classList.contains('hero-in-view'));
 first.send(hero,false);assert.ok(!overlay.classList.contains('hero-in-view'));
 motion.toggle();assert.equal(first.items.size,0);assert.ok(!overlay.classList.contains('motion-on'));
 assert.equal(preferences.get('biobling_landing_motion'),'off');
 first.send(hero);assert.ok(!overlay.classList.contains('hero-in-view'));
 motion.toggle();assert.ok(!instances.at(-1).items.has(card));
 media.matches=true;media.change();assert.ok(!overlay.classList.contains('motion-on'));
 media.matches=false;media.change();assert.ok(overlay.classList.contains('motion-on'));
 motion.stop();assert.equal(instances.at(-1).items.size,0);
 window.IntersectionObserver=undefined;motion.start();
 assert.ok(!overlay.classList.contains('motion-on'));
});

test('built HTML uses external scripts only and the browser policy allows no inline script elements',()=>{
 const html=readFileSync(new URL('dist/index.html',root),'utf8');
 for(const tag of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
   assert.match(tag[1],/\bsrc="/);
   assert.equal(tag[2].trim(),'');
 }
 const settings=JSON.parse(readFileSync(new URL('vercel.json',root),'utf8'));
 const csp=settings.headers[0].headers.find(x=>x.key==='Content-Security-Policy').value;
 const scripts=csp.split(';').map(s=>s.trim()).find(s=>s.startsWith('script-src '));
 assert.doesNotMatch(scripts,/unsafe-inline|unsafe-eval|unpkg/);
 assert.match(csp,/base-uri 'none'/);assert.match(csp,/frame-ancestors 'none'/);
});
test('local notes remain separate when two accounts use one browser',async()=>{
 const {parseHTML}=await import('linkedom');
 const {document}=parseHTML('<html><body><div id="notesContainer"></div><textarea id="newNoteContent"></textarea></body></html>');
 const store=new Map([['old','[{"id":"legacy","content":"unassigned"}]']]);
 const ctx=vm.createContext({document,currentUser:{uid:'one'},NOTES_STORAGE_KEY:'old',
  safeStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},safeParseJSON:(s,d)=>s?JSON.parse(s):d,
  escapeHTML:x=>x,showToast(){}});
 vm.runInContext(source.slice(source.indexOf('    let notesDatabase='),source.indexOf('    /* ================= STATE PHÒNG')),ctx);
 vm.runInContext(source.slice(source.indexOf('    function renderNotesView()'),source.indexOf('    const APP_THEME_STORAGE_KEY')),ctx);
 ctx.loadPrivateNotes();document.getElementById('newNoteContent').value='Private note';ctx.addNewNote();
 ctx.currentUser={uid:'two'};ctx.loadPrivateNotes();ctx.renderNotesView();
 assert.doesNotMatch(document.body.textContent,/Private note|unassigned/);
 ctx.currentUser={uid:'one'};ctx.loadPrivateNotes();ctx.renderNotesView();
 assert.match(document.getElementById('notesContainer').textContent,/Private note/);
 assert.match(store.get('old'),/unassigned/);
});

test('the Word sample is a versioned download and is not loaded with startup scripts',()=>{
 const html=readFileSync(new URL('dist/index.html',root),'utf8');
 const importer=readFileSync(new URL('word-import-preview.js',root),'utf8');
 const sample=html.match(/data-word-sample="(\/assets\/[a-f\d]{20}\.docx)"/)?.[1];
 assert.ok(sample);
 assert.ok(!html.includes('href="'+sample+'"'));
 assert.ok(!html.includes('src="'+sample+'"'));
 assert.match(importer,/<a class="link" id="downloadSample" download="BioBling-Mau-18-4.docx"/);
 assert.doesNotMatch(importer,/UEsDBBQAAAA/);
 const bytes=readFileSync(new URL('dist'+sample,root));
 assert.ok(bytes.equals(readFileSync(new URL('word-import-sample.docx',root))));
 assert.ok(bytes.includes(Buffer.from('word/document.xml')));
});

test('rapid switching and catalog refreshes share or cancel video comment reads',async()=>{
 const h=videoCommentsHarness();
 h.pick('a');
 const first=h.ctx.loadVideoComments();
 await h.ctx.loadVideoComments();
 assert.equal(h.calls.length,1);
 h.pick('b');
 const second=h.ctx.loadVideoComments();
 assert.ok(h.calls[0].signal.aborted);
 h.calls[0].resolve({comments:[]});await first;
 assert.equal(h.el('videoCommentStatus').textContent,'Đang tải bình luận…');
 h.calls[1].resolve({comments:[h.comment('current list')]});await second;
 assert.match(h.el('videoCommentList').innerHTML,/current list/);
 assert.equal(h.el('videoCommentStatus').textContent,'');
});

test('sending a comment in one video does not lock another video or repaint it on completion',async()=>{
 const h=videoCommentsHarness();
 h.pick('a');
 h.el('videoCommentText').value=' first ';
 const first=h.ctx.sendVideoComment(h.event);
 assert.ok(h.el('videoCommentSend').disabled);
 h.pick('b');
 assert.equal(h.el('videoCommentSend').disabled,false);
 h.el('videoCommentText').value='second';
 const second=h.ctx.sendVideoComment(h.event);
 h.calls[0].resolve({});await first;
 assert.equal(h.el('videoCommentText').value,'second');
 assert.equal(h.el('videoCommentStatus').textContent,'Đang gửi…');
 assert.ok(h.el('videoCommentSend').disabled);
 h.calls[1].resolve({});await second;
 assert.equal(h.el('videoCommentSend').disabled,false);
 assert.equal(h.el('videoCommentText').value,'');
 assert.equal(h.calls[2].path,'/comments/list');
 assert.equal(h.calls[2].body.mediaId,'b');
 h.calls[2].resolve({comments:[h.comment('second')]});await new Promise(setImmediate);
 assert.match(h.el('videoCommentList').innerHTML,/second/);
});

test('an uncertain comment send can be retried without a duplicate and cannot repaint after account reset',async()=>{
 const h=videoCommentsHarness();
 h.pick('a');
 const input=h.el('videoCommentText');
 input.value='same';
 const first=h.ctx.sendVideoComment(h.event);
 h.calls[0].reject(Error('Kết nối chậm'));await first;
 assert.equal(input.value,'same');assert.equal(h.el('videoCommentSend').disabled,false);
 const retry=h.ctx.sendVideoComment(h.event);
 assert.equal(h.calls[0].body.commentId,h.calls[1].body.commentId);
 vm.runInContext('clearVideoPlayer();videoCommentDrafts.clear();videoCommentWrites.clear()',h.ctx);
 h.pick('a');input.value='new account';
 h.calls[1].resolve({});await retry;
 assert.equal(h.calls.length,2);
 assert.equal(input.value,'new account');
});

function videoCommentsHarness(){
 const els=new Map(),calls=[];
 function el(id){
  if(!els.has(id))els.set(id,{value:'',textContent:'',innerHTML:'',style:{},replaceChildren(){this.innerHTML='';},removeAttribute(){}});
  return els.get(id);
 }
 const ctx=vm.createContext({
  document:{getElementById:el},window:{},AbortController,mediaViews:new WeakMap(),escapeHTML:x=>x,setElText(){},
  crypto:{randomUUID:()=>String(calls.length)},
  BioBling:{call:(path,body,options)=>new Promise((resolve,reject)=>calls.push({path,body,signal:options?.signal,resolve,reject}))}
 });
 vm.runInContext(source.slice(source.indexOf('    let commentVideoId='),source.indexOf('    function initVideosView()')),ctx);
 return {calls,ctx,el,event:{preventDefault(){}},comment:content=>({createdAt:0,name:'Test',content}),
  pick:id=>{ctx.nextId=id;vm.runInContext("commentVideoId=nextId;document.getElementById('videoCommentSend').disabled=videoCommentWrites.has(nextId);",ctx);}
 };
}

test('first paint shows the loader before Firebase, with the intro and private shell gated',async()=>{
 const {parseHTML}=await import('linkedom');
 const {document}=parseHTML(source);
 const landing=document.getElementById('authOverlay');
 assert.ok(landing);
 assert.match(source,/#sessionLoadingScreen\[open\] ~ #authOverlay\s*\{ visibility:hidden/);
 assert.ok(document.body.classList.contains('landing-visible'));
 assert.match(source,/body\.landing-visible\s*>\s*\.app/);
 assert.ok(Array.from(landing.querySelectorAll('button[onclick^="openAuthPopup"]')).every(b=>b.hasAttribute('disabled')&&b.hasAttribute('data-startup-gate')));
 assert.ok(source.indexOf('id="sessionLoadingScreen"')<source.indexOf('id="authOverlay"'));
 assert.ok(source.indexOf('window.startupWaitTimer=setTimeout')<source.indexOf('firebase-app-compat.js'));
 const icons=Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter(l=>/fonts.googleapis|font-awesome/.test(l.getAttribute('href')));
 assert.equal(icons.length,2);
 assert.ok(icons.every(l=>l.getAttribute('media')==='print'));
 const session=document.getElementById('sessionLoadingScreen'),retry=document.getElementById('sessionLoadingRetry');
 assert.ok(session.hasAttribute('open'));
 assert.ok(!session.hasAttribute('hidden'));
 assert.ok(retry.hasAttribute('hidden'));
 session.open=true;
 assert.equal(landing.contains(session),false);
 assert.ok(session.querySelector('.bb-loading-runner svg'));
 let timeout,opened=0,closed=0;
 session.showModal=()=>{session.open=true;opened++;};
 session.close=()=>{session.open=false;closed++;};
 const fragment=source.slice(source.indexOf("      const sessionLoading=document.getElementById('sessionLoadingScreen');"),source.indexOf('      BioBling.init();checkAuthSession();'));
 const c={BioBling:{},document,window:{},clearTimeout(){},setTimeout:cb=>{timeout=cb;return 1;}};
 vm.runInNewContext(fragment,c);
 c.BioBling.onSessionLoading();
 assert.equal(opened,0);assert.ok(session.open);
 c.BioBling.onReady();
 assert.ok(session.hidden);assert.equal(closed,1);assert.ok(!session.hasAttribute('open'));
 assert.ok(Array.from(landing.querySelectorAll('[data-startup-gate]')).every(b=>!b.disabled));
 c.BioBling.onSessionLoading('google');assert.ok(!session.hidden);assert.equal(opened,1);assert.ok(retry.hidden);
 timeout();assert.equal(retry.hidden,false);
 c.BioBling.onReady();assert.ok(session.hidden);assert.equal(closed,2);assert.ok(retry.hidden);
});

test('the shared logo and Font Awesome faces are compact, local and versioned',()=>{
 const dist=new URL('dist/',root);
 const html=readFileSync(new URL('index.html',dist),'utf8');
 const logo=html.match(/rel="icon" type="image\/png" href="(\/assets\/[a-f\d]{20}\.png)"/)?.[1];
 assert.ok(logo);
 assert.equal(html.split('src="'+logo+'"').length-1,source.split('src="favicon.png"').length-1);
 const image=readFileSync(new URL(logo.slice(1),dist));
 assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[256,256]);
 assert.ok(image.length<20000,'Do not ship the full-size logo on startup');
 assert.doesNotMatch(html,/font-awesome\/[^"]+\/css\/all\.min\.css/);
 const css=[...html.matchAll(/href="\/(assets\/[a-f\d]{20}\.css)"/g)]
   .map(([,file])=>readFileSync(new URL(file,dist),'utf8')).join('\n');
 const faces=[...css.matchAll(/@font-face\{font-family:"Font Awesome 6 (Free|Brands)";[^}]*?font-weight:(\d+);[^}]*?src:url\(\/(assets\/[a-f\d]{20}\.woff2)\)[^}]*?unicode-range:([^}]+)\}/g)];
 assert.equal(faces.length,3);
 let bytes=0;
 for(const [,family,weight,file,range] of faces){
   const font=readFileSync(new URL(file,dist));
   assert.equal(font.toString('ascii',0,4),'wOF2');
   bytes+=font.length;
   // Google login, the session reminder and the teacher's document action.
   const expected=family==='Brands'?'f1a0':weight==='400'?'f274':'f1c2';
   assert.ok(range.split(',').includes('U+'+expected));
 }
 assert.ok(bytes<32000,'Recheck icon usage instead of serving entire font families');
 assert.ok(existsSync(new URL('fontawesome-LICENSE.txt',dist)));
});

test('Word web fonts are lazy, shared across renders and retryable after a failed load',()=>{
 const source=readFileSync(new URL('word-import-preview.js',root),'utf8');
 const links=[];
 const ctx={document:{createElement:()=>({remove(){}}),head:{append:link=>links.push(link)}}};
 vm.runInNewContext(source.slice(source.indexOf('let wordFonts;'),source.indexOf('function installWordRoom(')),ctx);
 assert.equal(links.length,0);
 ctx.ensureWordFonts();ctx.ensureWordFonts();
 assert.equal(links.length,1);
 assert.match(links[0].href,/Noto\+Sans/);
 links[0].onerror();ctx.ensureWordFonts();assert.equal(links.length,2);
});
