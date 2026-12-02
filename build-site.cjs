const fs=require('node:fs'),path=require('node:path');
const out=path.join(__dirname,'dist');fs.mkdirSync(out,{recursive:true});
for(const file of ['index.html','mature-theme.css','secure-client.js','social-client.js','member-profile.js','profile-themes.js','secure-config.js','favicon.png','favicon.ico'])fs.copyFileSync(path.join(__dirname,file),path.join(out,file));
// Emit embedded photographs once as cacheable assets instead of repeating them in HTML.
const crypto=require('node:crypto');
let html=fs.readFileSync(path.join(out,'index.html'),'utf8');
const assets=path.join(out,'assets');fs.mkdirSync(assets,{recursive:true});
html=html.replace(/data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]{1000,})/g,(_,type,base64)=>{
 const bytes=Buffer.from(base64,'base64'),name=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,20)+'.'+(type==='jpeg'?'jpg':type);
 fs.writeFileSync(path.join(assets,name),bytes);return '/assets/'+name;
});
fs.writeFileSync(path.join(out,'index.html'),html);
// The temporary preview URL now uses the exact production application.
fs.writeFileSync(path.join(out,'security-preview.html'),html);
fs.writeFileSync(path.join(out,'404.html'),'<!doctype html><html lang="vi"><meta charset="utf-8"><title>Không tìm thấy trang</title><p>Không tìm thấy trang này. <a href="/">Về BioBling</a></p></html>');
console.log('Built only the public website assets. Private backups and server tools are excluded.');
