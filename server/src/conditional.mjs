// Content versions only reduce response size. Authorization still runs on every request.
const encoder=new TextEncoder();
export async function contentVersion(value){
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function conditionalResult(value,known){
  const revision=await contentVersion(value);
  return known===revision?{unchanged:true,revision}:{...value,revision};
}
export async function snapshotDelta(value,known={}){
  const result={delta:true,serverTime:value.serverTime,revisions:{}};
  await Promise.all(Object.entries(value).filter(([key])=>key!=='serverTime').map(async([key,data])=>{
    const revision=await contentVersion(data);result.revisions[key]=revision;
    if(known?.[key]!==revision)result[key]=data;
  }));
  return result;
}
