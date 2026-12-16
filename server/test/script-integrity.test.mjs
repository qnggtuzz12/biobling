import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const read=path=>readFileSync(new URL('../../'+path,import.meta.url));
test('both entry pages verify the exact scripts emitted by the production build',()=>{
  const page=read('dist/index.html').toString();
  assert.equal(read('dist/security-preview.html').toString(),page);
  const scripts=[...page.matchAll(/<script\b([^>]*)>/gi)];
  assert.ok(scripts.length>5);
  const firebase=[];
  for(const [,tag] of scripts){
    const src=tag.match(/\bsrc="([^"]+)"/)?.[1];
    const integrity=tag.match(/\bintegrity="([^"]+)"/)?.[1];
    assert.match(integrity,/^sha384-[0-9a-zA-Z+/]{64}$/);
    if(src.startsWith('https:')){
      assert.match(tag,/\bcrossorigin="anonymous"/);
      firebase.push(src);
    }else{
      assert.match(src,/^(secure-config\.js|\/assets\/[a-f0-9]{20}\.js)$/);
      const bytes=read('dist/'+src.replace(/^\//,''));
      assert.equal(integrity,'sha384-'+createHash('sha384').update(bytes).digest('base64'));
    }
  }
  assert.deepEqual(firebase,[
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth-compat.js'
  ]);
});
test('the API destination in production config, client and browser policy agree',()=>{
  const config=read('dist/secure-config.js').toString();
  const api=config.match(/BIOBLING_API_URL\s*=\s*'([^']+)'/)[1];
  const client=read('secure-client.js').toString();
  assert.equal(client.match(/const trustedApi='([^']+)'/)[1],api);
  const policy=JSON.parse(read('vercel.json').toString()).headers[0].headers
    .find(h=>h.key==='Content-Security-Policy').value;
  const workers=policy.match(/connect-src ([^;]+)/)[1].split(/\s+/).filter(s=>s.endsWith('.workers.dev'));
  assert.deepEqual(workers,[api]);
});
