// Convert a private Drive PDF on a server without sending original bytes to a student.
const root=process.cwd()+'/node_modules/pdfjs-dist';
let health;

async function runtime(){
  const {createCanvas,DOMMatrix,ImageData,Path2D}=(await import('@napi-rs/canvas')).default;
  globalThis.DOMMatrix??=DOMMatrix;
  globalThis.ImageData??=ImageData;
  globalThis.Path2D??=Path2D;
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  globalThis.pdfjsWorker??=await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  return {createCanvas,getDocument};
}

// Render one synthetic page once per instance. Never consume a real document on GET.
async function check(){
  let task,stage='canvas';
  try{
    const {getDocument,createCanvas}=await runtime();
    stage='sample';
    const {PDFDocument}=(await import('pdf-lib')).default;
    const sample=await PDFDocument.create();
    sample.addPage([72,72]).drawRectangle({x:12,y:12,width:24,height:24});
    stage='decode';
    task=getDocument({data:await sample.save(),useWasm:false,isEvalSupported:false});
    const page=await (await task.promise).getPage(1);
    stage='render';
    const canvas=createCanvas(72,72);
    await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale:1})}).promise;
    const ok=canvas.toBuffer('image/jpeg',85).length>100&&canvas.getContext('2d').getImageData(20,50,1,1).data[0]<100;
    return {ok,stage};
  }catch(error){return {ok:false,stage,reason:error.code||error.name};}
  finally{await task?.destroy().catch(()=>{});}
}

export default async function convert(req,res){
  res.setHeader('Cache-Control','private, no-store');
  if(req.method==='GET'){
    const result=await (health??=check());
    res.setHeader('Content-Type','application/json');
    res.statusCode=result.ok?200:503;
    return res.end(JSON.stringify(result));
  }
  const auth=req.headers.authorization||'';
  if(req.method!=='POST'||!/^Bearer [a-f0-9-]{36}$/.test(auth))return res.status(401).end();
  let task;
  try{
    const job=await fetch('https://biobling-api.biobling-secure-api.workers.dev/free/claim',{
      method:'POST',headers:{Authorization:auth},redirect:'error',signal:AbortSignal.timeout(18000)});
    if(!job.ok)return res.status(410).end();
    const {pdf}=await job.json();
    const {getDocument,createCanvas}=await runtime();
    task=getDocument({data:new Uint8Array(Buffer.from(pdf,'base64')),useWasm:false,isEvalSupported:false,
      maxImageSize:22000000,standardFontDataUrl:root+'/standard_fonts/',cMapUrl:root+'/cmaps/',cMapPacked:true});
    const doc=await task.promise;
    if(!doc.numPages||doc.numPages>120)return res.status(413).end();
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    // Never stream a partial document. Even a discarded prefix counts as
    // Fast Origin Transfer, and a late failure would look like HTTP 200.
    const images=[];
    let size=0,letters=0,containsKey=false;
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n);
      const content=await page.getTextContent();
      const lines=content.items.map(i=>(i.str||'')+(i.hasEOL?'\n':' ')).join('')
        .normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
      letters+=lines.replace(/\s/g,'').length;
      containsKey||=lines.split('\n').some(line=>/^(?:phan [ivx0-9]+[.:\s-]+)?(?:dap an|huong dan cham|huong dan giai|loi giai|barem|bieu diem)(?:$|[\s:.-])/.test(line.trim().replace(/\s+/g,' ')));
      const base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(2100/Math.max(base.height,base.width),1600/base.width)});
      const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,background:'#fff'}).promise;
      const target=Math.min(1500000,Math.max(145000,(10000000-size)/(doc.numPages-n+1)));
      let jpeg=canvas.toBuffer('image/jpeg',78).toString('base64');
      if(jpeg.length>target)jpeg=canvas.toBuffer('image/jpeg',65).toString('base64');
      page.cleanup();canvas.width=1;canvas.height=1;
      if(jpeg.length>1500000||(size+=jpeg.length)>10000000)throw Error('size');
      images.push(jpeg);
    }
    const flags=req.headers['x-biobling-review']==='1'?(containsKey?' key':'')+(letters<doc.numPages*25?' scan':''):'';
    // Keep chunked output for documents larger than a buffered response.
    for(const jpeg of images)res.write(jpeg+'\n');
    res.end('END '+doc.numPages+flags);
  }catch{if(!res.headersSent)res.status(422);res.end('ERROR');}
  finally{await task?.destroy().catch(()=>{});}
}
