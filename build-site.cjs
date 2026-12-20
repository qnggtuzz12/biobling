const fs=require('node:fs'),path=require('node:path');
const out=path.join(__dirname,'dist');fs.mkdirSync(out,{recursive:true});
for(const file of ['word-import-preview.js','mature-theme.css','secure-client.js','social-client.js','member-profile.js','profile-themes.js','secure-config.js','favicon.png','favicon.ico'])fs.copyFileSync(path.join(__dirname,file),path.join(out,file));
// Emit embedded photographs once as cacheable assets instead of repeating them in HTML.
const crypto=require('node:crypto');
// Only publish the login page after its scripts and integrity pins are ready.
let html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const assets=path.join(out,'assets');fs.mkdirSync(assets,{recursive:true});
function emitAsset(content,ext){const bytes=Buffer.from(content),name=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,20)+'.'+ext;fs.writeFileSync(path.join(assets,name),bytes);return '/assets/'+name;}
html=html.replace(/data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]{1000,})/g,(_,type,base64)=>{
 const bytes=Buffer.from(base64,'base64'),name=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,20)+'.'+(type==='jpeg'?'jpg':type);
 fs.writeFileSync(path.join(assets,name),bytes);return '/assets/'+name;
});
const wordSample=emitAsset(fs.readFileSync(path.join(__dirname,'word-import-sample.docx')),'docx');
html=html.replace('data-word-sample="word-import-sample.docx"',`data-word-sample="${wordSample}"`);
// Preserve source order and classic-script semantics while caching unchanged code.
html=html.replace(/<style>([\s\S]*?)<\/style>/g,(_,css)=>`<link rel="stylesheet" href="${emitAsset(css,'css')}">`);
html=html.replace(/<script>([\s\S]*?)<\/script>/g,(_,js)=>`<script src="${emitAsset(js,'js')}"></script>`);
const connector=fs.readFileSync(path.join(__dirname,'drive-connector.gs'),'utf8');
fs.writeFileSync(path.join(out,'drive-connector.txt'),connector);
// Existing projects retain their private UserProperties and the minute trigger.
// This public upgrade contains no pairing code and cannot create a connection.
const upgrade=connector.slice(connector.indexOf('const ENDPOINT =')).replace(/function setupBioBling\(\)\{[\s\S]*?(?=function verifyOwner_)/,'')
  .replace('Cần chạy setupBioBling trước.', 'Hãy mở đúng dự án đã kết nối BioBling hoặc ghép nối lại từ trang quản trị.')
  .replace('    if(tasks.next){','    Object.assign(SETUP.options,tasks.folders||{});\n    if(tasks.next){');
if(!upgrade.startsWith('const ENDPOINT =')||upgrade.includes('SETUP.code')||!upgrade.includes('function syncBioBling()'))throw Error('Check Drive upgrade template');
fs.writeFileSync(path.join(out,'drive-upgrade.txt'),[
  '// BioBling · Dán thay mã trong dự án cũ đã kết nối, lưu rồi chạy syncBioBling.',
  'const SETUP = {owner:Session.getEffectiveUser().getEmail().trim().toLowerCase(),options:{}};',
  upgrade
].join('\n'));
for(const file of ['word-import-preview.js','mature-theme.css','secure-client.js','social-client.js','member-profile.js','profile-themes.js','drive-client.js','document-reader.js','free-library.js']){
 const url=emitAsset(fs.readFileSync(path.join(__dirname,file)),path.extname(file).slice(1));
 html=html.replaceAll(`"${file}"`,`"${url}"`);
}
// Load page-level actions after the shared catalog form and classic handlers.
// These modules are requested only for publishing or explicitly downloading a PDF.
const reader=path.join(out,'reader');
fs.mkdirSync(reader,{recursive:true});
const pdfDir=path.join(__dirname,'node_modules/pdfjs-dist');
for(const name of ['pdf.min.mjs','pdf.worker.min.mjs'])fs.copyFileSync(path.join(pdfDir,'build',name),path.join(reader,name));
for(const dir of ['cmaps','standard_fonts','wasm'])fs.cpSync(path.join(pdfDir,dir),path.join(reader,dir),{recursive:true});
fs.copyFileSync(path.join(pdfDir,'LICENSE'),path.join(reader,'pdfjs-LICENSE.txt'));
fs.copyFileSync(path.join(__dirname,'node_modules/pdf-lib/dist/pdf-lib.esm.min.js'),path.join(reader,'pdf-lib.js'));
fs.copyFileSync(path.join(__dirname,'node_modules/pdf-lib/LICENSE.md'),path.join(reader,'pdf-lib-LICENSE.txt'));
const mediaActions=emitAsset(fs.readFileSync(path.join(__dirname,'media-shortcuts.js')),'js');
html=html.replace('</body>',`<script src="${mediaActions}"></script></body>`);
// Release pins for the two Firebase compat bundles. Review both SDK URLs and
// their SHA-384 digests together. Builds never fetch third-party content.
const sdkPins=new Map([
  ['https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
    'sha384-vUeQRrZnYEGSJG28QTRheyEPzsOvJZ7eZtcwAXRYwqdXxbds3zzelpA5IkfJst4T'],
  ['https://www.gstatic.com/firebasejs/13.4.0/firebase-auth-compat.js',
    'sha384-8vGoPNF0eSBQDVwYPTtpMBKGLPlwt3i4Fcm0S2n/yBS9Hm/K73f8BEbq5QVm8LGu']
]);
function integrityHtml(page){
  const pending=new Map(sdkPins);
  const secured=page.replace(/<script\b([^>]*)>/gi,(_,attributes)=>{
    const tag=/^\s+src="([^"]+)"(\s+defer)?\s*$/.exec(attributes);
    if(!tag)throw Error('Expected a reviewed external script with src');
    const src=tag[1];
    let integrity=pending.get(src);
    if(integrity)pending.delete(src);
    else {
      if(src!=='secure-config.js'&&!/^\/assets\/[0-9a-f]{20}\.js$/.test(src))
        throw Error('Unknown script dependency: '+src);
      const bytes=fs.readFileSync(path.join(out,src));
      integrity='sha384-'+crypto.createHash('sha384').update(bytes).digest('base64');
    }
    return '<script'+attributes+' integrity="'+integrity+'"'+(sdkPins.has(src)?' crossorigin="anonymous"':'')+'>';
  });
  if(pending.size)throw Error('Missing a pinned Firebase script');
  return secured;
}
require('./build-startup.cjs')(html,out,emitAsset).then(html=>{
  html=integrityHtml(html);
  fs.writeFileSync(path.join(out,'index.html'),html);
  // The temporary preview URL now uses the exact production application.
  fs.writeFileSync(path.join(out,'security-preview.html'),html);
  fs.writeFileSync(path.join(out,'404.html'),'<!doctype html><html lang="vi"><meta charset="utf-8"><title>Không tìm thấy trang</title><p>Không tìm thấy trang này. <a href="/">Về BioBling</a></p></html>');
  console.log('Built only the public website assets. Private backups and server tools are excluded.');
}).catch(error=>{console.error(error);process.exitCode=1;});
