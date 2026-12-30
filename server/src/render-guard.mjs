import {requireValue} from './domain.mjs';

// Keep attempts on the source, not on the short-lived job token. A timeout,
// failed upload or crash after rendering must still count as an attempt.
const delays=[15*60_000,60*60_000];
export const stopped='Đã dừng sau 3 lần thử. Kiểm tra tệp rồi quét lại thủ công.';
export const revision=f=>typeof f.rev==='string'&&/^[\w.:+-]{1,100}$/.test(f.rev)?f.rev:'';
function attempt(source,file){
  const old=source.renderAttempts?.['f_'+file.id];
  return old?.rev===revision(file)?old:null;
}
export function retryState(source,file,now){
  const old=attempt(source,file);
  return !old?'ready':old.count>delays.length?'stopped':old.after>now?'waiting':'ready';
}

export async function reserveRender(store,path,file,now,current){
  return store.transaction(path,row=>{
    requireValue(row&&current(row),'Tác vụ đã thay đổi.',409);
    const state=retryState(row,file,now);
    requireValue(state==='ready',state==='stopped'?stopped:'Tệp đang xử lý hoặc chờ thử lại.',409);
    const count=(attempt(row,file)?.count||0)+1;
    const entry={rev:revision(file),count,after:now+(delays[count-1]||0)};
    return {...row,renderAttempts:{...row.renderAttempts,['f_'+file.id]:entry}};
  });
}
export function clearAttempt(row,file){
  if(attempt(row,file))delete row.renderAttempts['f_'+file.id];
  return row;
}
