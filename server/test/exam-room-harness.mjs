import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
export const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const {document:sourceDOM}=parseHTML(html);
export const modalHTML=sourceDOM.getElementById('liveExamModal').outerHTML;
export const openingHTML=sourceDOM.getElementById('examOpenProgress').outerHTML;
export const renderer=html.slice(html.indexOf('    function renderLiveExamAnswerSheet('),html.indexOf('    function startExamTimer('));
const storageHelpers=html.slice(html.indexOf('    const _memoryStore ='),html.indexOf('    function safeParseJSON('));
export const draftHelpers=html.slice(html.indexOf('    function examDraftKey('),html.indexOf("    window.addEventListener('pagehide'"));
export const documentHelpers=html.slice(html.indexOf('    let examDocumentTimer;'),html.indexOf('    function openCurrentExamPreviewModal('));
export const prepare=html.slice(html.indexOf('    async function prepareExamRoom('),html.indexOf('    let isAdminEditingExamKeys'));
export const opening=html.slice(html.indexOf('    let examOpeningTask='),html.indexOf('    let examPresenceTimer,'));
export const fixtureExam={code:'BIO_TEST',title:'Đề thi minh họa',rawDocsUrl:'https://example.com/exam',mcqKeys:{1:'A',2:'B',3:'C'},tfKeys:{1:{a:'Đ',b:'S',c:'Đ',d:'S'}},saKeys:{1:'0'},isUnlimited:true};
export function harness(){
 const {document,window}=parseHTML('<html><body>'+openingHTML+modalHTML+'</body></html>');
 const storage=new Map(),sessionStorage=new Map(),drafts=[],timers=new Map();let clock=0,fullscreen=0;
 const writes={local:0,session:0},blocked={local:false,session:false};
 const makeStorage=(kind,map)=>({getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k),setItem(k,v){writes[kind]++;if(blocked[kind])throw Error('Storage unavailable');map.set(k,v);}});
 Object.defineProperty(window,'localStorage',{configurable:true,value:makeStorage('local',storage)});
 Object.defineProperty(window,'sessionStorage',{configurable:true,value:makeStorage('session',sessionStorage)});
 const el=id=>document.getElementById(id);
 const c={document,window,console,activeExam:structuredClone(fixtureExam),currentUser:{id:2,role:'student'},studentLiveAnswers:{mcq:{},tf:{},sa:{}},studentSubmissions:[],isLiveReviewMode:false,isLiveSpectatorMode:false,isAdminEditingExamKeys:false,examSubmitting:false,examDraftCompleted:false,activeDraftAttemptId:'attempt-1',activeDraftStartedAt:1,activeDraftExpiresAt:null,EXAM_DRAFT_PREFIX:'draft_',examPresenceTimer:null,examCountdownTimer:null,examDraftHeartbeat:null,
  BioBling:{queueDraft:(...args)=>drafts.push(structuredClone(args)),call:async()=>({attemptId:'attempt-1',startedAt:1,expiresAt:null,exam:structuredClone(fixtureExam),answers:{mcq:{},tf:{},sa:{}},serverTime:Date.now()})},
 setTimeout:(cb,ms)=>{timers.set(++clock,{cb,ms});return clock;},clearTimeout:id=>timers.delete(id),setInterval:()=>++clock,clearInterval(){},requestAnimationFrame:cb=>cb(),
 setElText:(id,text)=>{if(el(id))el(id).textContent=String(text);},escapeHTML:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),normalizeShortExamAnswer:v=>String(v??'').trim().toLowerCase(),safeWebUrl:v=>String(v||'').startsWith('https://')?v:'',convertDocsToPreview:v=>v,
 clearExamCanvas(){},initExamCanvas(){},enterExamFullscreenIfNeeded(){fullscreen++;},attachStudentLiveMentorChatListener(){},detachStudentLiveMentorChatListener(){},checkExamPresence(){},startExamTimer(){},makeExamAttemptId:()=> 'attempt-1',safeAlert(){},showToast(){}};
 vm.createContext(c);for(const piece of [storageHelpers,renderer,draftHelpers,documentHelpers,prepare,opening])vm.runInContext(piece,c);
 return {c,document,window,el,storage,sessionStorage,writes,blocked,drafts,timers,get fullscreen(){return fullscreen;},run:code=>vm.runInContext(code,c)};
}
