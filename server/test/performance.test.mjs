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
