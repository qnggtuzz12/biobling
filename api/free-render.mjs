// Convert a private Drive PDF on a server without sending original bytes to a student.
import {createCanvas,DOMMatrix,ImageData,Path2D} from '@napi-rs/canvas';
import {createRequire} from 'node:module';
import {dirname} from 'node:path';
const root=dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
globalThis.DOMMatrix??=DOMMatrix;
globalThis.ImageData??=ImageData;
globalThis.Path2D??=Path2D;

export default async function convert(req,res){
  res.setHeader('Cache-Control','private, no-store');
  const auth=req.headers.authorization||'';
  if(req.method!=='POST'||!/^Bearer [a-f0-9-]{36}$/.test(auth))return res.status(401).end();
  let task;
  try{
    const job=await fetch('https://biobling-api.biobling-secure-api.workers.dev/free/claim',{
      method:'POST',headers:{Authorization:auth},redirect:'error',signal:AbortSignal.timeout(18000)});
    if(!job.ok)return res.status(410).end();
    const {pdf}=await job.json();
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    task=getDocument({data:new Uint8Array(Buffer.from(pdf,'base64')),useWasm:false,isEvalSupported:false,
      maxImageSize:22000000,standardFontDataUrl:root+'/standard_fonts/',cMapUrl:root+'/cmaps/',cMapPacked:true});
    const doc=await task.promise;
    if(!doc.numPages||doc.numPages>120)return res.status(413).end();
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    let size=0;
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n);
      const base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(2100/Math.max(base.height,base.width),1600/base.width)});
      const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,background:'#fff'}).promise;
      let jpeg=canvas.toBuffer('image/jpeg',85).toString('base64');
      if(jpeg.length>Math.max(145000,(10000000-size)/(doc.numPages-n+1)))jpeg=canvas.toBuffer('image/jpeg',70).toString('base64');
      page.cleanup();canvas.width=1;canvas.height=1;
      if(jpeg.length>1500000||(size+=jpeg.length)>10000000)throw Error('size');
      res.write(jpeg+'\n');
    }
    res.end('END '+doc.numPages);
  }catch{if(!res.headersSent)res.status(422);res.end('ERROR');}
  finally{await task?.destroy().catch(()=>{});}
}
