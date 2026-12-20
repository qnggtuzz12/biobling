(() => {
'use strict';
const trigger=document.getElementById('adminWordImportPreview');
if(!trigger)return;
// Keep the legacy dialog for editing existing link-based exams only.
const createButton=trigger.closest('#adminExamBtnContainer')?.querySelector('button[onclick="openCreateExamModal()"]');
if(createButton){
  trigger.className=createButton.className;
  trigger.innerHTML='<i class="fa-solid fa-circle-plus" aria-hidden="true"></i> Thêm đề thi mới';
  trigger.setAttribute('aria-haspopup','dialog');
  createButton.remove();
}
// This deferred module installs Word support after the classic exam scripts.
// Existing documents continue to use the original room, timer and grading hooks.
let wordFonts;
function ensureWordFonts(){
  if(wordFonts)return;
  const fonts=document.createElement('link');
  fonts.rel='stylesheet';
  fonts.href='https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@500;600;700&family=Noto+Sans:wght@400;500;600;700&display=swap';
  fonts.onerror=()=>{fonts.remove();wordFonts=null;};
  wordFonts=fonts;
  document.head.append(fonts);
}
function installWordRoom(){
  if(typeof window.prepareExamRoom!=='function')return;
  const {previewExamDocQuickly:preview,prepareExamRoom:prepare,
    loadExamDocument:loadDoc,renderLiveExamAnswerSheet:render}=window;
  window.editAdminExam=function(code){
    const exam=findExamByCodeSafe(code);
    if(!exam)return showToast('Không tìm thấy đề.');
    if(requireAdmin())return window.editWordExam(exam);
  };
  window.previewExamDocQuickly=function(code){
    const exam=findExamByCodeSafe(code);
    if(exam?.format!=='word')return preview(code);
    if(currentUser?.role!=='admin')return promptStartExam(code);
    studentLiveAnswers={mcq:{},tf:{},sa:{}};
    currentResultSubmissionId=null;
    isLiveSpectatorMode=false;
    spectatingSessionKey='';
    return startExamRoom({...exam},true);
  };
  window.prepareExamRoom=async function(exam,reviewOnly=false,draft=null){
    if(reviewOnly&&exam?.format==='word'&&!exam.wordItems){
      const id=currentResultSubmissionId;
      const sub=studentSubmissions.find(s=>String(s.id)===String(id)&&s.examCode===exam.code);
      const user=currentUser?.id;
      const data=await BioBling.call('/exam/word/read',{
        code:exam.code,revision:exam.revision,attemptId:sub?.attemptId,userId:sub?.userId
      });
      if(currentUser?.id!==user||currentResultSubmissionId!==id)return;
      if(!data.wordItems?.length)throw Error('Chưa mở được nội dung đề Word.');
      exam={...exam,wordItems:data.wordItems};
    }
    return prepare(exam,reviewOnly,draft);
  };
  window.loadExamDocument=function(value,force=false){
    if(activeExam?.format==='word')return resetExamDocument();
    return loadDoc(value,force);
  };
  window.renderLiveExamAnswerSheet=function(changed=null){
    render(changed);
    window.renderWordExam(activeExam,changed);
  };
}
installWordRoom();
function make(tag, cls, text){
  const n=document.createElement(tag); if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;
}
// Keep slash notation in the stored paper. Layout is shared by old and new Word exams.
function linkedPairs(text){
  const pairs=[];
  const re=/\/{1,2}|⁄|∕/g;
  for(const match of text.matchAll(re)){
    let left=match.index,right=left+match[0].length;
    while(left>0 && /[ \t\u00a0]/.test(text[left-1]))left--;
    while(right<text.length && /[ \t\u00a0]/.test(text[right]))right++;
    const floor=pairs.at(-1)?.end||0;
    const before=text.slice(Math.max(floor,left-25),left);
    const after=text.slice(right,right+25);
    const a=before.match(/[A-Za-z]+$/)?.[0]||'', b=after.match(/^[A-Za-z]+/)?.[0]||'';
    if(!a||!b||a.length>24||b.length>24)continue;
    const prev=before.at(-a.length-1)||'', next=after[b.length]||'';
    if(/[\p{L}\d_/@]/u.test(prev)||/[\p{L}\d_@]/u.test(next)||/\.[A-Za-z]{2,}/.test(after.slice(b.length,b.length+4)))continue;
    // Only take matching loci around this bar. AaBD/bd and AB/abDd have an
    // independent pair outside it. Adjacent groups such as AB/abMn/mN share no letters.
    const free=s=>/^(?:([a-z])\1)*$/i.test(s);
    for(let n=Math.min(a.length,b.length,12);n>=2;n--){
      const top=a.slice(-n),bottom=b.slice(0,n);
      const prefix=a.slice(0,-n),suffix=b.slice(n);
      if(!free(prefix))continue;
      if(!free(suffix)&&!/^X[XY]?$/.test(suffix)&&!/[\/⁄∕]/.test(next))continue;
      const aligned=top.toUpperCase()===bottom.toUpperCase();
      // A distractor in a multiple-choice question can itself use two homozygous pairs.
      const distractor=n===2&&free(top)&&free(bottom)&&/[A-Z]/.test(top+bottom);
      if(!aligned&&!distractor)continue;
      if(/^(?:DNA|RNA|ADN|ARN|HTTP|HTTPS|ATP|ADP|URL|PDF|AND|OR)$/i.test(top))continue;
      if(/^(?:kg|mg|ml|cm|mm|km|min|mol|ms|hz|ng|ug|nm|pm|kb|mb|gb)$/i.test(top)&&top===bottom)continue;
      if(n>3 && top===bottom && !/[A-Z]/.test(top))continue;
      pairs.push({start:left-n,end:right+n,top,bottom});
      break;
    }
  }
  return pairs;
}
function geneStack(top,bottom){
  const pair=make('span','bb-gene');
  pair.setAttribute('role','math');
  pair.setAttribute('aria-label',top+' trên '+bottom);
  pair.append(make('span','',top),make('span','bb-gene-slash','/'),make('span','',bottom));
  return pair;
}
// Word splits an equation into runs, sometimes even one run per character.
// Split only at the boundaries of a recognized genotype, preserving other styles.
function* geneRuns(blocks){
  for(let i=0;i<blocks.length;){
    const start=i;
    while(i<blocks.length && typeof blocks[i].text==='string'&&!blocks[i].vertical&&!blocks[i].problem)i++;
    if(start===i){yield blocks[i++];continue;}
    const group=blocks.slice(start,i);
    const text=group.map(b=>b.text).join('');
    const pairs=text.includes('/')||/[⁄∕]/.test(text)?linkedPairs(text):[];
    if(!pairs.length){yield* group;continue;}
    let offset=0,j=0;
    for(const block of group){
      const end=offset+block.text.length;
      let cursor=offset;
      while(j<pairs.length && pairs[j].start<end){
        const pair=pairs[j];
        if(pair.start>cursor)yield {...block,text:block.text.slice(cursor-offset,pair.start-offset)};
        if(pair.start>=offset)yield {...block,text:null,pair};
        cursor=pair.end;
        if(cursor>end)break;
        j++;
      }
      if(cursor<end)yield {...block,text:block.text.slice(cursor-offset)};
      offset=end;
    }
  }
}
function geneAnswerPreview(input,host,answerKey=false){
  if(!input)return;
  input.autocapitalize='off';input.spellcheck=false;
  const preview=make('span','bb-gene-preview');
  const paint=()=>{
    preview.replaceChildren();
    const lines=input.value.split(/\r?\n/).filter(line=>linkedPairs(line).length);
    if(!lines.length){preview.remove();return;}
    for(const text of lines){
      const line=make('span');content(line,[{text}]);preview.append(line);
    }
    if(answerKey)preview.append(make('small','','Phần trả lời ngắn chấm không phân biệt chữ hoa và chữ thường. Nếu cần phân biệt AB/ab với Ab/aB, hãy dùng trắc nghiệm.'));
    if(!preview.isConnected)host.append(preview);
  };
  input.addEventListener('input',paint);
  paint();
  return paint;
}
const geneStyle=make('style','',`
.bb-gene{display:inline-grid;grid-template-columns:auto;vertical-align:middle;align-items:center;justify-items:stretch;
  text-align:center;white-space:nowrap;letter-spacing:.02em;text-transform:none;
  font:italic 1.14em/1.06 Cambria,"Times New Roman",serif;color:inherit;margin:.15em .09em .22em}
.bb-gene>span:first-child{border-bottom:1.4px solid currentColor;padding:0 .14em .07em}
.bb-gene>span:last-child{padding:.05em .14em 0}
.bb-gene .bb-gene-slash{font-size:0;line-height:0;height:0}
.bb-gene-preview{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;color:#164730;overflow-wrap:anywhere;font-size:16px}
.bb-gene-preview>span{min-width:0}
`);
geneStyle.textContent+='.essay-section{display:grid;gap:12px;margin-bottom:18px}.essay-question{border:1px solid #c7d6cf;background:white}.essay-question>div:first-child{display:flex;align-items:center;justify-content:space-between}.essay-note{border:1px solid #b8d8c9;background:#f1faf5;padding:12px 15px;border-radius:7px;font-size:15px;line-height:1.55;color:#1c4938}.essay-question>.word-content:last-child{margin-bottom:0!important}';
document.head.append(geneStyle);


function content(box, blocks){
  for(const v of geneRuns(blocks)){
    if(v.text||v.pair){
      let child=v.pair?geneStack(v.pair.top,v.pair.bottom):document.createTextNode(v.text);
      const tags=[v.bold&&'strong',v.italic&&'em',v.underline&&'u',v.vertical==='super'&&'sup',v.vertical==='sub'&&'sub'].filter(Boolean);
      for(const tag of tags){const n=make(tag);n.append(child);child=n;}
      if(v.problem){
        const mark=make('button','needs-fix');mark.type='button';mark.dataset.issue=v.problem.id;
        mark.setAttribute('aria-label','Sửa phần thiếu · '+v.problem.kind);
        mark.onclick=()=>{
          const input=$('issueList').querySelector('[data-repair="'+v.problem.id+'"]');
          input?.scrollIntoView({block:'center'});input?.focus({preventScroll:true});
        };
        mark.append(child);child=mark;
      }
      box.append(child);
    }
    if(v.image){const i=make('img','figure');i.alt='Hình câu hỏi từ tài liệu Word';i.src=v.image;box.append(i);}
    if(Array.isArray(v.table)){
      const wrap=make('div','word-table-wrap'), table=make('table','word-table'), tbody=make('tbody');
      table.setAttribute('aria-label','Bảng từ tài liệu Word');
      for(const row of v.table){
        const tr=make('tr');
        for(const cell of row){const td=make('td');if(cell.colspan>1)td.colSpan=Math.min(cell.colspan,64);if(cell.rowspan>1)td.rowSpan=Math.min(cell.rowspan,128);content(td,cell.blocks);tr.append(td);}
        tbody.append(tr);
      }
      table.append(tbody);wrap.append(table);box.append(wrap);
    }
  }
}

const essayNote='Em làm phần tự luận trên giấy nhé. Sau khi nộp bài trên BioBling, hãy chụp rõ từng trang và gửi cho anh mentor kèm họ tên, mã đề và lượt làm để được chấm điểm. Khi anh nhập điểm tự luận, hệ thống sẽ cập nhật tổng điểm. Em không cần nộp lại.';
function renderEssaySection(exam){
  const items=exam.wordItems.filter(q=>q.type==='essay');
  if(!items.length)return;
  const list=document.getElementById('liveAnswerSheetList');
  const heading=makeExamSectionTitle(exam,'essay','Tự luận',items.length);
  const section=make('div','essay-section');
  section.append(make('div','essay-note',exam.practiceOnly?'Em làm phần tự luận trên giấy để tự luyện nhé. Bài luyện tập không tính điểm.':essayNote));
  for(const item of items){
    const card=make('div','word-question essay-question');
    card.id=examQuestionTargetId('essay',item.no);card.tabIndex=-1;
    const head=make('div');head.append(make('strong','','Câu '+item.no));
    const body=make('div','word-content');content(body,item.body);card.append(head,body);
    decorateExamQuestion(card,'essay',item.no);
    section.append(card);
  }
  list.append(heading,section);
}


window.renderWordExam=function(exam,changed=null){
  const word=exam?.format==='word';
  document.getElementById('liveExamModal').classList.toggle('has-word',word);
  if(!word)return;
  ensureWordFonts();
  if(!changed&&exam.wordItems?.length)renderEssaySection(exam);
  for(const item of exam.wordItems||[]){
    if(item.type==='essay')continue;
    const part={mc:'mcq',tf:'tf',short:'sa'}[item.type];
    const rowId=examQuestionTargetId(part,item.no);
    if(changed&&!changed.has(rowId))continue;
    const row=document.getElementById(rowId);
    if(!row)continue;
    row.classList.add('word-question');
    const body=make('div','word-content');content(body,item.body);
    row.firstElementChild.after(body);
    if(part==='sa'){
      const input=row.querySelector('input');
      if(input)geneAnswerPreview(input,input.parentElement);
    }
    for(const op of item.options){
      const node=make('span','word-content');content(node,op.body);
      if(part==='mcq'){
        const button=row.querySelector('[data-answer-value="'+op.letter+'"]');
        button.append(node);button.removeAttribute('aria-label');
      }else{
        const line=row.querySelector('[data-answer-sub="'+op.letter+'"]').parentElement.parentElement;
        line.classList.add('word-statement');line.firstElementChild.append(node);
      }
    }
  }
};

let dialog,closeButton,prepareEditor,editTarget,freeImport,readPlain;
window.freeWordContent=async(file,signal)=>{
  if(!requireAdmin())throw Error('Cần tài khoản quản trị.');
  if(!readPlain)initializeWord(true);
  const paras=await readPlain(await file.arrayBuffer(),signal,true);
  const body=make('div');
  for(const p of paras){
    const line=make('div');
    content(line,p.table?[{table:p.table}]:p.blocks);body.append(line);
  }
  return {body,geneStyle:geneStyle.cloneNode(true)};
};
window.importFreePaper=(title,done)=>{
  if(!requireAdmin()||dialog?.open)return;
  freeImport={title,done};
  trigger.click();
};
window.editWordExam=exam=>{editTarget=exam;trigger.click();editTarget=null;};
trigger.addEventListener('click',()=>initializeWord(false));
function initializeWord(previewOnly){
 if (trigger.closest('#adminExamBtnContainer') && (currentUser?.role !== 'admin'||currentUser.status!=='approved')) return;
 ensureWordFonts();
 if(!dialog){
  const host=document.createElement('div');document.body.append(host);
  const surface=host.attachShadow({mode:'open'});
  surface.append(geneStyle.cloneNode(true));
  const style=document.createElement('style');style.textContent=`
*{box-sizing:border-box}.word-scroll{margin:0;font:16px/1.55 system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}[hidden]{display:none!important}header{background:#123c2d;color:white}header>div,main{max-width:1120px;padding:24px clamp(18px,4vw,44px);margin:auto}.brand{font-weight:850;letter-spacing:.02em}.pill{border-radius:99px;padding:4px 10px;background:var(--gold);color:#342c0f;font-size:.8rem;font-weight:800;margin-left:10px}h1{margin:22px 0 4px;font:700 clamp(2.2rem,6vw,4rem)/1.05 Georgia,serif;letter-spacing:-.04em}h2,h3,p{margin-top:0}header p{color:#d8eade;margin:14px 0 6px}.upload,.panel,.question{background:white;border:1px solid var(--line);border-radius:18px;padding:20px}.upload{margin-bottom:18px}.drop{border:2px dashed #83ad96;border-radius:14px;padding:20px;display:flex;flex-wrap:wrap;gap:14px;align-items:center;background:#f7fbf7}.drop.active{background:#dcf1e1}.controls{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}button,.btn{font:inherit;font-weight:730;padding:9px 14px;border-radius:9px;border:1px solid #aaccb7;background:#f4faf5;color:var(--ink);cursor:pointer;display:inline-block;text-align:center}.primary{background:var(--green);color:white;border-color:var(--green)}button:disabled{opacity:.42;cursor:not-allowed}button:hover:not(:disabled),.btn:hover{filter:brightness(.94)}:focus-visible{outline:3px solid #347e59;outline-offset:3px}.file{position:absolute;opacity:0;width:1px;height:1px}.file:focus-visible+label{outline:3px solid #347e59;outline-offset:3px}.notice{margin:10px 0 0;font-weight:650}.hint,.small{color:var(--muted);font-size:.9rem}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 12px}.stat{border:1px solid var(--line);background:#e3eee5;border-radius:12px;padding:12px}.stat strong{display:block;font-size:1.7rem;line-height:1.15}.grid{display:grid;grid-template-columns:minmax(250px,330px) minmax(0,1fr);gap:18px;align-items:start}.field{display:block;font-weight:670;margin-bottom:10px}.field input,.field textarea{display:block;width:100%;font:inherit;color:inherit;border-radius:8px;border:1px solid #9ab4a4;padding:8px 10px;margin-top:4px;background:#fbfdfb}.field textarea{min-height:66px;resize:vertical}.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}.error{color:#8c3221;font-size:.87rem;display:block}.warn{border:1px solid #e2c464;background:#fff6d9;border-radius:12px;padding:12px 16px;margin-bottom:12px}.warn ul{margin:6px 0 0;padding-left:20px}.part{padding:7px 0;margin:6px 0;color:#24553c}.question{margin:0 0 12px}.qtag{font-size:.8rem;font-weight:850;color:#32694b;letter-spacing:.07em}.prose{white-space:pre-wrap;overflow-wrap:anywhere}.question>.prose{margin:6px 0 12px}.figure{display:block;max-width:min(100%,560px);max-height:360px;object-fit:contain;margin:8px 0}.option{display:grid;grid-template-columns:30px 1fr auto;gap:8px;padding:8px 9px;border:1px solid #e3ebe4;border-radius:9px;margin:5px 0;align-items:start}.option.right{background:#e4f5e8;border-color:#8dcba0}.letter{font-weight:800}.badge{font-weight:750;color:var(--green);font-size:.84rem}.choices{display:flex;gap:8px;flex-wrap:wrap}.pick{display:flex;gap:3px;align-items:center;font-size:.88rem;white-space:nowrap}#student{margin-bottom:14px}#score{font-weight:800;margin:8px 0}.footer{margin:22px 0 4px}.nudge{padding:12px 0}@media(max-width:720px){.grid{grid-template-columns:1fr}.option .choices{grid-column:2}.stats{gap:5px}.stat{padding:7px;font-size:.85rem}.upload,.panel,.question{padding:14px}}
.word-table-wrap{overflow:auto;margin:8px 0}.word-table{border-collapse:collapse}.word-table td{border:1px solid #aaccb7;padding:6px 10px;text-align:center;vertical-align:top}sup,sub{line-height:0}
.grid.is-student{grid-template-columns:minmax(0,1fr) minmax(225px,300px)!important}
.question-head{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px}
.review-flag{border:0;background:transparent;color:#4c6658;padding:5px 7px;font-size:.86rem}
.review-flag[aria-pressed=true]{background:#fff0c2;color:#694700}
.grid.is-student .question{scroll-margin-top:18px}
.grid.is-student .question:focus{outline:3px solid #4d956b}
.student-board{position:sticky;top:10px;background:white;border:1px solid #cfded2;border-radius:16px;padding:16px}
.student-board header{display:flex;justify-content:space-between;gap:5px;align-items:center;background:none;color:#173123}
.student-board header h3{margin:0}
.student-board h4{font-size:.85rem;margin:9px 0 5px;color:#365846}
.board-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px}
.board-number{padding:0;aspect-ratio:1;min-height:31px;border-radius:8px;background:#fff}
.board-number.done{background:#1b6546;color:#fff;border-color:#1b6546}
.board-number.partial{background:#dfedf8;color:#234c6f;border-color:#8fb2cf}
.board-number.marked{outline:2px solid #b97714;outline-offset:-3px}
.board-number{position:relative}.gold-flag{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.board-number .gold-flag{position:absolute;top:1px;right:1px;width:14px;height:14px;fill:#ffd75a;stroke:#5b4004}.review-flag .gold-flag{margin-right:4px;vertical-align:middle}.review-flag[aria-pressed=true] .gold-flag{fill:#ffd75a;stroke:#674700}
.student-board p{font-size:.8rem;color:#4c6658;margin:12px 0 8px}
.student-board #boardSubmit{width:100%}
.student-mcq{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.student-mcq .option{position:relative;grid-template-columns:24px minmax(0,1fr);margin:0;align-content:start;transition:background .12s;padding:10px}
.student-mcq .option:has(input:checked){background:#dff3e5;border-color:#45946a}
.student-mcq .option:focus-within{outline:3px solid #4d956b;outline-offset:2px}
.student-mcq .choices{position:absolute;inset:0;padding:0}
.student-mcq .pick{position:absolute;inset:0;font-size:0;cursor:pointer}
.student-mcq .pick input{position:absolute;opacity:0}
@media(max-width:850px){.student-mcq{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.grid.is-student{grid-template-columns:minmax(0,1fr)!important}.student-board{position:static;grid-row:1}.board-grid{grid-template-columns:repeat(auto-fill,minmax(34px,1fr))}.board-number{aspect-ratio:auto}}
@media(max-width:360px){.student-mcq{grid-template-columns:1fr}}

#student{position:sticky;top:0;z-index:5;box-shadow:0 4px 14px #123c2d10}
.student-top{display:flex;justify-content:space-between;gap:12px;align-items:center}
.student-top h2,.student-top p{margin:0}
.exam-clock{display:flex;align-items:center;gap:8px;white-space:nowrap;border:1px solid #aaccb7;background:#edf8ef;padding:7px 11px;border-radius:10px}
.exam-clock strong{font:800 1.2rem ui-monospace,monospace;font-variant-numeric:tabular-nums}
.exam-clock .urgent{color:#982c27}
.grid.is-student .question{scroll-margin-top:153px}
.grid.is-student .student-board{top:146px}
main:has(#student:not([hidden])) #uploadTitle,main:has(#student:not([hidden])) .upload,main:has(#student:not([hidden])) .stats,main:has(#student:not([hidden])) #warnBox{display:none}
.word-scroll:has(#student:not([hidden]))>header,body.bb-offline-taking>header,main:has(#student:not([hidden]))>.footer{display:none}
@media(max-width:600px){.student-top{align-items:flex-start}.student-top h2{font-size:1rem}.student-top p{font-size:.78rem}.exam-clock{padding:4px 6px}.exam-clock span{display:none} .grid.is-student .question{scroll-margin-top:172px}}

.grid:has(#teacher[hidden]){grid-template-columns:minmax(0,1fr)}

:host{all:initial; color-scheme:light}
dialog.word-dialog{box-sizing:border-box;position:fixed;margin:auto;padding:0;border:1px solid #acc7b5;border-radius:16px;width:min(97vw,1800px);height:94dvh;max-width:none;max-height:none;background:#f6faf5;color:#173123;overflow:hidden;box-shadow:0 25px 80px #102f26aa}
dialog.word-dialog::backdrop{background:#102c23a6}
dialog.word-dialog.preview-taking{width:100vw;height:100dvh;max-width:none;border:0;border-radius:0}
.word-shell{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr);font:16px/1.45 system-ui}
.word-top{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 16px;border-bottom:1px solid #cfe1d2;background:#fff}
.word-top small{display:block;color:#4c6658}
.word-scroll{overflow:auto;overscroll-behavior:contain;min-height:0}
.word-scroll header>div,.word-scroll main{max-width:1400px}
.word-scroll h1{margin-top:12px}
.word-table-wrap{overflow:auto;max-width:100%;margin:8px 0}
.word-table{border-collapse:collapse;background:#fbfdfb}
.word-table th,.word-table td{border:1px solid #aaccb7;padding:7px 10px;vertical-align:top;text-align:center}
.word-table th{background:#e4f1e6}
.word-scroll sup,.word-scroll sub{line-height:0}
@media(max-width:720px){dialog.word-dialog{width:100vw;height:100dvh;border-radius:0}.word-top small{font-size:11px}}
`;surface.append(style);
  style.textContent += `
    .word-shell {grid-template-columns:minmax(0,1fr)}
    .word-scroll .question, #studentName, .student-mcq .prose {overflow-wrap:anywhere}
    .word-dialog.preview-taking .word-top {display:none}
    .grid.is-student .student-board {top:var(--board-top,178px);max-height:calc(100dvh - var(--board-top,178px) - 12px);overflow:auto}
    @media(max-width:700px){.grid.is-student .student-board{max-height:none}.student-top p{display:none}#student .controls{gap:5px}#student button{padding:7px 8px;font-size:13px}}
    @media(max-height:520px){#student,.grid.is-student .student-board{position:static;max-height:none}}
  `;
  style.textContent+=`
/* Reuse the LMS theme inherited through the shadow host. */
:host{--bg:#f3f5f4;--white:white;--gold:#f4e5a7;--control:var(--control-border,#a7b8ae);--focus:#46775f}
dialog.word-dialog{width:min(96vw,1440px);height:94dvh;border:0;background:var(--bg);color:var(--ink);border-radius:14px;box-shadow:0 20px 70px rgb(15 35 25 / 20%)}
dialog.word-dialog::backdrop{background:rgb(19 38 30 / 50%)}
.word-shell,.word-scroll{font:400 14px/1.55 Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:var(--ink);background:transparent}
.word-shell{grid-template-rows:auto minmax(0,1fr) auto;--gutter:clamp(18px,2.2vw,32px)}
.word-shell *{scrollbar-width:thin;scrollbar-color:var(--scroll-solid) var(--scroll-track)}
.word-scroll{scroll-padding-block:18px}
.word-top,footer{display:flex;align-items:center;gap:14px;padding:14px var(--gutter);background:white;border-color:var(--line)}
.word-top>div{flex:1;min-width:0}
.word-top img{height:46px;width:46px;border-radius:10px}
.word-top h1{display:block;font:650 22px/1.35 Inter,ui-sans-serif,'Segoe UI',Arial,sans-serif;letter-spacing:-.035em;margin:0}
.word-top h1:focus{outline:0}
.word-top small{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);font-weight:500;margin-bottom:2px}
.word-top small .ico{width:13px;height:13px}
.word-scroll main{padding:22px var(--gutter);max-width:none}
#editor{display:grid;grid-template-columns:minmax(0,1fr) minmax(372px,38%);align-items:start;gap:20px}
.paper,.settings,.question{background:white;border:1px solid var(--line);border-radius:var(--radius);padding:clamp(18px,1.75vw,26px);min-width:0;box-shadow:var(--shadow)}
h2,h3{color:var(--ink);font-size:18px;font-weight:650;letter-spacing:-.02em;line-height:1.45;margin:0}
h3{font-size:14px;letter-spacing:-.01em}
#editor h2,.section-title,.check,.class-chip,.duration,.minutes-field,.key-tools,.key-tools button,.review-bar{display:flex;align-items:center;gap:8px}
.ico{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
h2 .ico{width:21px;height:21px;color:var(--green)}
.upload{border:0;padding:0;margin:0}
.section-title,.key-tools,.review-bar{justify-content:space-between}
.upload>.section-title{margin:-8px 0 12px}
button,.btn{min-height:44px;padding:9px 16px;font-family:inherit;font-size:14px;font-weight:600;line-height:1.45;border-radius:8px;background:white;border:1px solid #cbd8cf;color:var(--green-dark);transition:background-color .16s,border-color .16s,color .16s}
#editor button,.btn,footer button,.word-top button{display:inline-flex;align-items:center;justify-content:center;gap:8px}
button.primary,.btn.primary{background:var(--green);color:white;border-color:var(--green)}
button:disabled{opacity:.55;cursor:not-allowed}
button.link,.word-top a.link{font-size:13px;color:var(--green);background:none;border-color:transparent;padding:6px}
button:not(:disabled):hover,.btn:hover{border-color:#aabeb0;background:#edf3ef;filter:none}
.primary:not(:disabled):hover,.btn.primary:hover{background:var(--green-dark);border-color:var(--green-dark)}
button:active:not(:disabled),.btn:active{filter:brightness(.96)}
:focus-visible,.file:focus-visible+label{outline:3px solid var(--focus);outline-offset:3px}
.word-top .close-editor{width:44px;padding:0;border-color:transparent;color:var(--muted)}
.close-editor .ico{width:23px;height:23px}
.drop{position:relative;flex-direction:column;justify-content:center;text-align:center;min-height:clamp(240px,34vh,330px);padding:24px;border:1.5px dashed #8aac96;border-radius:10px;background:var(--mint-2);gap:9px;overflow-wrap:anywhere;color:var(--green)}
.drop .paper-art{width:120px;height:auto}
.file-name{min-width:0}.file-name strong{font-size:19px;letter-spacing:-.025em;color:var(--ink);font-weight:650}
.drop .hint{margin-top:3px}.drop .btn{margin-top:9px;padding-inline:21px}
.drop.active{background:#e1f2e6;border-color:var(--green);outline:2px solid var(--green)}
.file-ok,.loaded .paper-art,.loaded #formatHelp{display:none}
.loaded .drop{min-height:0;flex-direction:row;justify-content:space-between;text-align:left;padding:12px;gap:12px;border:1px solid #cfe1d6}
.loaded .drop .file-name{flex:1}.loaded .drop strong{font-size:15px;letter-spacing:0}
.loaded .file-ok{display:flex;color:var(--green)}.file-ok .ico{width:24px;height:24px}
.loaded .drop .btn{margin:0;padding-inline:12px;background:white;border-color:#cbd8cf;color:var(--green)}
.loaded .drop .btn:hover{background:var(--mint)}
.hint,.notice,small,.error{font-size:13px;font-weight:400;line-height:1.55;color:var(--muted)}
.notice{margin:12px 0 0}.notice:empty,.error:empty{display:none}.error{color:#a4332c}
.identity,.key-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#formatHelp,#linked,.keys-head,.settings-block{border-top:1px solid var(--line);margin-top:16px;padding-top:8px}
#formatHelp,#linked{margin-bottom:-8px}
#formatHelp p{margin:6px 0 12px;color:var(--muted)}
#formatHelp summary,#linked summary{display:flex;align-items:center;gap:9px;list-style:none;min-height:44px;font-size:13px}
summary::-webkit-details-marker{display:none}
summary{cursor:pointer;font-size:14px;line-height:1.5;color:var(--green);font-weight:600}
summary .ico:last-child{margin-left:auto;transform:rotate(90deg)}
details[open]>summary .ico:last-child{transform:rotate(270deg)}
.settings h2{min-height:28px}
.identity{grid-template-columns:minmax(0,1.6fr) minmax(125px,1fr)}
.field{margin:16px 0 0;font-size:13px;font-weight:600;min-width:0}
.field input,.field textarea,.minutes-field{display:block;border:1px solid var(--control);border-radius:8px;padding:10px 12px;min-height:44px;font:inherit;font-size:14px;font-weight:400;min-width:0;max-width:100%;background:white;color:var(--ink);margin-top:6px}
input::placeholder,textarea::placeholder{color:#697970;opacity:1}
.field textarea[aria-invalid=true]{border-color:#a4332c}
.field input:focus-visible,.field textarea:focus-visible,.minutes-field:focus-within{outline:2px solid var(--green);outline-offset:2px;border-color:var(--green)}
.field textarea{min-height:104px;resize:vertical}
.field input:disabled,.minutes-field:has(:disabled){background:var(--bg);color:var(--muted)}
#classTotal,#keyProgress{color:var(--green);font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
#publicationChoice{margin-top:12px;border:1px solid var(--line);border-radius:8px;padding:10px 12px;align-items:flex-start}
#publicationChoice input{margin-top:3px;flex-shrink:0}
#publicationChoice strong,#publicationChoice small{display:block}
#publicationChoice small{margin-top:3px;font-size:12px}
#publicationChoice:has(:checked){background:var(--mint-2);border-color:#90b59f}
#classPicker{margin-top:16px;border:1px solid var(--control);border-radius:8px}
#pointsPanel{border:1px solid var(--line);border-radius:9px;margin-top:16px;font-size:13px;color:var(--ink)}
#pointsPanel>summary{padding:12px;line-height:1.5;color:var(--ink)}
#pointsPanel>summary:hover,#pointsPanel[open]>summary{background:var(--mint-2);border-radius:8px}
#pointsTotal{float:right;color:var(--green);font-size:13px;font-variant-numeric:tabular-nums}
.points-body{padding:12px}
.points-body p{margin:12px 0 6px;line-height:1.5}
.points-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.points-grid.levels{grid-template-columns:repeat(4,minmax(0,1fr))}
.points-grid label{display:grid;gap:5px;font-size:13px;font-weight:550;min-width:0}
.points-grid input{padding:8px;width:100%;min-width:0;min-height:42px;border:1px solid var(--control);border-radius:8px;background:white;color:var(--ink);font:inherit;font-size:15px;font-weight:450;font-variant-numeric:tabular-nums}
.points-grid input[aria-invalid=true]{border-color:#bd412c}
#pointsHint.error{color:#a12814}
#resetPoints{padding:6px 10px;min-height:38px;background:var(--mint-2);border-color:var(--line)}
#linked>summary[hidden]{display:none}
#classPicker>summary{display:flex;align-items:center;gap:10px;list-style:none;min-height:46px;padding:10px 12px;color:var(--ink);border-radius:8px}
#classPicker>summary:hover,#classPicker[open]>summary{background:var(--mint-2)}
#classPicker[open]>summary{border-radius:8px 8px 0 0;border-bottom:1px solid var(--line)}
#classPicker>summary>span:first-child{flex:none}
#classPicker .ico{margin-left:0;color:var(--green)}
#classTotal{margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#classPicker .section-title{padding:0 10px 0 14px;color:var(--muted);font-size:13px}
#classes{display:grid;grid-template-columns:minmax(0,1fr);gap:4px;max-height:210px;overflow:auto;padding:6px 8px 8px}
.class-chip,.check{font-size:13px;font-weight:500;min-height:44px;cursor:pointer;overflow-wrap:anywhere}
.class-chip{max-width:100%;padding:7px 12px;border-radius:8px;border:1px solid #cbd8cf}
.class-chip:hover{background:var(--mint-2)}
.class-chip:has(:checked),.duration button[aria-pressed=true]{color:var(--green-dark);background:var(--mint);border-color:var(--green);font-weight:600}
input[type=checkbox]{width:17px;height:17px;flex:none;margin:0;accent-color:var(--green)}
.duration{margin-top:4px}.duration button{flex:1;min-width:44px;padding:8px}
.minutes-field{display:flex;flex:1.6;margin:0;padding:6px 10px;color:var(--muted);font-size:13px}
.minutes-field input{width:100%;min-width:42px;font:inherit;font-size:14px;font-weight:500;outline:0;color:var(--ink);border:0;background:transparent;padding:0}
.deadline .hint{font-size:12px;margin-left:5px}.deadline input{width:100%}
.practice{margin-top:8px}
#linked{border:1px solid var(--line);margin:18px 0 0;padding:0 14px;border-radius:9px}
#linked:not([open]):hover{background:var(--mint-2);border-color:var(--control)}
#linked[open]{border:0;margin:0;padding:0}
#linked[open] summary{width:fit-content;margin-top:-8px;margin-bottom:12px}
#linked[open] summary .ico:last-child,#linked[open] .choose-docs,#linked:not([open]) .choose-word{display:none}
#linked small{display:block;margin:8px 0}
#editor:has(#linked[open]) :is(.upload,#answerPanel),#editor:has(#linked[open])+#result{display:none}
#docAudit{margin:14px 0 0;overflow-wrap:anywhere}
#linked .keys-head{flex-wrap:wrap}
#linked .key-grid textarea{min-height:134px}
.stats{margin:16px 0;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;border:1px solid var(--line);border-radius:10px;padding:14px 0}
.stat{font-size:13px;color:var(--muted);background:white;padding:0 14px;border:0;border-radius:0}
.stats:has(.stat:nth-child(4):not([hidden])){grid-template-columns:repeat(2,minmax(0,1fr));row-gap:10px}
.stats:has(.stat:nth-child(4):not([hidden])) .stat:nth-child(3){border-left:0}
.stat+.stat{border-left:1px solid var(--line)}.stat strong{font-size:22px;font-weight:650;color:var(--green);margin-bottom:4px}
.keys-head{padding-top:16px}.key-grid{grid-template-columns:repeat(auto-fit,minmax(min(185px,100%),1fr))}
.key-grid .field>span:first-child span{font-weight:400;color:var(--muted);font-size:12px}
.key-tools{margin-top:12px;flex-wrap:wrap}
footer{border-top:1px solid var(--line)}
#message{flex:1;font-size:14px;overflow-wrap:anywhere;min-width:0;color:var(--muted)}
#message.error{color:#9d2b20;font-weight:600}#publish{min-width:130px}
.grid{grid-template-columns:minmax(0,1fr)}#result{margin:20px auto 0;max-width:1050px}
.review-bar{margin:0 0 12px}.part{font-size:15px}
.preview-taking #editor,.preview-taking footer,.preview-taking .review-bar{display:none}
.preview-taking .word-shell{grid-template-rows:minmax(0,1fr)}.preview-taking #result{margin-top:0;max-width:none}
.question{font-size:16px}.question .prose{min-width:0}.question img{height:auto}.question input[type=text]{font:inherit;padding:10px;width:100%;max-width:300px}
@media(max-width:1120px){.minutes-field{flex:2.6}.identity{grid-template-columns:1fr}}
@media(max-width:850px){
 #editor{grid-template-columns:minmax(0,1fr);gap:14px}
 dialog.word-dialog{width:100vw;height:100dvh;border-radius:0}
 .word-top h1{font-size:19px}.word-top,footer{padding:10px 16px;gap:10px}.word-top img{height:40px;width:40px}
 .word-scroll main{padding:14px}.word-top small{font-size:12px}
 .identity{grid-template-columns:repeat(2,minmax(0,1fr))}
 footer{flex-wrap:wrap;gap:8px;padding-bottom:max(10px,env(safe-area-inset-bottom))}
 #message{flex-basis:100%;font-size:13px;max-height:56px;overflow:auto}
 footer button{flex:1}.stat{padding:0 8px;font-size:12px}
 .drop{min-height:220px}.file-name strong{font-size:17px}.drop .paper-art{width:92px}
 .field input,.field textarea,.minutes-field input{font-size:16px}
}
@media(max-width:600px){
 .identity,.key-grid{grid-template-columns:minmax(0,1fr)}
 .word-scroll main{padding:12px}.paper,.settings{padding:16px}
 .word-top h1{font-size:17px}h2{font-size:16px}.drop{padding:16px 10px}
 .word-top:has(.link:not([hidden])) img,.word-top:has(.link:not([hidden])) small{display:none}
 .word-top .link{white-space:nowrap}
 .minutes-field .ico,.loaded .file-ok,.loaded .drop .btn .ico{display:none}
 .key-grid{gap:0}.key-tools{gap:0}.review-bar{flex-wrap:wrap}
 .loaded .drop .btn{font-size:13px;padding:8px}
}
@media(max-width:380px){
 .duration{gap:6px}.duration button{padding:4px}.minutes-field{padding:6px;gap:2px}
 .word-top img,.upload>.section-title .ico,footer .ico{display:none}
 .word-top,footer{padding-inline:12px}.stat{font-size:12px;padding-inline:5px}
 .section-title{flex-wrap:wrap}.deadline .hint{display:block;margin:0}
}
@media(min-width:851px) and (max-height:810px){
 .word-top,footer{padding-block:10px}.word-scroll main{padding-block:16px}
 .paper,.settings{padding:18px}.field,.settings-block,#linked,.keys-head{margin-top:10px}
 .settings-block,#linked{padding-top:4px}.stats{margin:12px 0;padding:10px 0}
 .key-tools{margin-top:6px}.keys-head{padding-top:12px}.key-grid textarea{min-height:90px}
}
@media(max-height:510px){.word-top img,.word-top small{display:none}.word-top,footer{padding-block:4px}#message{flex-basis:35%}}
@media(prefers-reduced-motion:reduce){button,.btn{transition:none}}

`;
  style.textContent+=`
#wordNumbers{margin:12px 0;padding:0 14px 0;background:#f3f7f5;color:#174731;border:1px solid #c6ded0;border-radius:10px;font-size:14px}
#wordNumbers summary{padding:12px 0;cursor:pointer;font-weight:650}
#wordNumbers p{margin:0 0 8px;color:var(--ink)}
#numberRows{padding-bottom:12px;font-variant-numeric:tabular-nums}
#numberRows strong{display:block;margin-top:10px}
.number-line{display:grid;grid-template-columns:35% 1fr;gap:6px;border-top:1px solid #d7e4db;padding:5px 0;color:var(--ink)}
#readSummary{margin:14px 0;padding:0 14px;color:#15563a;background:#edf8f1;border:1px solid #c6e6d0;border-radius:12px}
#readSummary summary{cursor:pointer;padding:12px 0;font-weight:600;line-height:1.6}
#readList{max-height:440px;overflow:auto}
.adjust,.math-result{border-top:1px solid #ceded3;padding:10px 0;overflow-wrap:anywhere;color:var(--ink)}
.adjust p{margin:6px 0}.adjust-actions,.math-result{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.adjust-actions select,.adjust-actions input[type=text]{flex:1 1 170px;min-width:0;max-width:100%;border:1px solid #adbfaf;border-radius:9px;padding:8px;font:inherit;color:var(--ink);background:white}
.adjust-actions>*:not([hidden]),.math-result button{min-height:44px}
.math-result strong{margin-right:auto;color:var(--green);font-size:18px}
.extra-preview{max-height:240px;overflow:auto;background:#fff;padding:12px;margin-bottom:10px}
.extra-preview img{display:block;max-width:100%;max-height:215px;object-fit:contain;margin:auto}
.needs-fix{background:#ffedb0;color:#6d3900;border-radius:4px;padding:2px}
.needs-fix:focus,.question:focus,#warnBox:focus{outline:3px solid #168359;outline-offset:3px}
.question-head{flex-wrap:wrap}
button.gene-write{display:inline-flex;align-items:center;gap:7px;min-height:36px;padding:3px 10px;border:1px solid #c4d9ce;
  font-family:inherit;font-size:13px;font-weight:600;color:#20563f;background:#f5faf7;border-radius:7px}
button.gene-write:hover{background:#e6f2eb}
.gene-writer{margin:auto;padding:22px;max-width:94vw;width:560px;max-height:92dvh;overflow:auto;
  background:white;color:var(--ink);border:1px solid var(--line);border-radius:12px;
  font:14px/1.5 'Noto Sans',system-ui,sans-serif}
.gene-writer::backdrop{background:#102c2377}
.gene-writer h2{font-size:19px;margin:0 0 14px;color:#153f30}
.gene-writer label{display:block;font-weight:600;margin-top:12px}
.gene-writer :is(select,textarea,input){display:block;background:white;color:var(--ink);border:1px solid #9cb7a9;
  margin-top:5px;width:100%;padding:8px 10px;border-radius:6px;font:400 16px/1.5 'Noto Sans',system-ui,sans-serif}
.gene-writer textarea{height:112px;resize:vertical}
.gene-tools,.gene-buttons{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:12px 0}
.gene-tools button,.gene-buttons button{min-height:42px}
.gene-input{width:126px}
.gene-input input{margin:0;text-align:center;font:italic 20px/1 Cambria,serif;border-radius:6px 6px 0 0;border-bottom:1.5px solid #1a412d}
.gene-input input+input{border-radius:0 0 6px 6px;border-bottom:1px solid #9cb7a9;border-top:0}
.gene-sample{margin-top:6px;padding:12px;background:#f3f8f4;max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:6px;font-size:16px}
.gene-buttons{justify-content:flex-end;margin:18px 0 0}
.gene-writer .error:not(:empty){margin:8px 0}
.gene-writer :focus-visible,button.gene-write:focus-visible{outline:2px solid #22694b;outline-offset:2px}

#issueList:not(:empty){margin-top:10px}
#readSummary [hidden],#warnBox [hidden]{display:none!important}

`;
  dialog=document.createElement('dialog');dialog.className='word-dialog';dialog.setAttribute('aria-labelledby','word-dialog-title');
  const shell=document.createElement('div');shell.className='word-shell';
  const bar=document.createElement('div');bar.className='word-top';
  const brand=make('img');brand.src='favicon.png';brand.alt='BioBling';
  const heading=document.createElement('div');
  const icons={
  "file": "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6M8 12h8m-8 4h6",
  "download": "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  "checked": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7 12l3 3 7-7",
  "upload": "M12 16V4M6 10l6-6 6 6M4 16v4h16v-4",
  "next": "M9 6l6 6-6 6",
  "book": "M12 6Q9 3 2 4v15q7-1 10 2 3-3 10-2V4q-7-1-10 2v15",
  "key": "M21 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0M10 11l-8 8v3h4v-3h3l4-5M16 7h.1",
  "eye": "M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  "sliders": "M3 6h4m5 0h9M3 17h10m5 0h3M7 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  "clock": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2",
  "link": "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  "close": "M6 6l12 12M6 18 18 6",
  "top": "M12 20V4m-7 7 7-7 7 7",
  "send": "M3 3l18 9-18 9 3-9zM6 12h15",
  "play": "M6 3l14 9-14 9z"
};
  const icon=name=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
  const title=make('h1','','Thêm đề thi mới');title.id='word-dialog-title';title.tabIndex=-1;title.autofocus=true;
  const note=make('small');note.innerHTML='BioBling '+icon('next')+' Phòng Khảo Thí';
  heading.append(note,title);
  closeButton=make('button','close-editor');closeButton.type='button';
  closeButton.setAttribute('aria-label','Đóng');closeButton.innerHTML=icon('close');
  const backToKeys=make('button','link','Về đáp án');
  backToKeys.hidden=true;backToKeys.insertAdjacentHTML('afterbegin',icon('top'));
  bar.append(brand,heading,backToKeys,closeButton);
  const scroll=document.createElement('div');scroll.className='word-scroll';
  const template=document.createElement('template');template.innerHTML=`
<main>
<div id="editor">
<section class="paper" aria-label="Nội dung đề">
<div class="upload">
<div class="section-title">
  <h2 id="uploadTitle">${icon('file')}Nhập đề từ Word</h2>
  <a class="link" id="downloadSample" download="BioBling-Mau-18-4.docx">${icon('download')}Tải mẫu Word</a>
</div>
<div class="drop" id="drop">
  <svg class="paper-art" viewBox="0 0 128 88" fill="none" aria-hidden="true">
    <path d="M16 71h96" stroke="#bfd6ca" stroke-linecap="round"/>
    <g stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7">
      <path d="M33 67 24 24q-1-4 3-5l33-7 11 48z" fill="#dbece1" stroke="#7ba68b"/>
      <path d="m31 28 18-4m-16 10 12-3" stroke="#7ba68b"/>
      <path d="M51 70V11q0-4 4-4h26l14 14v46q0 4-4 4H55q-4 0-4-4" fill="white" stroke="currentColor"/>
      <path d="M81 7v14h14M60 31h24M60 38h18M60 45h9" stroke="currentColor"/>
      <path d="M105 17h8m-4-4v8M11 45h6m-3-3v6" stroke="#6da78c"/>
      <circle cx="85" cy="61" r="18" fill="currentColor" stroke="currentColor"/>
      <path d="M85 69V53m-7 7 7-7 7 7" stroke="white" stroke-width="2.4"/>
    </g>
  </svg>
  <span class="file-ok">${icon('checked')}</span>
  <div class="file-name"><strong id="filename">Kéo thả tệp Word vào đây</strong>
    <div class="hint" id="fileHelp">Định dạng .docx · Tối đa 20 MB</div></div>
  <input class="file" id="file" type="file" aria-describedby="fileHelp" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
  <label class="btn primary" for="file">${icon('upload')}<span id="chooseLabel">Chọn tệp Word</span></label>
</div>
<p class="notice" id="notice" role="status"></p>
  <details id="formatHelp"><summary>${icon('book')}Cách trình bày đề trong Word ${icon('next')}</summary>
    <p>Bắt đầu mỗi câu bằng “Câu 1.”, “Câu 2.”… Đặt hình và bảng ngay sau câu tương ứng. Với phần viết, đặt tiêu đề “PHẦN IV. TỰ LUẬN” trên một dòng riêng. Nếu có lý thuyết ở đầu tài liệu, thêm tiêu đề “Phần I. Trắc nghiệm” trước phần bài tập.</p>
    <p>Đặt từng lựa chọn A, B, C, D hoặc từng ý a), b), c), d) trên dòng riêng. Nhập đáp án sau khi tải tệp để học sinh không thấy lời giải.</p>
  </details>
</div>
<details id="linked">
  <summary>${icon('link')}<span class="choose-docs">Tạo bằng Google Docs hoặc PDF</span><span class="choose-word">Quay lại nhập đề từ Word</span>${icon('next')}</summary>
  <h2>${icon('file')}Đề từ Google Docs hoặc PDF</h2>
  <label class="field">Liên kết đề thi<input type="url" id="docUrl" placeholder="https://docs.google.com/…" aria-describedby="docHelp"></label>
  <small id="docHelp">Dùng bản không có đáp án và bật quyền xem cho học viên. Không cần tải tệp Word.</small>
  <div class="section-title keys-head"><h2>${icon('key')}Đáp án</h2>
    <button type="button" class="link" id="copyWordKeys" hidden>Lấy đáp án đã nhập từ Word</button>
    <button type="button" class="link" id="docPreset">Điền mẫu THPT (18 + 4 + 6)</button>
  </div>
  <div class="key-grid">
    <label class="field">Trắc nghiệm<textarea id="docMc" spellcheck="false" placeholder="1. A  2. B  3. C"></textarea></label>
    <label class="field">Đúng/sai<textarea id="docTf" spellcheck="false" placeholder="1: ĐSSĐ  2: SĐĐS"></textarea></label>
    <label class="field">Trả lời ngắn<textarea id="docSa" spellcheck="false" placeholder="1: 0,25&#10;2: 12"></textarea></label>
  </div>
  <p id="docAudit" role="status" tabindex="-1"></p>
</details>
<section id="answerPanel" hidden>
<div class="stats">
  <div class="stat"><strong id="mcCount">0</strong> Trắc nghiệm</div>
  <div class="stat"><strong id="tfCount">0</strong> Đúng/sai</div>
  <div class="stat"><strong id="otherCount">0</strong> Trả lời ngắn</div>
  <div class="stat" hidden><strong id="essayCount">0</strong> Tự luận</div>
</div>
<div id="essayPanel" class="essay-note" hidden>
  <label class="field"><span id="essayLabel">Điểm tối đa phần tự luận</span>
    <input id="essayMax" type="number" inputmode="decimal" min="0.01" max="1000" step="0.01" placeholder="Ví dụ 3">
  </label>
  <div id="essayScale"></div>
  <div class="hint">Học viên làm trên giấy và gửi ảnh cho mentor sau khi nộp. Mentor nhập điểm tự luận trong Bảng điểm. Khi đó học viên sẽ thấy tổng điểm.</div>
</div>
<div class="warn" id="warnBox" tabindex="-1" hidden><strong id="issueTitle"></strong><ul id="warnings"></ul><div id="issueList"></div></div>
<details id="readSummary" hidden><summary></summary><div id="readList"></div></details>
<details id="wordNumbers" hidden>
  <summary>Đã đánh số lại theo loại câu · Đối chiếu với Word</summary>
  <p>Nhập đáp án theo số trên BioBling ở cột trái. Cột phải là vị trí trong tệp gốc.</p>
  <div id="numberRows"></div>
</details>
<div class="section-title keys-head"><h2 id="keysHeading" tabindex="-1">${icon('key')}Đáp án</h2><span id="keyProgress"></span></div>
<div class="key-grid">
  <label id="mcField" class="field"><span>Trắc nghiệm <span id="mcRange"></span></span><textarea id="keyMc" spellcheck="false" aria-describedby="mcError"></textarea><span id="mcError" class="error"></span></label>
  <label id="tfField" class="field"><span>Đúng/sai <span id="tfRange"></span></span><textarea id="keyTf" spellcheck="false" aria-describedby="tfError"></textarea><span id="tfError" class="error"></span></label>
  <label id="saField" class="field"><span>Trả lời ngắn <span id="saRange"></span></span><textarea id="keySa" spellcheck="false" aria-describedby="saError"></textarea><span id="saError" class="error"></span></label>
</div>
<div class="key-tools">
  <button id="jumpReview" class="link">${icon('eye')}Soát câu hỏi</button>
  <button class="link" id="export" title="Tệp JSON có đáp án, chỉ dành cho giáo viên">${icon('download')}Xuất JSON kèm đáp án</button>
</div>
</section>
</section>
<aside id="teacher" class="settings">
<h2>${icon('sliders')}Thiết lập bài thi</h2>
<div class="identity">
<label class="field">Tên đề<input id="title" maxlength="300" placeholder="Ví dụ: Kiểm tra di truyền học"></label>
<label class="field">Mã đề<input id="code" maxlength="100" autocomplete="off" placeholder="Tạo tự động"></label>
</div>
<details id="classPicker">
  <summary id="classToggle"><span>Giao cho lớp</span><span id="classTotal"></span>${icon('next')}</summary>
  <div class="section-title"><span id="classCount"></span><button class="link" id="selectAll">Chọn tất cả</button></div>
  <div id="classes" role="group" aria-label="Lớp nhận đề"></div>
</details>
<label class="check" id="publicationChoice">
  <input type="checkbox" id="studentHidden">
  <span><strong>Tạm ẩn với học sinh</strong><small id="publicationHint"></small></span>
</label>
<details id="pointsPanel">
  <summary><span>Thang điểm</span><span id="pointsTotal"></span></summary>
  <div class="points-body">
    <div class="points-grid">
      <label>Trắc nghiệm<input id="pointsMcq" inputmode="decimal" aria-label="Điểm mỗi câu trắc nghiệm đúng"></label>
      <label>Trả lời ngắn<input id="pointsSa" inputmode="decimal" aria-label="Điểm mỗi câu trả lời ngắn đúng"></label>
    </div>
    <p>Đúng/sai · Điểm mỗi câu theo số ý đúng</p>
    <div class="points-grid levels">
      <label>1 ý<input id="points1" inputmode="decimal" aria-label="Điểm khi đúng 1 ý"></label>
      <label>2 ý<input id="points2" inputmode="decimal" aria-label="Điểm khi đúng 2 ý"></label>
      <label>3 ý<input id="points3" inputmode="decimal" aria-label="Điểm khi đúng 3 ý"></label>
      <label>4 ý<input id="points4" inputmode="decimal" aria-label="Điểm khi đúng 4 ý"></label>
    </div>
    <p id="pointsHint" class="hint" aria-live="polite"></p>
    <button type="button" id="resetPoints" class="link">Khôi phục mặc định THPT</button>
  </div>
</details>
<div class="settings-block">
  <div class="section-title"><h3>Thời gian làm bài</h3><label class="check"><input type="checkbox" id="unlimited">Vô hạn</label></div>
  <div class="duration"><div class="minutes-field">${icon('clock')}<input id="minutes" aria-label="Thời lượng theo phút" type="number" min="1" max="600" value="45" step="1"><span>phút</span></div><button data-time="15" aria-label="15 phút">15</button><button data-time="45" aria-label="45 phút">45</button><button data-time="90" aria-label="90 phút">90</button></div>
  <label class="field deadline">Hạn nộp <span class="hint">Tùy chọn · Giờ Việt Nam</span><input id="deadline" type="datetime-local"></label>
</div>
<label class="check practice"><input type="checkbox" id="practice">Luyện tập, không tính điểm</label>
<p class="notice" id="modeNotice" hidden></p>
</aside>

</div>
<section id="result" hidden>
<section id="student" class="panel" hidden><div class="student-top"><div><h2 id="studentName">Đề thử</h2><p class="hint">Làm thử · Kết quả không ghi vào sổ điểm</p></div><div class="exam-clock"><span>Còn lại</span> <strong id="demoTimer" role="timer">00:00</strong></div></div><div class="controls"><button class="primary" id="submit">Nộp bài thử</button><button id="demoFull">Toàn màn hình</button><button id="back">Về phần soát đề</button></div><div id="score" role="status"></div></section>
<div class="grid" id="layout"><div><div class="review-bar"><h2 id="reviewHeading" tabindex="-1">Soát nội dung câu hỏi</h2></div><div id="questions"></div></div>
<aside id="studentBoard" class="student-board" hidden aria-label="Bảng câu hỏi"><header><h3>Bảng câu hỏi</h3><strong id="studentCount" aria-live="polite">0/0</strong></header><div id="studentNumbers"></div><p>Đã làm · Chưa làm · Làm một phần · ⚑ Xem lại</p><button class="primary" id="boardSubmit">Nộp bài</button></aside>
</div></section></main>
<footer><div id="message" role="status" tabindex="-1">Chọn tệp Word để bắt đầu.</div><button id="tryBtn" disabled>${icon('play')}Làm thử</button><button id="publish" class="primary" disabled>${icon('send')}<span id="publishLabel">Đăng đề</span></button></footer>
`;scroll.append(template.content);
  shell.append(bar,scroll,scroll.querySelector('footer'));dialog.append(shell);surface.append(dialog);
  document.addEventListener('biobling-session-reset',()=>{
    if(dialog.open)dialog.close();
  });
  closeButton.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{if(dialog.open)return;const back=surface.getElementById('back');if(dialog.classList.contains('preview-taking'))back.click();trigger.focus();});
  (function(){'use strict';
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M='http://schemas.openxmlformats.org/officeDocument/2006/math';
const MAX=20*1024*1024;
const imageMark='\uFFFC';
const labels={mc:'Trắc nghiệm A–D',tf:'Đúng / Sai',short:'Trả lời ngắn',essay:'Tự luận'};
const fold=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
const norm=s=>s.replace(/\u00a0/g,' ').trim();
function readWordBlob(blob,signal,asUrl=false){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const reader=new FileReader();
    const cancel=()=>reader.abort();
    const finish=(fn,value)=>{signal?.removeEventListener('abort',cancel);fn(value);};
    reader.onload=()=>finish(resolve,reader.result);
    reader.onerror=()=>finish(reject,reader.error||Error('Không đọc được tệp Word.'));
    reader.onabort=()=>finish(reject,signal?.reason||new DOMException('Đã ngừng đọc Word.','AbortError'));
    signal?.addEventListener('abort',cancel,{once:true});
    try{if(asUrl)reader.readAsDataURL(blob);else reader.readAsArrayBuffer(blob);}
    catch(error){finish(reject,error);}
  });
}
function wordReadCheckpoint(signal){
  const now=()=>globalThis.performance?.now()??Date.now();
  let steps=0,until=now()+12;
  return ()=>{
    if((++steps&31)!==0)return;
    signal?.throwIfAborted();
    if(now()<until)return;
    return new Promise(resolve=>setTimeout(resolve,0)).then(()=>{
      signal?.throwIfAborted();until=now()+12;
    });
  };
}
async function zipRead(buffer,signal){
  signal?.throwIfAborted();
  const b=new Uint8Array(buffer), d=new DataView(buffer);
  const u16=i=>d.getUint16(i,true), u32=i=>d.getUint32(i,true);
  if(b.length>MAX||b.length<22)throw Error('File không phải DOCX hợp lệ hoặc quá 20 MB.');
  let end=b.length-22;
  while(end>=Math.max(0,b.length-65557) && !(u32(end)===0x06054b50&&end+22+u16(end+20)===b.length))end--;
  if(end<Math.max(0,b.length-65557)||u16(end+4)||u16(end+6)||u16(end+10)>3500)throw Error('Không mở được cấu trúc file Word.');
  let at=u32(end+16), total=0; const map=new Map(), decode=new TextDecoder();
  for(let i=0;i<u16(end+10);i++){
    if(at+46>end||u32(at)!==0x02014b50)throw Error('Danh mục DOCX bị lỗi.');
    const len=u16(at+28), next=at+46+len+u16(at+30)+u16(at+32);
    if(next>end)throw Error('Danh mục DOCX bị lỗi.');
    const name=decode.decode(b.subarray(at+46,at+46+len));
    const meta={method:u16(at+10),size:u32(at+24),packed:u32(at+20),offset:u32(at+42),flags:u16(at+8)};
    total+=meta.size;
    if(total>80*1024*1024||meta.size>MAX||map.has(name))throw Error('File Word vượt giới hạn giải nén hoặc có thành phần trùng.');
    map.set(name,meta); at=next;
  }
  return async function extract(name){
    signal?.throwIfAborted();
    const x=map.get(name); if(!x)return null;
    if(x.offset+30>end||(x.flags&1)||u32(x.offset)!==0x04034b50)throw Error('Thành phần Word bị lỗi hoặc mã hóa.');
    const start=x.offset+30+u16(x.offset+26)+u16(x.offset+28);
    if(start+x.packed>end)throw Error('Dữ liệu Word không đầy đủ.');
    const data=b.subarray(start,start+x.packed);
    if(x.method===0&&data.length===x.size)return data;
    if(x.method!==8)throw Error('Kiểu nén Word không được hỗ trợ.');
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const result=new Uint8Array(x.size); let p=0;
    const cancel=()=>{reader.cancel().catch(()=>{});};
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      for(;;){
        const {value,done}=await reader.read();
        signal?.throwIfAborted();if(done)break;
        if(p+value.length>x.size)throw Error('Thành phần Word vượt dung lượng khai báo.');
        result.set(value,p);p+=value.length;
      }
    }catch(e){await reader.cancel().catch(()=>{});throw e;}
    finally{signal?.removeEventListener('abort',cancel);reader.releaseLock();}
    if(p!==x.size)throw Error('Thành phần Word bị thiếu dữ liệu.');
    return result;
  };
}
function rowFromBlocks(blocks){
  return {blocks,text:blocks.map(b=>b.image?imageMark:b.text||'').join('')};
}
function bodyExists(blocks){
  return blocks.some(b=>b.image||b.text?.trim()||b.table?.some(r=>r.some(c=>bodyExists(c.blocks))));
}
function rangeBlocks(row,from=0,to=row.text.length){
  let end=0; const blocks=row.blocks||row.text.split(imageMark).flatMap((t,i)=>[
    ...(i?[{image:row.images?.[i-1]||null}]:[]),...(t?[{text:t}]:[])
  ]);
  const sliced=[];
  for(const b of blocks){
    const start=end; end+=b.image===undefined?(b.text||'').length:1;
    if(end<=from||start>=to)continue;
    if(b.image)sliced.push(b);
    else if(b.text)sliced.push({...b,text:b.text.slice(Math.max(0,from-start),Math.min(end,to)-start)});
  }
  return sliced;
}
// Symbols survive rangeBlocks() but stay out of the published exam and JSON export.
const mathGroup=Symbol('equation');
// Exercise sheets can restart numbering and mix formats under each "Dạng".
function numberTopicQuestions(out,sources){
  const counts={}, seen=new Set(), maps=[];
  for(const q of out.items){
    const source=sources.get(q);
    if(source.infer && q.type==='mc'){
      const prompt=fold(q.body.map(b=>b.text||' ').join(''));
      if(q.options.length===4 && source.lower==='abcd'){
        q.type='tf';
        for(const o of q.options)o.letter=o.letter.toLowerCase();
      }else if(!q.options.length){
        // Do not silently accept broken multiple choice questions or partial options.
        const mapTask=/\blap ban do (?:di truyen|nhiem sac the|gene)\b/.test(prompt);
        if(mapTask || /\b(?:bao nhieu|viet so tu nho den lon)\b/.test(prompt)){
          q.type='short';
          if(mapTask)maps.push(q);
        }
      }
    }
    const key=source.group+':'+q.type+':'+q.no;
    if(seen.has(key))out.duplicates.push(source.name+' · Câu '+q.no+' bị lặp trong cùng mục. Hãy kiểm tra số câu trong Word.');
    seen.add(key);
    counts[q.type]=(counts[q.type]||0)+1;
    q.no=counts[q.type];
    out.origins.set(q,{name:source.name,no:source.no});
  }
  if(maps.length)out.warnings.push('Câu '+maps.map(q=>q.no).join(', ')+' phần trả lời ngắn yêu cầu lập bản đồ. Hãy thống nhất cách ghi với học viên. Hệ thống so khớp đáp án bằng chữ, không chấm hình vẽ hoặc tự nhận ra thứ tự đảo ngược.');
}


function splitParts(paras){
  const out={items:[],warnings:[],extras:[]};let mode='mc',q=null,dest=null;
  const sources=new Map();
  let topic='',explicit=false;
  // Only classify illustrations automatically when a distinct lesson precedes an
  // explicit exercise heading. Keep anything after that boundary for review.
  let lesson=false, boundary=-1, sections=0;
  for(const [i,p] of paras.entries()){
    const title=fold(norm(p.text||''));
    if(/^cau\s*\d/.test(title))break;
    if(title.length>150)continue;
    if(/^(?:(?:phan|muc)\s+(?:i+|[1-3])[.:)]?\s+)?(?:cau\s+)?(?:trac nghiem|bai tap|luyen tap|cau hoi on tap)\b/.test(title)){
      if(lesson||sections>=2)boundary=i;
      break;
    }
    if(/^(?:[a-z][.)]\s*)?(?:ly thuyet|li thuyet|kien thuc can nho)\b/.test(title))lesson=true;
    if(/^phan\s+(i{1,3}|[1-3])[.:)]\s/.test(title))sections++;
  }
  function extra(blocks,index){
    const table=blocks[0]?.table;
    const title=table?fold(table.flat().map(c=>c.blocks.map(b=>b.text||'').join('')).join(' ')):'';
    const header=!out.items.length&&table&&!/cau\s*\d/.test(title)&&
      (/biobling/.test(title)&&/tai lieu|mon sinh|mentor/.test(title)||/thoi gian lam bai/.test(title)&&/ma de|de (thi|kiem tra|cuoi)/.test(title));
    const kind=header?'Bảng tiêu đề':table?'Bảng':blocks.some(b=>b.image)?'Hình':'Nội dung';
    const reason=header?'Tiêu đề':index<boundary?'Lý thuyết':'';
    out.extras.push({blocks,kind,reason,ignored:!!reason,index,after:out.items.at(-1)});
  }

  function append(target,blocks){
    if(!bodyExists(blocks))return;
    if(target.length)target.push({text:'\n'});
    target.push(...blocks);
  }
  function alphabet(){return q.type==='mc'?'ABCD':q.type==='tf'?'abcd':'';}
  function letterOf(c){return q.type==='mc'?c.toUpperCase():c.toLowerCase();}
  function newOption(letter){const op={letter,body:[]};q.options.push(op);dest=op.body;}
  for(const [index,para] of paras.entries()){
    if(para.table){
      if(!q){extra([{table:para.table}],index);continue;}
      const expected=alphabet().slice(q.options.length);
      const cells=para.table.flat().filter(c=>bodyExists(c.blocks));
      const labeled=cells.map(c=>{
        if(c.blocks.some(b=>b.table))return null;
        const row=rowFromBlocks(c.blocks);
        const match=/^\s*([A-Da-d])[.)](?=\s|\uFFFC|$)\s*/.exec(row.text);
        return match?{raw:match[1],letter:letterOf(match[1]),blocks:rangeBlocks(row,match[0].length)}:null;
      });
      if(expected && labeled.length===expected.length && labeled.every((v,i)=>v&&v.letter===expected[i]&&bodyExists(v.blocks))){
        for(const v of labeled){sources.get(q).lower+=v.raw;newOption(v.letter);append(dest,v.blocks);}
      }else append(dest,[{table:para.table}]);
      continue;
    }
    const text=para.text; const plain=norm(text).replaceAll(imageMark,''); const k=fold(plain);
    if(/^(dap an|huong dan cham)\b/.test(k)&&!/^cau\s/i.test(k)){
      out.warnings.push('Đã dừng đọc ở phần đáp án. Hãy dán đáp án vào ô riêng.');
      break;
    }
    if(/^[-–—\s]*het[-–—.\s]*$/.test(k))break;
    const heading=/^dang\s*(\d{1,3})\s*(?:[.:)–—-]|$)/.exec(k);
    if(heading && k.length<180 && !text.includes(imageMark)){
      topic='Dạng '+Number(heading[1]);
      q=null;dest=null;
      continue;
    }
    // A topic heading between complete questions is not part of option D.
    if(/^[a-d][.)]\s+cau hoi (ve|phan|chu de)\b/.test(k)&&k.length<140&&
       (!q||!alphabet()||q.options.length===4)&&!text.includes(imageMark)){
      q=null;dest=null;continue;
    }
    if(k.length<150&&!/^cau\s+\d/i.test(k)){
      let next=null;
      if(/^(?:(?:[a-z]|[ivx]+|\d+)[.):\-]\s*)?(?:cau hoi |bai tap )?tu luan\b|^(phan|muc)\b|^(trac nghiem|tu luan|dung\s*[/–-]?\s*sai|tra loi ngan)\b/.test(k)){
        if(/\btu luan\b|^phan\s+(iv|4)\s*[.:\-]?$/.test(k))next='essay';
        else if(/dung\s*[/–-]?\s*sai/.test(k))next='tf';
        else if(/tra loi ngan/.test(k))next='short';
        else if(/^phan\s+(iii|3)\b/.test(k))next='short';
        else if(/^phan\s+(ii|2)\b/.test(k))next='tf';
        else next='mc';
      }
      if(next){explicit=true;mode=next;q=null;dest=null;continue;}
    }
    const m=/^\s*Câu\s*(\d{1,4})\s*[.):\-]?\s*/iu.exec(text) ||
      (mode==='essay' && /^\s*Bài\s*(\d{1,4})\s*[.):\-]\s*/iu.exec(text));
    const start=m?m[0].length:0;
    if(m){
      q={id:out.items.length+1,type:mode,no:Number(m[1]),body:[],options:[]};
      sources.set(q,{name:topic||'Mở đầu',group:topic,no:q.no,infer:!!topic&&!explicit,lower:''});
      out.items.push(q);dest=q.body;
    }
    if(!q){if(text.includes(imageMark)||para.blocks?.some(b=>b.problem||b[mathGroup]))extra(para.blocks,index);continue;}
    if(!norm(text.slice(start)))continue;
    const expected=alphabet();
    if(!expected){append(dest,rangeBlocks(para,start));continue;}
    const marks=[...text.slice(start).matchAll(/(^[\t ]*|[\t ]*\t[\t ]*| {2,})([A-Da-d])[.)](?=\s|$|\uFFFC)\s*/g)];
    let from=start;
    for(const mark of marks){
      const letter=letterOf(mark[2]);
      if(expected[q.options.length]!==letter)continue;
      append(dest,rangeBlocks(para,from,start+mark.index));
      sources.get(q).lower+=mark[2];
      newOption(letter);from=start+mark.index+mark[0].length;
    }
    append(dest,rangeBlocks(para,from));
  }

  if(topic && out.items.some(item=>sources.get(item).group)){
    out.origins=new Map();
    out.duplicates=[];
    numberTopicQuestions(out,sources);
  }
  return out;
}
function shapeWarnings(items){
  const out={items,warnings:[]};
  const seen=new Set();
  for(const q of out.items){
    const key=q.type+':'+q.no;
    if(seen.has(key))out.warnings.push(labels[q.type]+': trùng số câu '+q.no+'.');
    seen.add(key);
    if((q.type==='mc'||q.type==='tf')&&(q.options.length!==4||q.options.some(o=>!bodyExists(o.body))))
      out.warnings.push(labels[q.type]+': câu '+q.no+' thiếu hoặc có lựa chọn trống ('+q.options.length+'/4 nhãn).');
    if(!bodyExists(q.body))out.warnings.push(labels[q.type]+': câu '+q.no+' chưa có nội dung.');
  }
  if(!out.items.length)out.warnings.push('Không tìm được câu nào. Hãy dùng nhãn “Câu 1.” trong Word.');
  return out.warnings;
}
function keys(raw, items, tf=false){
  let s=raw.toUpperCase().replace(/Đ/g,'D').trim();if(tf)s=s.replace(/([DS])\s+(?=[DS])/g,'$1');const map=new Map(), err=[];
  if(/\d/.test(s)){
    const re=tf?/(\d+)\s*[.:)\-]?\s*([DS]{4})(?![DS])/g:/(\d+)\s*[.:)\-]?\s*([ABCD])(?![ABCD])/g;
    const matches=[...s.matchAll(re)];
    if(s.replace(re,'').replace(/[\s,;]+/g,''))err.push('Có mục đáp án không đúng định dạng.');
    for(const m of matches){const n=Number(m[1]);if(map.has(n))err.push('Đáp án bị lặp ở câu '+n+'.');if(!items.some(q=>q.no===n))err.push('Không có câu số '+n+' trong phần này.');map.set(n,m[2]);}
  }else if(s){
    const value=s.replace(/[\s,;]+/g,'');
    const pattern=tf?/^[DS]+$/:/^[ABCD]+$/;
    if(!pattern.test(value))err.push('Có ký tự đáp án không hợp lệ.');
    else{
      const n=tf?4:1;
      if(value.length>items.length*n)err.push('Có đáp án thừa.');
      items.forEach((q,i)=>{const v=value.slice(i*n,i*n+n);if(v.length===n)map.set(q.no,v);});
    }
  }
  const missing=items.filter(q=>!map.has(q.no)).map(q=>q.no);
  if(missing.length)err.push('Thiếu đáp án câu '+missing.join(', ')+'.');
  return {map,err};
}
async function readDoc(buffer,signal,plain=false){
  const open=await zipRead(buffer,signal),decode=new TextDecoder(),checkpoint=wordReadCheckpoint(signal);
  const source=await open('word/document.xml');
  if(!source)throw Error('Không tìm thấy nội dung trong file Word.');
  function xml(bytes){
    if(!bytes)return null;
    const s=decode.decode(bytes);
    if(/<!DOCTYPE|<!ENTITY/i.test(s))throw Error('File có cấu trúc XML không hỗ trợ.');
    const doc=new DOMParser().parseFromString(s,'application/xml');
    if(doc.getElementsByTagName('parsererror').length)throw Error('Nội dung Word bị lỗi.');
    return doc;
  }
  const doc=xml(source), relDoc=xml(await open('word/_rels/document.xml.rels'));
  const rels=new Map(), imgs=new Map(), warnings=[];
  if(relDoc) for(const el of relDoc.getElementsByTagNameNS('*','Relationship')){
    if(el.getAttribute('TargetMode')!=='External')rels.set(el.getAttribute('Id'),el.getAttribute('Target'));
  }
  const body=doc.getElementsByTagNameNS(W,'body')[0];
  if(!body)throw Error('Không tìm thấy phần thân tài liệu.');
  async function img(id){
    const target=rels.get(id)||'', path=target.startsWith('/')?target.slice(1):'word/'+target.replace(/^\.\//,'');
    const mime=/\.png$/i.test(path)?'image/png':/\.jpe?g$/i.test(path)?'image/jpeg':null;
    if(!mime||!/^word\/media\/[^/\\]+$/.test(path))return null;
    // Several relationship IDs can reference the same embedded diagram.
    if(imgs.has(path))return imgs.get(path);
    if(imgs.size>=60)return null;
    const data=await open(path);
    if(!data?.length||data.length>4*1024*1024){imgs.set(path,null);return null;}
    const url=await readWordBlob(new Blob([data],{type:mime}),signal,true);
    imgs.set(path,url);return url;
  }
  let problemNumber=0, mathNumber=0, unsupported=0, numbering=0, tableWarning=0;
  const is=(e,name,ns=W)=>e?.namespaceURI===ns&&e.localName===name;
  const child=(e,name,ns=W)=>e?[...e.children].find(c=>is(c,name,ns)):undefined;
  const val=e=>e?.getAttributeNS(W,'val');
  const branch=e=>[...e.children].find(c=>c.localName==='Choice')||e.children[0];
  const on=e=>!!e&&!['0','false','off','none'].includes(String(val(e)||'').toLowerCase());
  function styleFor(pr, inherited={}){
    const style={...inherited};
    for(const [name,key] of [['b','bold'],['i','italic'],['u','underline']]){
      const n=child(pr,name);if(n){if(on(n))style[key]=true;else delete style[key];}
    }
    const va=val(child(pr,'vertAlign'));
    if(va==='superscript'||va==='subscript')style.vertical=va==='superscript'?'super':'sub';
    else if(va==='baseline')delete style.vertical;
    return style;
  }
  // Keep math in the editor's normal text/sup/sub format so the saved exam and review
  // use exactly the same notation. Never flatten unknown operators into their operands.
  function equation(el,style={},depth=0){
    if(!el||depth>32)return null;
    const n=el.localName;
    const text=t=>t?[{...style,text:t}]:[];
    const write=(...parts)=>parts.includes(null)?null:parts.flat();
    const properties=child(el,n+'Pr',M);
    const prop=(key,fallback)=>child(properties,key,M)?.getAttributeNS(M,'val')??fallback;
    const math=k=>child(el,k,M);
    const parse=(node,st=style)=>equation(node,st,depth+1);
    const value=k=>parse(math(k));
    const grouped=blocks=>{
      if(!blocks?.length)return null;
      const simple=blocks.every(b=>b.vertical||/^[\p{L}\p{N}.,′'∞]+$/u.test(b.text));
      return simple?blocks:write(text('('),blocks,text(')'));
    };
    const script=(k,vertical)=>{
      const part=math(k);
      if(!part)return null;
      if(style.vertical)return write(text(vertical==='sub'?'_(':'^('),parse(part),text(')'));
      return parse(part,{...style,vertical});
    };
    if(is(el,'rPr')||is(el,'proofErr')||is(el,'bookmarkStart')||is(el,'bookmarkEnd'))return [];
    if(is(el,'t'))return text(el.textContent);
    if(is(el,'r'))return write(...Array.from(el.children,c=>parse(c)));
    if(el.namespaceURI!==M)return null;
    if(n==='t')return text(el.textContent);
    if(n.endsWith('Pr')||n==='ctrlPr')return [];
    if(['sSup','sSub','sSubSup'].includes(n)){
      return write(value('e'),n==='sSup'?[]:script('sub','sub'),n==='sSub'?[]:script('sup','super'));
    }
    if(n==='sPre')return write(script('sup','super'),script('sub','sub'),value('e'));
    if(n==='f'){
      if(prop('type','bar')==='noBar')return null;
      return write(grouped(value('num')),text('/'),grouped(value('den')));
    }
    if(n==='rad'){
      const deg=math('deg');
      const hide=child(properties,'degHide',M);
      const show=deg?.textContent.trim()&&(!hide||/^(0|false|off)$/.test(prop('degHide','1')));
      return write(show?script('deg','super'):[],text('√('),value('e'),text(')'));
    }
    if(n==='d'||n==='eqArr'){
      const args=Array.from(el.children).filter(c=>is(c,'e',M));
      if(!args.length)return null;
      const parts=[];
      for(const arg of args){
        if(parts.length)parts.push(text(n==='d'?prop('sepChr','|'):'\n'));
        parts.push(parse(arg));
      }
      return n==='eqArr'?write(...parts):write(text(prop('begChr','(')),...parts,text(prop('endChr',')')));
    }
    if(n==='func')return write(value('fName'),text(' '),value('e'));
    if(n==='box'||n==='borderBox')return value('e');
    if(n==='limLow'||n==='limUpp')return write(value('e'),script('lim',n==='limLow'?'sub':'super'));
    if(n==='bar'||n==='acc'){
      const base=value('e');
      if(base?.length!==1||Array.from(base[0].text).length!==1)return null;
      const mark=n==='bar'?(prop('pos','bot')==='top'?'\u0305':'\u0332'):prop('chr','\u0302');
      return /^\p{M}$/u.test(mark)?[{...base[0],text:base[0].text+mark}]:null;
    }
    if(n==='nary'){
      const lim=(k,v)=>!math(k)?.textContent.trim()||/^(1|true|on)$/.test(prop(k+'Hide','0'))?[]:script(k,v);
      return write(text(prop('chr','∫')),lim('sub','sub'),lim('sup','super'),grouped(value('e')));
    }
    if(!['oMath','r','e','sup','sub','num','den','deg','lim','fName'].includes(n))return null;
    return write(...Array.from(el.children,c=>parse(c)));
  }
  function missing(kind,hint=''){
    return {text:'['+kind+' cần bổ sung]',problem:{kind,hint:hint.slice(0,130),id:++problemNumber}};
  }
  async function embeddedPreview(e){
    for(const p of e.getElementsByTagNameNS('*','imagedata')){
      const id=p.getAttributeNS(R,'id');
      if(id){const src=await img(id);if(src)return src;}
    }
    return null;
  }


  async function paragraph(p){
    if(child(child(p,'pPr'),'numPr'))numbering++;
    const ans=[];let tokens=[];
    const push=()=>{ans.push(rowFromBlocks(tokens));tokens=[];};
    async function walk(e,style,depth=0){
      const pause=checkpoint();if(pause)await pause;
      if(depth>70){unsupported++;return;}
      const n=e.localName;
      if(is(e,'oMath',M)){
        const result=equation(e,style);
        if(result?.length){
          mathNumber++;
          for(const block of result)block[mathGroup]=mathNumber;
          tokens.push(...result);
        }else tokens.push(missing('Công thức',e.textContent.trim()));
        return;
      }
      if(is(e,'object')){
        const src=await embeddedPreview(e);
        tokens.push(src?{image:src}:missing('Đối tượng Word'));return;
      }
      if(is(e,'r'))style=styleFor(child(e,'rPr'),style);
      if(is(e,'t')){tokens.push({text:e.textContent,...style});return;}
      if(is(e,'tab')){tokens.push({text:'\t'});return;}
      if(is(e,'br')||is(e,'cr')){push();return;}
      if(is(e,'noBreakHyphen')){tokens.push({text:'‑',...style});return;}
      if(is(e,'pPr')||is(e,'rPr')||is(e,'del')||is(e,'moveFrom'))return;
      if(n==='AlternateContent'){const c=branch(e);if(c)await walk(c,style,depth+1);return;}
      if(n==='blip'||n==='imagedata'){
        const id=e.getAttributeNS(R,n==='blip'?'embed':'id'), src=id?await img(id):null;
        if(src)tokens.push({image:src});
        else tokens.push(missing('Hình ảnh'));
        return;
      }
      for(const c of e.children)await walk(c,style,depth+1);
    }
    await walk(p,styleFor(child(child(p,'pPr'),'rPr')));push();
    return ans;
  }
  const positive=(v,min=0,max=128)=>Math.min(max,Math.max(min,Number.isInteger(Number(v))?Number(v):min));
  async function table(t,depth){
    const result=[];let active=new Map();
    for(const tr of [...t.children].filter(c=>is(c,'tr'))){
      const row=[], next=new Map();
      let col=positive(val(child(child(tr,'trPr'),'gridBefore')));
      for(let i=0;i<col;i++)row.push({blocks:[]});
      for(const tc of [...tr.children].filter(c=>is(c,'tc'))){
        const cfg=child(tc,'tcPr'), span=positive(val(child(cfg,'gridSpan')),1);
        const vm=child(cfg,'vMerge'), restart=val(vm)==='restart';
        const previous=active.get(col);
        const blocks=[];
        for(const part of await collect(tc,depth+1)){
          if(!part.table&&!bodyExists(part.blocks))continue;
          if(blocks.length)blocks.push({text:'\n'});
          blocks.push(...(part.table?[{table:part.table}]:part.blocks));
        }
        if(vm&&!restart&&previous&&previous.width===span){
          if(bodyExists(blocks)){
            tableWarning++;
            previous.cell.blocks.push({text:'\n'},...blocks);
          }
          previous.cell.rowspan=(previous.cell.rowspan||1)+1;
          next.set(col,previous);
        }else{
          if(vm&&!restart)tableWarning++;
          const cell={blocks};
          if(span>1)cell.colspan=span;
          row.push(cell);
          if(vm)next.set(col,{cell,width:span});
        }
        col+=span;
      }
      result.push(row);active=next;
    }
    return result;
  }
  async function collect(container,depth=0){
    if(depth>24){unsupported++;return [];}
    const result=[];
    for(const c of container.children){
      const pause=checkpoint();if(pause)await pause;
      if(is(c,'p')||is(c,'oMath',M)||is(c,'oMathPara',M)){
        for(const row of await paragraph(c))result.push(row);
      }
      else if(is(c,'tbl'))result.push({table:await table(c,depth)});
      else if(['sdt','sdtContent','ins','customXml','Choice','Fallback'].includes(c.localName))result.push(...await collect(c,depth+1));
      else if(c.localName==='AlternateContent'){const selected=branch(c);if(selected)result.push(...await collect(selected,depth+1));}
    }
    return result;
  }
  const paras=await collect(body);
  if(plain){
    if(unsupported||problemNumber)throw Error('Có hình hoặc công thức Word chưa đọc được. Hãy xuất PDF để giữ nguyên bố cục.');
    return paras;
  }
  signal?.throwIfAborted();
  const all=paras.map(p=>p.text||'').join('\n');
  const parsed=splitParts(paras);
  if(unsupported)warnings.push('Tệp có nội dung lồng quá sâu. Hãy đơn giản hóa các bảng lồng nhau trong Word rồi nhập lại.');
  if(tableWarning)warnings.push('Có ô gộp bất thường, hãy kiểm tra lại bố cục bảng.');
  if(numbering)warnings.push('Có đánh số tự động của Word. Nếu câu bị thiếu, hãy gõ nhãn “Câu 1.” trực tiếp trong tài liệu.');
  return {...parsed, warnings:[...warnings,...parsed.warnings], mediaIncomplete:!!unsupported,
    code:/mã\s*đề(?:\s*thi)?\s*[:.]?\s*([A-Za-z0-9_.-]{1,20})/iu.exec(all)?.[1]?.replace(/[.]$/, '')||'',
    minutes:/(\d{1,3})\s*phút/iu.exec(all)?.[1]||''};
}
if(typeof module!=='undefined')module.exports={zipRead,splitParts,keys,readDoc};
readPlain=readDoc;



const $=id=>surface.getElementById(id);
let state=null, stamp=0, student=false, scored=false,wordRead=null;
function cancelWordRead(){const read=wordRead;wordRead=null;read?.abort();}
let answers={}, marks=new Set(), previewClock=null, previewDeadline=0;
function roster(type){return state?.items.filter(q=>q.type===type)||[];}
let lastCode='',lastName='',timeSet=false;
$('minutes').addEventListener('input',()=>timeSet=true);
let editing=null, saving=false, dirty=false;
const selected=()=>Array.from($('classes').querySelectorAll('input:checked'),x=>x.value);
function message(s,error=false){
  $('message').textContent=s;
  $('message').classList.toggle('error',error);
}
function populateClasses(ids){
  $('classPicker').open=false;
  $('classes').replaceChildren();
  for(const c of classDatabase){
    const label=make('label','class-chip'),check=make('input');
    check.type='checkbox';check.value=String(c.id);check.checked=ids.includes(check.value);
    label.append(check,document.createTextNode(c.name));$('classes').append(label);
  }
  if(!classDatabase.length)$('classes').textContent='Chưa có lớp học. Hãy tạo lớp trước khi đăng.';
  $('selectAll').disabled=!classDatabase.length;
}
const usingDocs=()=>$('linked').open;
const docFields=['docMc','docTf','docSa'];
function docAnswers(){
  const [rawMcq,rawTf,rawSa]=docFields.map(id=>$(id).value.trim());
  const {mcqKeys,tfKeys,saKeys,errors}=parseExamAnswerKeys(rawMcq,rawTf,rawSa);
  const counts=[mcqKeys,tfKeys,saKeys].map(part=>Object.keys(part).length);
  const total=counts.reduce((a,b)=>a+b,0);
  if(total>200||[mcqKeys,tfKeys,saKeys].some(part=>Object.keys(part).some(n=>+n>999)))
    errors.push('Tối đa 200 câu, đánh số từ 1 đến 999.');
  if(Object.values(saKeys).some(v=>v.length>300))errors.push('Mỗi đáp án ngắn tối đa 300 ký tự.');
  const summary=counts[0]+' trắc nghiệm · '+counts[1]+' đúng/sai · '+counts[2]+' trả lời ngắn';
  $('docAudit').className=errors.length?'error':'hint';
  $('docAudit').textContent=errors.join(' ')||(total?summary:'Nhập đáp án cho các phần có trong đề.');
  return {answers:{rawMcq,rawTf,rawSa,mcqKeys,tfKeys,saKeys},total,errors};
}
const canReplaceKeys=()=>!docFields.some(id=>$(id).value.trim())||confirm('Thay các đáp án đã nhập ở phần liên kết?');
$('copyWordKeys').onclick=()=>{
  if(!state||!grading().valid||!canReplaceKeys())return;
  const g=grading();
  for(const [i,key] of ['mc','tf','sa'].entries()){
    $(docFields[i]).value=Array.from(g[key].map,([n,v])=>n+': '+(key==='tf'?v.replaceAll('D','Đ'):v)).join('\n');
  }
  dirty=true;syncSettings();
};
$('docPreset').onclick=()=>{
  if(!canReplaceKeys())return;
  fillAdminPreset18_4_6();
  ['inpAdminMcqKeys','inpAdminTfKeys','inpAdminSaKeys'].forEach((id,i)=>$(docFields[i]).value=document.getElementById(id).value);
  if(!timeSet)$('minutes').value=document.getElementById('inpAdminExamTime').value;
  dirty=true;syncSettings();
};
$('linked').ontoggle=()=>{
  if(!dialog.open||editing)return;
  if(usingDocs()){
    backToKeys.hidden=true;
    $('copyWordKeys').hidden=!state||!grading().valid;
    if(!$('code').value.trim())$('code').value=lastCode='BIO_'+Date.now().toString(36).toUpperCase();
    $('docUrl').focus({preventScroll:true});
  }
  syncSettings();
  if(!usingDocs()&&!state)message('Chọn tệp Word để bắt đầu.');
  scroll.scrollTop=0;
};
const pointIds=['pointsMcq','pointsSa','points1','points2','points3','points4'];
const formatPoints=v=>Number(v.toFixed(2)).toLocaleString('vi-VN');
function loadPoints(exam){
  const count=k=>Object.keys(exam?.[k]||{}).length;
  const legacy=exam&&!(count('mcqKeys')===18&&count('tfKeys')===4&&count('saKeys')===6);
  const s=exam?.scoring||{mcq:0.25,sa:legacy?1:0.25,tfPoints:[0.1,0.25,0.5,1]};
  [s.mcq,s.sa,...s.tfPoints].forEach((v,i)=>$(pointIds[i]).value=String(v).replace('.',','));
}
$('resetPoints').onclick=()=>{loadPoints();dirty=true;syncSettings();};
function readPoints(){
  const values=pointIds.map(id=>{
    const raw=$(id).value.trim();
    return /^(?:\d+([.,]\d{1,2})?|[.,]\d{1,2})$/.test(raw)?Number(raw.replace(',','.')):NaN;
  });
  let bad=values.findIndex(v=>!Number.isFinite(v)||v>1000);
  let error='Nhập từ 0 đến 1000 điểm, tối đa 2 chữ số thập phân.';
  if(bad<0){
    bad=values.findIndex((v,i)=>i>2&&v<values[i-1]);
    error='Điểm đúng nhiều ý hơn phải bằng hoặc cao hơn mức trước.';
  }
  pointIds.forEach((id,i)=>$(id).setAttribute('aria-invalid',String(i===bad)));
  return {bad:pointIds[bad],error,scoring:{mcq:values[0],sa:values[1],tfPoints:values.slice(2)}};
}
function paintPoints(){
  const {bad,error,scoring:s}=readPoints();
  const docs=usingDocs(),keys=docs?docAnswers().answers:null;
  const n=(part,key)=>docs?Object.keys(keys[key]).length:roster(part).length;
  const mc=n('mc','mcqKeys'),tf=n('tf','tfKeys'),sa=n('short','saKeys');
  const auto=mc*s.mcq+tf*s.tfPoints[3]+sa*s.sa;
  const written=!docs&&roster('essay').length;
  const max=written?$('essayMax').valueAsNumber:0;
  const total=$('pointsTotal'),hint=$('pointsHint');
  $('pointsPanel').hidden=!!written&&!mc&&!tf&&!sa;
  total.textContent=bad?'Cần sửa':$('practice').checked?'Không tính điểm':!mc&&!tf&&!sa?'Điều chỉnh':written&&(!max||!$('essayMax').validity.valid)?'Chờ điểm tối đa':'Tối đa '+formatPoints(auto+max)+' đ';
  hint.classList.toggle('error',!!bad);
  hint.textContent=bad?error:[mc&&'Trắc nghiệm '+formatPoints(mc*s.mcq),tf&&'Đúng/sai '+formatPoints(tf*s.tfPoints[3]),sa&&'Trả lời ngắn '+formatPoints(sa*s.sa),written&&max>0&&'Tự luận '+formatPoints(max)].filter(Boolean).join(' · ')||'Mỗi câu tính theo mức điểm đã chọn. Đúng 0 ý được 0 điểm.';
  return bad?null:auto;
}
function essaySettings(){
  const auto=paintPoints();
  const n=roster('essay').length;
  $('essayPanel').hidden=!n||usingDocs();
  if(!n||usingDocs())return true;
  if(auto===null){$('essayScale').textContent='Kiểm tra lại thang điểm.';return true;}
  const max=$('essayMax').valueAsNumber;
  const valid=Number.isFinite(max)&&$('essayMax').validity.valid;
  $('essayLabel').textContent='Tự luận · '+n+' câu · Điểm tối đa cả phần';
  $('essayScale').textContent=$('practice').checked?'Luyện tập không ghi điểm.':valid?
    'Thang điểm tối đa '+formatPoints(auto+max)+' ('+formatPoints(auto)+' tự động + '+formatPoints(max)+' tự luận).':
    'Phần chấm tự động tối đa '+formatPoints(auto)+' điểm. Nhập điểm tối đa phần tự luận.';
  return valid;
}
function syncSettings(){
  const hidden=$('studentHidden').checked;
  $('publishLabel').textContent=freeImport?'Dùng đề này':hidden?'Lưu và ẩn':editing?.studentHidden?'Mở đề cho lớp':editing?'Lưu thay đổi':'Đăng đề';
  $('publicationHint').textContent=hidden?'Chỉ giảng viên thấy đề. Khi đến buổi học, chọn “Mở đề” trong mục Đề đang ẩn.':'Học sinh các lớp được giao sẽ thấy đề ngay khi lưu.';
  const essayValid=essaySettings();
  const free=$('unlimited').checked;
  $('minutes').disabled=free;
  surface.querySelectorAll('[data-time]').forEach(b=>{
    b.disabled=free;b.setAttribute('aria-pressed',String(!free&&b.dataset.time===$('minutes').value));
  });
  const n=selected().length;
  const first=$('classes').querySelector('input:checked');
  $('classTotal').textContent=n===1?first.parentElement.textContent:n?n+' lớp':'Chọn lớp';
  $('classTotal').title=$('classTotal').textContent;
  $('classCount').textContent='Đã chọn '+n+'/'+classDatabase.length+' lớp';
  $('selectAll').textContent=n&&n===classDatabase.length?'Bỏ chọn':'Chọn tất cả';
  $('tryBtn').hidden=usingDocs();
  $('publish').disabled=saving||(!state&&!usingDocs());
  if(usingDocs()){
    const {total,errors}=docAnswers();
    if(errors.length)return message('Kiểm tra lại đáp án trong đề liên kết.',true);
    if(!safeWebUrl($('docUrl').value))return message('Dán liên kết Google Docs hoặc PDF.');
    if(!total)return message('Nhập đáp án để đăng đề.');
    return message(n? n+' lớp · '+total+' câu · '+(free?'Vô hạn':$('minutes').value+' phút'):'Chọn lớp để đăng đề.');
  }
  if(!state)return;
  const g=grading();
  if(state.pendingCount)return message('Còn '+state.pendingCount+' mục cần xử lý trong phần nhập Word.',true);
  if(state.structural||state.mediaIncomplete)return message('Sửa các vị trí được liệt kê trong Word rồi chọn lại tệp.',true);
  if(!essayValid)return message('Nhập điểm tối đa cho phần tự luận.',true);
  if(!g.valid)return message('Điền đủ đáp án để làm thử hoặc đăng đề.');
  if(freeImport)return message('Kho miễn phí · '+state.items.length+' câu · Đã nhập đủ đáp án.');
  if(!n)return message('Đã nhập đủ đáp án. Chọn lớp để đăng đề.');
  message(n+' lớp · '+state.items.length+' câu · '+(free?'Vô hạn':$('minutes').value+' phút')+($('practice').checked?' · Luyện tập':' · Tính điểm'));
}
function shortKeys(){
  const map=new Map(),err=[],items=roster('short');
  for(const line of $('keySa').value.split(/\r?\n/).filter(x=>x.trim())){
    const match=/^\s*(\d+)\s*[:.)]\s*(.+?)\s*$/.exec(line);
    if(!match||!match[2].trim()||match[2].length>300||map.has(+match[1])||!items.some(q=>q.no===+match[1])){
      err.push('Kiểm tra số câu và đáp án trên từng dòng.');break;
    }
    map.set(+match[1],match[2].trim());
  }
  const missing=items.filter(q=>!map.has(q.no));
  if(missing.length)err.push('Thiếu đáp án câu '+missing.map(q=>q.no).join(', ')+'.');
  return {map,err};
}
function renderIssues(){
  const paper=state, list=$('issueList'), summary=$('readSummary'), log=$('readList');
  list.replaceChildren();log.replaceChildren();
  const structure=[...(paper.duplicates||[]),...shapeWarnings(paper.items)];
  paper.structural=structure.length>0;
  paper.warnings=[...paper.sourceWarnings,...structure];
  $('warnings').replaceChildren(...paper.warnings.map(w=>make('li','',w)));
  const pending=[], formulas=new Map(), extras=paper.extras||[];
  const location=q=>labels[q.type]+' · Câu '+q.no;
  function scan(q,blocks,where){
    for(const b of blocks){
      if(b.problem)pending.push({b,q,where});
      if(b[mathGroup]){
        if(!formulas.has(b[mathGroup]))formulas.set(b[mathGroup],{q,where,blocks:[]});
        formulas.get(b[mathGroup]).blocks.push(b);
      }
      b.table?.forEach((row,i)=>row.forEach((cell,j)=>scan(q,cell.blocks,where+' · Hàng '+(i+1)+', ô '+(j+1))));
    }
  }
  for(const q of paper.items){
    scan(q,q.body,location(q));
    for(const op of q.options)scan(q,op.body,location(q)+(q.type==='tf'?' · Ý ':' · Phương án ')+op.letter);
  }
  const unresolved=extras.filter(x=>!x.ignored&&!x.target);
  paper.pendingCount=pending.length+unresolved.length;
  $('warnBox').hidden=!paper.warnings.length&&!paper.pendingCount;
  $('warnings').hidden=!paper.warnings.length;
  $('issueTitle').textContent=paper.pendingCount?paper.pendingCount+' mục cần xử lý':paper.structural?'Sửa trong Word rồi nhập lại':'Lưu ý khi nhập đề';
  const action=(label,fn,primary=false)=>{
    const button=make('button',primary?'btn primary':'btn',label);
    button.type='button';button.onclick=fn;return button;
  };
  const jump=node=>{
    if(!node)return;
    node.scrollIntoView({block:'center'});node.focus({preventScroll:true});
  };
  function refresh(){
    dirty=true;renderIssues();show();syncSettings();
  }
  for(const {q,b,where} of pending){
    const {problem:p}=b;
    const card=make('div','adjust'), controls=make('div','adjust-actions');
    const prompt=make('p','',p.kind+' chưa đọc được. Đối chiếu với Word rồi nhập nội dung hoặc chọn ảnh chụp phần này.');
    card.append(make('strong','',where),prompt);
    if(p.hint)card.append(make('p','hint','Ký tự nhận được (chưa có bố cục) · '+p.hint));
    const input=make('input');input.type='text';input.placeholder='Nhập nội dung thay thế';input.dataset.repair=p.id;
    input.setAttribute('aria-label','Nội dung thay thế tại '+where);
    input.value=p.draft||'';input.oninput=()=>{p.draft=input.value;};
    const error=make('span','error');error.setAttribute('role','alert');
    const replace=block=>{
      if(state!==paper||b.problem!==p||saving||student)return;
      delete b.text;delete b.problem;Object.assign(b,block);
      refresh();jump($('student-card-'+q.id));
    };
    const file=make('input');file.type='file';file.accept='image/png,image/jpeg';file.hidden=true;
    file.onchange=async()=>{
      const f=file.files[0];if(!f)return;
      file.value='';
      if(!/^image\/(png|jpeg)$/.test(f.type)||f.size>1024*1024){error.textContent='Chọn ảnh PNG hoặc JPG tối đa 1 MB.';return;}
      const reader=new FileReader();
      reader.onload=async()=>{
        const img=new Image();img.src=reader.result;
        try{await img.decode();replace({image:img.src});}catch{error.textContent='Ảnh bị lỗi. Hãy chọn ảnh khác.';}
      };
      reader.onerror=()=>{error.textContent='Không đọc được ảnh.';};reader.readAsDataURL(f);
    };
    controls.append(input,action('Thay nội dung',()=>{
      if(!input.value.trim()){error.textContent='Hãy nhập nội dung hoặc chọn ảnh.';input.focus();return;}
      replace({text:input.value.trim()});
    },true),file,action('Chọn ảnh',()=>file.click()),action('Xem vị trí',()=>jump($('questions').querySelector('[data-issue="'+p.id+'"]'))));
    card.append(controls,error);list.append(card);
  }
  for(const {q,where,blocks} of formulas.values()){
    const row=make('div','math-result'), math=make('strong','prose');
    content(math,blocks);
    row.append(make('span','',where),math,action('Xem câu',()=>jump($('student-card-'+q.id))));
    log.append(row);
  }
  const numbers=new Map();
  for(const [i,x] of extras.entries()){
    const number=(numbers.get(x.kind)||0)+1;numbers.set(x.kind,number);
    const resolved=x.ignored||x.target;
    const card=make(resolved?'details':'div','adjust');
    const position=x.after?'Sau '+location(x.after):'Trước câu đầu tiên';
    const status=x.target?'Đã gắn vào '+location(x.target):x.ignored?(x.reason||'Đã bỏ qua'):position;
    card.append(make(resolved?'summary':'strong','',x.kind==='Bảng tiêu đề'&&status==='Tiêu đề'?'Bảng tiêu đề':x.kind+' '+number+' · '+status));
    if(!resolved)card.append(make('p','','Nếu câu hỏi cần nội dung này, hãy chọn câu để gắn. Nếu đây là lý thuyết hoặc tiêu đề, chọn Bỏ qua.'));
    const view=make('div','prose extra-preview');content(view,x.blocks);card.append(view);
    const controls=make('div','adjust-actions');
    if(x.target){
      controls.append(action('Xem câu',()=>jump($('student-card-'+x.target.id))),action('Gỡ khỏi câu',()=>{
        x.target.body=x.target.body.filter(b=>!x.attached.includes(b));
        x.target=null;x.attached=null;x.ignored=!!x.reason;refresh();
      }));
    }else{
      const select=make('select');select.setAttribute('aria-label','Gắn '+x.kind.toLowerCase()+' '+number+' vào câu');
      select.add(new Option('Chọn câu…',''));
      for(const q of paper.items)select.add(new Option(location(q),String(q.id)));
      select.value=x.choice||'';select.onchange=()=>{select.setCustomValidity('');x.choice=select.value;};
      controls.append(select,action('Gắn vào câu',()=>{
        const q=paper.items.find(v=>String(v.id)===select.value);
        if(!q){select.setCustomValidity('Hãy chọn câu cần gắn.');select.focus();select.reportValidity();return;}
        x.attached=[...x.blocks,{text:'\n'}];x.target=q;x.ignored=false;
        const offset=extras.slice(0,i).filter(y=>y.target===q).reduce((n,y)=>n+y.attached.length,0);
        q.body.splice(offset,0,...x.attached);refresh();jump($('student-card-'+q.id));
      },true));
      if(!x.ignored)controls.append(action('Bỏ qua',()=>{x.ignored=true;refresh();}));
      else if(!x.reason)controls.append(action('Khôi phục',()=>{x.ignored=false;refresh();}));
    }
    card.append(controls);(resolved?log:list).append(card);
  }
  const notes=[];
  if(formulas.size)notes.push('Đã đọc '+formulas.size+' công thức');
  const omitted=extras.filter(x=>x.ignored);
  if(omitted.length){
    const n=omitted.filter(x=>x.kind==='Hình').length,t=omitted.filter(x=>x.kind.startsWith('Bảng')).length;
    const types=[n&&n+' hình',t&&t+' bảng',omitted.length>n+t&&(omitted.length-n-t)+' mục khác'].filter(Boolean);
    notes.push('Đã tách '+types.join(', ')+(omitted.some(x=>x.reason==='Lý thuyết')?' ở phần mở đầu':''));
  }
  const attached=extras.filter(x=>x.target).length;
  if(attached)notes.push('Đã gắn '+attached+' mục');
  summary.hidden=!notes.length;
  summary.querySelector('summary').textContent=notes.join(' · ')+' · Xem lại';
}

function displayWordNumbers(paper){
  const panel=$('wordNumbers'),rows=$('numberRows');
  panel.hidden=!paper.origins?.size;
  panel.open=false;
  rows.replaceChildren();
  if(panel.hidden)return;
  const range=(a,b)=>a===b?String(a):a+'–'+b;
  for(const type of Object.keys(labels)){
    const group=roster(type);
    if(!group.length)continue;
    const runs=[];
    for(const q of group){
      const origin=paper.origins.get(q);
      const prev=runs.at(-1);
      if(prev && prev.name===origin.name && prev.last+1===origin.no){
        prev.last=origin.no;
        prev.end=q.no;
      }else runs.push({name:origin.name,first:origin.no,last:origin.no,start:q.no,end:q.no});
    }
    rows.append(make('strong','',labels[type]));
    for(const r of runs){
      const line=make('div','number-line');
      line.append(make('span','','Câu '+range(r.start,r.end)),make('span','',r.name+' · Câu '+range(r.first,r.last)));
      rows.append(line);
    }
  }
}


function showPaper(parsed,name,mc='',tf='',sa=''){
  state=parsed;student=false;scored=false;answers={};
  parsed.sourceWarnings=parsed.warnings;
  displayWordNumbers(parsed);
  $('filename').textContent=name;$('editor').classList.add('loaded');
  $('chooseLabel').textContent='Đổi tệp';
  $('fileHelp').textContent=parsed.items.length+' câu hỏi';
  for(const [type,prefix,field,examples] of [
    ['mc','mc','keyMc',['A','B','C']],['tf','tf','keyTf',['ĐSSĐ','SĐĐS']],['short','sa','keySa',['0,25','12']]
  ]){
    const group=roster(type);
    const sequential=group.every((q,i)=>q.no===group[0].no+i);
    $(prefix+'Range').textContent=group.length&&sequential?' · Câu '+group[0].no+(group.length>1?'–'+group.at(-1).no:''):'';
    $(field).placeholder=group.slice(0,examples.length).map((q,i)=>q.no+': '+examples[i]).join(type==='short'?'\n':'   ');
  }
  $('keyMc').value=mc;$('keyTf').value=tf;$('keySa').value=sa;
  refreshGeneKeys();
  $('mcField').hidden=!roster('mc').length;$('tfField').hidden=!roster('tf').length;$('saField').hidden=!roster('short').length;
  $('mcCount').textContent=roster('mc').length;$('tfCount').textContent=roster('tf').length;
  $('essayMax').value=editing?.essayMax||'';
  $('essayCount').textContent=roster('essay').length;$('essayCount').parentElement.hidden=!roster('essay').length;
  $('otherCount').textContent=roster('short').length;
  renderIssues();
  $('answerPanel').hidden=$('result').hidden=false;
  show();syncSettings();
}
prepareEditor=async exam=>{
  cancelWordRead();
  const request=++stamp;
  timeSet=false;editing=exam||null;state=null;dirty=false;
  $('editor').classList.remove('loaded');
  $('filename').textContent='Kéo thả tệp Word vào đây';
  $('fileHelp').textContent='Định dạng .docx · Tối đa 20 MB';
  $('chooseLabel').textContent='Chọn tệp Word';
  $('notice').classList.remove('error');
  $('formatHelp').open=$('readSummary').open=false;
  backToKeys.hidden=true;
  $('notice').textContent=exam?'Đang lấy nội dung đề…':'';
  $('result').hidden=$('answerPanel').hidden=true;
  $('tryBtn').disabled=true;
  $('questions').replaceChildren();
  loadPoints(exam);$('pointsPanel').open=false;
  const linkEdit=!!exam&&exam.format!=='word'&&!exam.wordId;
  $('linked').hidden=!!freeImport||!!exam&&!linkEdit;$('linked').open=linkEdit;
  $('linked').querySelector('summary').hidden=linkEdit;
  $('docUrl').value=linkEdit?(exam.rawDocsUrl||exam.embedUrl||''):'';
  for(const id of docFields)$(id).value='';
  if(linkEdit){
    const keys=(map,fmt=String)=>Object.entries(map||{}).map(([k,v])=>k+': '+fmt(v)).join('\n');
    $('docMc').value=keys(exam.mcqKeys||exam.keys)||exam.rawMcq||exam.rawKeys||'';
    $('docTf').value=keys(exam.tfKeys,v=>Array.from('abcd',k=>v[k]).join(''))||exam.rawTf||'';
    $('docSa').value=keys(exam.saKeys)||exam.rawSa||'';
    $('copyWordKeys').hidden=true;
  }
  title.textContent=linkEdit?'Chỉnh sửa đề liên kết':exam?'Chỉnh sửa đề Word':'Thêm đề thi mới';
  for(const element of [$('classPicker'),$('publicationChoice'),$('practice').parentElement,$('deadline').parentElement,$('code').parentElement])element.hidden=!!freeImport;
  if(freeImport)title.textContent='Nhập đề cho kho miễn phí';
  $('studentHidden').checked=!!exam?.studentHidden;
  $('code').disabled=!!exam;$('code').value=exam?.code||'';
  $('title').value=exam?.title||freeImport?.title||'';$('minutes').value=exam?.timeLimit||45;
  $('practice').checked=!!exam?.practiceOnly;$('unlimited').checked=!!exam?.isUnlimited;
  $('deadline').value=exam?toDateTimeLocalValue(exam.deadline):'';
  populateClasses(exam?getAssignedClassIds(exam,true):[String(currentExamClassFilter)]);
  syncSettings();message(exam?'Đang mở đề…':'Chọn tệp Word để bắt đầu.');
  scroll.scrollTop=0;
  $('modeNotice').hidden=true;
  if(linkEdit){syncSettings();return;}
  if(!exam){
    try{
      const status=await BioBling.call('/health');
      if(request===stamp&&dialog.open&&!status.wordExams){
        $('modeNotice').hidden=false;
        $('modeNotice').textContent='Máy chủ hiện chỉ hỗ trợ đăng bằng liên kết Google Docs hoặc PDF.';
      }
    }catch{/* A transient failure does not prevent editing or retrying a save. */}
    return;
  }
  const controller=wordRead=new AbortController();
  try{
    const data=await BioBling.call('/exam/word/read',{code:exam.code,revision:exam.revision},{signal:controller.signal});
    if(controller.signal.aborted||request!==stamp||!dialog.open)return;
    const keys=(o,format)=>Object.entries(o||{}).map(([n,v])=>n+': '+format(v)).join('\n');
    showPaper({items:data.wordItems,warnings:[]},exam.title,keys(exam.mcqKeys,String),keys(exam.tfKeys,v=>['a','b','c','d'].map(k=>v[k]).join('')),keys(exam.saKeys,String));
    $('notice').textContent='Thay tệp nếu cần đổi câu hỏi. Các lượt đã bắt đầu giữ nguyên phiên bản cũ.';
  }catch(e){if(!controller.signal.aborted&&request===stamp&&dialog.open){message(e.message,true);$('notice').textContent='Chưa mở được đề.';}}
  finally{if(wordRead===controller)wordRead=null;}
};
function closeEditor(){
  if(saving||dirty&&!confirm('Đóng và bỏ thay đổi chưa đăng?'))return;
  cancelWordRead();dialog.close();
}
closeButton.onclick=closeEditor;
dialog.oncancel=e=>{if(!student){e.preventDefault();closeEditor();}else{e.preventDefault();endStudent();}};
dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  const callback=freeImport?.done;freeImport=null;callback?.(null);
  cancelWordRead();stamp++;state=null;
  for(const id of ['readList','issueList','questions','docAudit'])$(id).replaceChildren();
  for(const id of ['keyMc','keyTf','keySa','docUrl',...docFields])$(id).value='';
});
$('selectAll').onclick=()=>{
  const all=selected().length===classDatabase.length;
  $('classes').querySelectorAll('input').forEach(el=>el.checked=!all);dirty=true;syncSettings();
};
surface.querySelectorAll('[data-time]').forEach(b=>b.onclick=()=>{timeSet=true;$('minutes').value=b.dataset.time;dirty=true;syncSettings();});
$('editor').addEventListener('input',()=>{dirty=true;syncSettings();});
$('publish').onclick=async()=>{
  if(saving||(!state&&!usingDocs())||student||!requireAdmin())return;
  const invalid=(key,msg)=>{
    const el=$(key);el.scrollIntoView({block:'center'});el.focus({preventScroll:true});message(msg,true);
  };
  const {scoring,bad,error}=readPoints();
  if(bad){$('pointsPanel').open=true;return invalid(bad,error);}
  const code=freeImport?'free_import':$('code').value.trim(), name=$('title').value.trim(), targetClassIds=selected(),time=Number($('minutes').value);
  const isUnlimited=$('unlimited').checked,deadline=$('deadline').value;
  const link=usingDocs()?safeWebUrl($('docUrl').value):'';
  let answerData;
  if(usingDocs()){
    if(!link)return invalid('docUrl','Dùng liên kết HTTPS hợp lệ.');
    const {answers,total,errors}=docAnswers();
    if(errors.length)return invalid('docAudit','Kiểm tra lại đáp án trước khi đăng.');
    if(!total)return invalid('docMc','Hãy nhập ít nhất một đáp án.');
    answerData=answers;
  }else{
    const g=grading();
    if(state.pendingCount)return invalid('warnBox','Hãy xử lý '+state.pendingCount+' mục trước khi đăng.');
    if(state.structural||state.mediaIncomplete)return invalid('warnBox','Cần sửa phần bị thiếu trước khi đăng.');
    if(!essaySettings())return invalid('essayMax','Điểm tự luận phải lớn hơn 0, tối đa 2 chữ số thập phân.');
    if(state.items.length>200||state.items.some(q=>q.no<1||q.no>999))return invalid('filename','Tối đa 200 câu, đánh số từ 1 đến 999.');
    if(!g.valid){state.showMissing=true;update();return invalid(g.mc.err.length?'keyMc':g.tf.err.length?'keyTf':'keySa','Vui lòng kiểm tra các đáp án còn thiếu hoặc sai định dạng.');}
    answerData={mcqKeys:Object.fromEntries(g.mc.map),saKeys:Object.fromEntries(g.sa.map),
      tfKeys:Object.fromEntries([...g.tf.map].map(([n,v])=>[n,Object.fromEntries(Array.from('abcd',(k,i)=>[k,v[i]==='D'?'Đ':'S']))])),
      rawMcq:$('keyMc').value.trim(),rawTf:$('keyTf').value.trim(),rawSa:$('keySa').value.trim()};
  }
  if(!name)return invalid('title','Nhập tên đề.');
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(code))return invalid('code','Mã đề chỉ gồm chữ không dấu, số, dấu gạch ngang và gạch dưới.');
  if(!freeImport&&!editing&&examsList.some(e=>e.code===code))return invalid('code','Mã đề đã tồn tại. Hãy chọn mã khác.');
  if(!freeImport&&!targetClassIds.length){
    $('classPicker').open=true;
    return invalid('classToggle','Chọn ít nhất một lớp nhận đề.');
  }
  if(!isUnlimited&&(!Number.isInteger(time)||time<1||time>600))return invalid('minutes','Thời lượng phải từ 1 đến 600 phút.');
  if(!$('deadline').validity.valid||deadline&&!(Date.parse(deadline+':00+07:00')>Date.now()))return invalid('deadline','Hạn nộp phải ở tương lai theo giờ Việt Nam.');
  const exam={code,title:name,targetClassIds,targetClassId:targetClassIds[0],timeLimit:isUnlimited?45:time,isUnlimited,practiceOnly:$('practice').checked,deadline,
    ...answerData,scoring,studentHidden:$('studentHidden').checked};
  if(link){
    exam.rawDocsUrl=link;
    exam.embedUrl=convertDocsToPreview(exam.rawDocsUrl)||exam.rawDocsUrl;
  }
  if(!link&&roster('essay').length){
    exam.essayNumbers=roster('essay').map(q=>q.no);
    exam.essayMax=$('essayMax').valueAsNumber;
  }
  const payload={exam,creating:!editing,revision:editing?.revision,...(link?{}:{items:state.items})};
  if(new Blob([JSON.stringify(payload)]).size>(link?400000:2400000))return message('Đề quá lớn. Hãy nén ảnh hoặc dùng liên kết tài liệu.',true);
  if(freeImport){
    if(link||exam.essayNumbers)return message('Hãy nhập tệp Word chỉ gồm các phần chấm tự động.',true);
    const done=freeImport.done;freeImport=null;
    dirty=false;dialog.close();done(payload);return;
  }
  const rooms=classDatabase.filter(c=>targetClassIds.includes(String(c.id))).map(c=>c.name);
  if(rooms.length!==targetClassIds.length)return message('Danh sách lớp đã thay đổi, hãy mở lại.',true);
  if(!confirm((exam.studentHidden?'Lưu và ẩn ':editing?.studentHidden?'Mở đề ':editing?'Cập nhật ':'Đăng ')+name+' ('+code+') cho '+rooms.join(', ')+'?\n'+(isUnlimited?'Vô hạn':time+' phút')+(deadline?' · Đến '+deadline.replace('T',' '):'')+(exam.practiceOnly?' · Luyện tập':' · Tính điểm')+(exam.studentHidden?'\nHọc sinh sẽ không thấy đề này trên BioBling.':link?'\nHọc viên sẽ đọc tài liệu tại liên kết đã nhập.':'')+(!link&&state?.driveOriginal&&globalThis.BioDrive?.backupOn()?'\nĐề Word gốc sẽ được sao lưu vào Drive riêng của quản trị viên.':'')+'\nĐã kiểm tra đề không chứa đáp án?'))return;
  saving=true;$('publish').disabled=true;scroll.inert=true;closeButton.disabled=$('tryBtn').disabled=true;message('Đang lưu đề…');
  try{
    const support=await BioBling.call('/health');
    if((exam.studentHidden||editing?.studentHidden)&&!support.examPublication)throw Error('Máy chủ chưa hỗ trợ ẩn đề. Đề chưa được lưu.');
    if(!support.customScoring){
      // Older Workers ignore unknown fields. Only publish when their scoring is identical.
      const [mc,tf,sa]=[exam.mcqKeys,exam.tfKeys,exam.saKeys].map(v=>Object.keys(v).length);
      const oldSa=mc===18&&tf===4&&sa===6?0.25:1;
      if((mc&&scoring.mcq!==0.25)||(tf&&scoring.tfPoints.some((v,i)=>v!==[0.1,0.25,0.5,1][i]))||(sa&&scoring.sa!==oldSa)){
        throw Error('Máy chủ chưa hỗ trợ thang điểm này. Đề chưa được lưu.');
      }
      delete exam.scoring;
    }
    if(exam.essayNumbers && !support.essayGrading)throw Error('Máy chủ chưa bật tính năng chấm tự luận. Đề chưa được đăng.');
    if(!link&&state?.driveOriginal&&support.driveSync){
      const source=state.driveOriginal;
      const check=()=>{if(state?.driveOriginal!==source||!saving)throw Error('Phiên đăng đề đã thay đổi.');};
      const bytes=new Uint8Array(await source.arrayBuffer());
      check();payload.driveTicket=await BioDrive.stage('docx',source.name,bytes,text=>message(text),check);
      check();message('Đang lưu đề…');
    }
    const data=await BioBling.call(link?'/exam/save':'/exam/word/save',payload);
    if(data.exam?.code!==code||!!data.exam.studentHidden!==exam.studentHidden||!link&&!data.exam?.wordId||exam.scoring&&!data.exam?.scoring)throw Error('Máy chủ chưa xác nhận đề. Kiểm tra danh sách trước khi thử lại.');
    if(data.backupQueued===false)safeAlert('Đề đã đăng nhưng bản gốc chưa vào hàng đợi sao lưu. Hãy giữ lại tệp và báo quản trị viên.');
    dirty=false;dialog.close();
    showToast(exam.studentHidden?'Đã lưu '+code+' trong mục Đề đang ẩn.':(editing?'Đã cập nhật ':'Đã đăng ')+code+' cho '+rooms.join(', '));
    try{await BioBling.refresh({after:true});selectExamClassFilter(targetClassIds[0]);}
    catch{showToast('Đã lưu đề. Hãy tải lại danh sách để xem.');}
  }catch(e){
    if(e.status===404&&!link&&!editing){message('Máy chủ chưa hỗ trợ lưu trực tiếp tệp Word. Hãy chọn Tạo bằng Google Docs hoặc PDF.',true);$('linked').scrollIntoView({block:'center'});}
    else message(e.message||'Chưa lưu được đề. Hãy thử lại.',true);
  }finally{saving=false;scroll.inert=false;closeButton.disabled=false;$('publish').disabled=!state&&!usingDocs();$('tryBtn').disabled=!state||!grading().valid;}
};


function grading(){
  const mc=keys($('keyMc').value,roster('mc')), tf=keys($('keyTf').value,roster('tf'),true);
  const sa=shortKeys();return {mc,tf,sa,valid:!state.pendingCount&&!state.mediaIncomplete&&!state.structural&&state.items.length>0&&!mc.err.length&&!tf.err.length&&!sa.err.length};
}
function update(){
  if(!state)return;
  const g=grading();
  let count=0;
  for(const [type,key,field] of [['mc','mc','keyMc'],['tf','tf','keyTf'],['short','sa','keySa']]){
    const group=roster(type), part=g[key];
    count+=group.filter(q=>part.map.has(q.no)).length;
    const issues=part.err.filter(e=>!e.startsWith('Thiếu đáp án'));
    const missing=group.filter(q=>!part.map.has(q.no)).map(q=>q.no);
    if(missing.length&&($(field).value.trim()||state.showMissing)){
      issues.push('Thiếu câu '+missing.slice(0,5).join(', ')+(missing.length>5?' và '+(missing.length-5)+' câu khác':'')+'.');
    }
    $(key+'Error').textContent=issues.join(' ');
    $(field).setAttribute('aria-invalid',String(!!issues.length));
  }
  $('keyProgress').textContent=count+'/'+(state.items.length-roster('essay').length)+' đáp án tự động';
  $('tryBtn').disabled=!g.valid;
  $('export').disabled=!g.valid;
  surface.querySelectorAll('[data-key]').forEach(el=>{
    const [typ,num,letter,index]=el.dataset.key.split('/');
    const key=g[typ].map.get(+num);
    const right=typ==='tf'?key?.[+index]==='D':key===letter;
    el.classList.toggle('right',!!right);
    if(typ==='tf')el.querySelector('.badge').textContent=key?key[+index]==='D'?'Đúng':'Sai':'';
  });
}
function stopPreviewTimer(){clearInterval(previewClock);previewClock=null;}
function paintPreviewTime(){
  const time=$('demoTimer');if(!previewDeadline){time.textContent='Vô hạn';time.classList.remove('urgent');return;}
  const secs=Math.max(0,Math.ceil((previewDeadline-Date.now())/1000));
  time.textContent=String(Math.floor(secs/60)).padStart(2,'0')+':'+String(secs%60).padStart(2,'0');
  time.classList.toggle('urgent',secs<=60);
  if(secs===0){stopPreviewTimer();if(student&&!scored)$('submit').click();}
}
function startPreviewTimer(){
  stopPreviewTimer();const m=$('unlimited').checked?0:Number($('minutes').value);
  previewDeadline=m>0?Date.now()+Math.min(600,m)*60000:0;paintPreviewTime();
  if(previewDeadline)previewClock=setInterval(paintPreviewTime,1000);
}
const tagFlag=()=>{
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','gold-flag');
  const path=document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d','M5 21V3m0 1c4-3 9 3 14 0v10c-5 3-10-3-14 0');
  svg.append(path);return svg;
};
function leavePreviewFullscreen(){
  if(document.fullscreenElement===document.documentElement&&window.__bioblingPreviewFullscreen){
    window.__bioblingPreviewFullscreen=false;
    document.exitFullscreen?.().catch(()=>{});
  }
}
function questionStatus(q){
  const entries=q.type==='short'?[answers[q.id]?.trim()]:q.type==='mc'?[answers[q.id]]:q.type==='tf'?q.options.map((_,i)=>answers[q.id+'/'+i]):[];
  const done=entries.filter(Boolean).length;
  return !done?'blank':done===entries.length?'done':'partial';
}
function refreshBoard(){
  if(!student)return;
  const items=state.items.filter(q=>q.type==='mc'||q.type==='tf'||q.type==='short');
  const done=items.filter(q=>questionStatus(q)==='done').length;
  $('studentCount').textContent=done+'/'+items.length;
  for(const q of items){
    const b=$('board-'+q.id), status=questionStatus(q);
    if(!b)continue;
    b.classList.toggle('done',status==='done');b.classList.toggle('partial',status==='partial');b.classList.toggle('marked',marks.has(q.id));
    const icon=b.querySelector('.gold-flag');if(icon)icon.toggleAttribute('hidden',!marks.has(q.id));
    b.setAttribute('aria-label',labels[q.type]+', câu '+q.no+': '+({done:'Đã làm',partial:'Làm một phần',blank:'Chưa làm'}[status])+(marks.has(q.id)?', đã đánh dấu':''));
  }
}
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => {
    $('layout').style.setProperty('--board-top', ($('student').offsetHeight + 12) + 'px');
  }).observe($('student'));
}
function buildBoard(){
  const grid=$('studentNumbers');grid.replaceChildren();
  for(const type of ['mc','tf','short','essay']){
    const qs=roster(type);if(!qs.length)continue;
    grid.append(make('h4','',labels[type]));const row=make('div','board-grid');
    for(const q of qs){const b=make('button','board-number',String(q.no));b.type='button';b.id='board-'+q.id;const icon=tagFlag();icon.setAttribute('hidden','');b.append(icon);
      b.onclick=()=>{const card=$('student-card-'+q.id);card.style.scrollMarginTop=getComputedStyle($('student')).position==='sticky'?($('student').offsetHeight+12)+'px':'12px';card.scrollIntoView({block:'start'});card.focus({preventScroll:true});};
      row.append(b);}
    grid.append(row);
  }
  refreshBoard();
}
function openGeneWriter(q){
  if(student||saving)return;
  const modal=make('dialog','gene-writer');
  const heading=make('h2','','Viết kiểu gen liên kết');
  modal.setAttribute('aria-label',heading.textContent);
  const target=make('select'),editor=make('textarea'),preview=make('div','prose gene-sample');
  const upper=make('input'),lower=make('input');
  const alert=make('div','error');alert.setAttribute('role','alert');
  const parts=[];
  function addParts(blocks,name){
    let i=0,count=0;
    do {
      const start=i;
      while(i<blocks.length && typeof blocks[i].text==='string'&&!blocks[i].problem)i++;
      if(i>start||!blocks.length){
        const original=blocks.slice(start,i).map(b=>b.text).join('');
        const title=name+(count?' · Đoạn '+(count+1):'');
        const option=make('option','',title);
        option.value=String(parts.length);target.append(option);
        parts.push({blocks,start,end:i,original,value:original,title});
        count++;
      }
      i++;
    }while(i<blocks.length);
    if(!count){
      const option=make('option','',name+' · Sau hình/bảng');
      option.value=String(parts.length);target.append(option);
      parts.push({blocks,start:i,end:i,original:'',value:'',title:name});
    }
  }
  addParts(q.body,'Câu '+q.no+' · Đề bài');
  for(const op of q.options)addParts(op.body,(q.type==='tf'?'Ý ':'Phương án ')+op.letter);
  function button(label,fn,primary=false){
    const b=make('button',primary?'btn primary':'btn',label);
    b.type='button';b.onclick=fn;return b;
  }
  const active=()=>parts[target.selectedIndex];
  function paint(){
    const part=active(),value=editor.value,previous=part.value;
    if(!part.draft)part.draft=part.blocks.slice(part.start,part.end);
    if(value!==previous){
      // Keep superscripts, subscripts and other original runs outside this edit.
      let left=0,right=0;
      while(left<previous.length && previous[left]===value[left])left++;
      while(right<Math.min(previous.length,value.length)-left && previous.at(-right-1)===value.at(-right-1))right++;
      const row=rowFromBlocks(part.draft);
      const middle=value.slice(left,value.length-right);
      const before=rangeBlocks(row,0,left),after=rangeBlocks(row,previous.length-right);
      const replaced=new Set(rangeBlocks(row,left,previous.length-right).map(b=>b[mathGroup]).filter(Boolean));
      if(before.at(-1)?.[mathGroup]===after[0]?.[mathGroup])replaced.add(before.at(-1)?.[mathGroup]);
      for(const b of [...before,...after])if(replaced.has(b[mathGroup]))delete b[mathGroup];
      part.draft=[...before,...(middle?[{text:middle}]:[]),...after];
      part.value=value;
    }
    alert.textContent='';
    preview.replaceChildren();content(preview,part.draft);
  }
  function selectPart(){
    editor.value=active().value;
    editor.setSelectionRange(editor.value.length,editor.value.length);
    paint();
  }
  target.onchange=selectPart;
  editor.oninput=paint;
  for(const field of [upper,lower,editor]){
    field.spellcheck=false;field.autocapitalize='off';
  }
  upper.placeholder='AB';lower.placeholder='ab';
  upper.maxLength=lower.maxLength=12;
  upper.setAttribute('aria-label','Nhiễm sắc thể trên');
  lower.setAttribute('aria-label','Nhiễm sắc thể dưới');
  const pair=make('div','gene-input');pair.append(upper,lower);
  const insert=button('Chèn kiểu gen',()=>{
    const a=upper.value.trim(),b=lower.value.trim();
    const value=a+'/'+b;
    const match=linkedPairs(value)[0];
    if(!match||match.top!==a||match.bottom!==b){
      alert.textContent='Nhập hai hàng alen tương ứng, ví dụ Ab và aB.';
      return;
    }
    editor.setRangeText(value,editor.selectionStart,editor.selectionEnd,'end');
    editor.focus();paint();
  });
  function save(){
    for(const part of parts){
      if(part.value!==part.original && !part.value.trim() && part.original.trim()){
        alert.textContent='Không thể để trống '+part.title+'.';return;
      }
    }
    // Work backwards so earlier indexes survive edits after an image or a table.
    for(const {blocks,start,end,original,value,draft} of parts.slice().reverse()){
      if(original===value)continue;
      blocks.splice(start,end-start,...draft);
    }
    modal.close();
    dirty=true;renderIssues();show();syncSettings();
    $('student-card-'+q.id)?.focus({preventScroll:true});
  }
  const tools=make('div','gene-tools');tools.append(pair,insert);
  const actions=make('div','gene-buttons');
  actions.append(button('Hủy',()=>modal.close()),button('Lưu vào đề',save,true));
  const label=(text,control)=>{const l=make('label','',text);l.append(control);return l;};
  modal.append(heading,label('Vị trí',target),
    label('Gõ AB/ab hoặc chọn đoạn cần thay rồi nhập hai hàng bên dưới',editor),
    tools,alert,make('strong','','Xem trước'),preview,actions);
  modal.onclose=()=>modal.remove();
  dialog.append(modal);selectPart();modal.showModal();editor.focus();
}


function show(){
  const region=$('questions');region.replaceChildren();
  for(const type of Object.keys(labels)){
    const qs=roster(type);if(!qs.length)continue;
    region.append(make('h3','part',labels[type]+' · '+qs.length));
    if(type==='essay')region.append(make('p','essay-note',$('practice').checked?'Phần tự luận làm trên giấy, không tính điểm.':essayNote));
    for(const q of qs){
      const card=make('article','question');
      card.id='student-card-'+q.id;card.tabIndex=-1;
      const head=make('div','question-head');head.append(make('div','qtag','CÂU '+q.no));card.append(head);
      const origin=state.origins?.get(q);
      if(!student&&origin)head.append(make('span','hint','Word · '+origin.name+' · Câu '+origin.no));
      if(!student){
        const writer=make('button','gene-write','Viết kiểu gen');
        writer.type='button';
        writer.setAttribute('aria-label','Viết kiểu gen liên kết · '+labels[type]+' · Câu '+q.no);
        writer.onclick=()=>openGeneWriter(q);
        head.append(writer);
      }
      if(student&&!scored&&['mc','tf','short'].includes(q.type)){
        const flag=make('button','review-flag');flag.type='button';
        const paint=()=>{const marked=marks.has(q.id);flag.replaceChildren(tagFlag(),document.createTextNode(marked?'Đã đánh dấu':'Xem lại sau'));
          flag.setAttribute('aria-pressed',String(marked));flag.setAttribute('aria-label',(marked?'Bỏ đánh dấu':'Đánh dấu xem lại')+' '+labels[q.type]+', câu '+q.no);};
        flag.onclick=()=>{if(marks.has(q.id))marks.delete(q.id);else marks.add(q.id);paint();refreshBoard();};paint();head.append(flag);
      }
      const body=make('div','prose');content(body,q.body);card.append(body);
      const optionList=make('div',student&&type==='mc'?'student-mcq':'');
      q.options.forEach((op,i)=>{
        const row=make('div','option');
        row.append(make('span','letter',op.letter.toUpperCase()));
        const text=make('div','prose');content(text,op.body);row.append(text);
        if(!student){row.dataset.key=[type,q.no,op.letter,i].join('/');if(type==='tf')row.append(make('span','badge',''));}
        else if(!scored){
          const choices=type==='mc'?[op.letter]:['D','S'];
          const group=make('div','choices');
          choices.forEach(val=>{
            const key=q.id+(type==='tf'?'/'+i:'');
            const name=type==='mc'?'Chọn '+val:val==='D'?'Đúng':'Sai';
            const label=make('label','pick'), box=make('input');
            box.type='radio';box.name='q'+key;box.value=val;box.checked=answers[key]===val;
            box.setAttribute('aria-label','Câu '+q.no+(type==='tf'?' ý '+op.letter:'')+': '+name);
            box.addEventListener('change',()=>{answers[key]=val;refreshBoard();});label.append(box,document.createTextNode(name));group.append(label);
          });
          row.append(group);
        }else{
          const g=grading()[type].map.get(q.no);
          const given=answers[q.id+(type==='tf'?'/'+i:'')];
          if(type==='mc'){row.classList.toggle('right',g===op.letter);if(given===op.letter)row.append(make('span','badge','Bạn chọn'));}
          else {row.classList.toggle('right',!!given&&given===g?.[i]);row.append(make('span','badge','Đáp án: '+(g?.[i]==='D'?'Đúng':'Sai')));}
        }
        optionList.append(row);
      });
      card.append(optionList);
      if(student&&type==='short'){
        const input=make('input');input.type='text';input.maxLength=300;input.placeholder='Nhập câu trả lời';input.setAttribute('aria-label','Trả lời ngắn câu '+q.no);
        input.value=answers[q.id]||'';input.disabled=scored;
        input.oninput=()=>{answers[q.id]=input.value;refreshBoard();};card.append(input);
        geneAnswerPreview(input,card);
        if(scored){
          const key=make('p','hint');content(key,[{text:'Đáp án: '+grading().sa.map.get(q.no)}]);card.append(key);
        }
      }

      region.append(card);
    }
  }
  if(!student)update();else buildBoard();
}
async function start(file){
  cancelWordRead();
  const my=++stamp,controller=wordRead=new AbortController(),signal=controller.signal;
  $('readSummary').open=false;
  $('readList').replaceChildren();$('issueList').replaceChildren();
  $('editor').classList.remove('loaded');
  $('filename').textContent='Kéo thả tệp Word vào đây';
  $('fileHelp').textContent='Định dạng .docx · Tối đa 20 MB';
  $('chooseLabel').textContent='Chọn tệp Word';
  $('notice').classList.remove('error');
  $('notice').textContent='Đang đọc nội dung Word…';
  $('result').hidden=true;
  if(student)endStudent();
  state=null;$('publish').disabled=$('tryBtn').disabled=true;$('answerPanel').hidden=true;message('Đang đọc tệp…');
  try{
    if(!/\.docx$/i.test(file.name))throw Error('Hãy chọn file Word .docx. PDF, ảnh scan và .doc cũ chưa được hỗ trợ.');
    if(file.size>MAX)throw Error('File vượt quá 20 MB.');
    const parsed=await readDoc(await readWordBlob(file,signal),signal);
    if(signal.aborted||my!==stamp||!dialog.open)return;
    if(!editing){
      if(!$('title').value.trim()||$('title').value===lastName)$('title').value=lastName=file.name.replace(/\.docx$/i,'').replace(/[_-]/g,' ');
      if(!$('code').value.trim()||$('code').value===lastCode)$('code').value=lastCode=parsed.code||'BIO_'+Date.now().toString(36).toUpperCase();
      if(parsed.minutes&&!timeSet)$('minutes').value=parsed.minutes;
    }
    dirty=true;
    $('notice').textContent='';
    showPaper(parsed,file.name);
    Object.defineProperty(state,'driveOriginal',{value:file,configurable:true});
  }catch(e){if(!signal.aborted&&my===stamp&&dialog.open){state=null;$('notice').classList.add('error');$('notice').textContent=e.message||'Không đọc được Word.';message($('notice').textContent,true);syncSettings();}}
  finally{if(wordRead===controller)wordRead=null;}
}
function save(data,name,type){
  const a=make('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
$('jumpReview').onclick=()=>{
  $('reviewHeading').scrollIntoView({block:'start'});$('reviewHeading').focus({preventScroll:true});
};
backToKeys.onclick=()=>{
  $('keysHeading').scrollIntoView({block:'center'});$('keysHeading').focus({preventScroll:true});
};
if(window.IntersectionObserver){
  const reviewObserver=new IntersectionObserver(()=>{
    backToKeys.hidden=!state||student||usingDocs()||$('result').hidden||$('answerPanel').getBoundingClientRect().bottom>scroll.getBoundingClientRect().top;
  },{root:scroll,threshold:0});
  reviewObserver.observe($('answerPanel'));
}
$('downloadSample').href=trigger.dataset.wordSample||'word-import-sample.docx';
$('file').onchange=e=>{if(e.target.files[0])start(e.target.files[0]);e.target.value='';};
for(const name of ['dragenter','dragover','dragleave','drop'])$('drop').addEventListener(name,e=>{
  e.preventDefault();$('drop').classList.toggle('active',name==='dragenter'||name==='dragover');
  if(name==='drop'&&e.dataTransfer.files[0])start(e.dataTransfer.files[0]);
});
const refreshGeneKeys=geneAnswerPreview($('keySa'),$('saField'),true);
$('keySa').oninput=$('keyMc').oninput=$('keyTf').oninput=update;
$('demoFull').onclick=()=>{if(!document.fullscreenElement)document.documentElement.requestFullscreen?.().then(()=>{window.__bioblingPreviewFullscreen=true;}).catch(()=>{});else leavePreviewFullscreen();};
$('export').onclick=()=>{
  if(!grading().valid)return;
  const g=grading(), v={scoring:readPoints().scoring,format:'biobling-import-preview-v1',title:$('title').value,code:$('code').value,minutes:Number($('minutes').value)||null,items:state.items,warnings:state.warnings,answerKeys:{mc:[...g.mc.map],tf:[...g.tf.map],sa:[...g.sa.map]}};
  save(JSON.stringify(v,null,2),'BioBling-De-nhap.json','application/json');
};
$('tryBtn').onclick=()=>{
  if(usingDocs()||!state||!grading().valid)return;
  student=true;scored=false;answers={};marks=new Set();
  const dialog=$('student').closest('dialog');if(dialog)dialog.classList.add('preview-taking');
  document.body.classList.add('bb-offline-taking');
  if(!document.fullscreenElement&&document.documentElement.requestFullscreen){
    document.documentElement.requestFullscreen().then(()=>{if(student)window.__bioblingPreviewFullscreen=true;else document.exitFullscreen?.().catch(()=>{});}).catch(()=>{});
  }
  startPreviewTimer();
$('teacher').hidden=true;$('student').hidden=false;$('studentBoard').hidden=false;$('layout').classList.add('is-student');$('score').textContent='';$('submit').hidden=false;$('boardSubmit').disabled=false;
  $('studentName').textContent=$('title').value||'Đề thử';show();$('student').scrollIntoView({block:'start'});
};
function endStudent(){student=false;scored=false;stopPreviewTimer();leavePreviewFullscreen();document.body.classList.remove('bb-offline-taking');$('student').closest('dialog')?.classList.remove('preview-taking');$('student').hidden=true;$('studentBoard').hidden=true;$('layout').classList.remove('is-student');$('teacher').hidden=false;if(state)show();}
$('back').onclick=endStudent;
$('boardSubmit').onclick=()=>$('submit').click();
$('submit').onclick=()=>{
  const g=grading();let correct=0,total=0,unanswered=0,points=0;
  const {scoring:s,bad}=readPoints();
  for(const q of state.items){
    if(q.type==='short'){total++;const a=answers[q.id]?.trim();if(!a)unanswered++;else if(normalizeShortExamAnswer(a)===normalizeShortExamAnswer(g.sa.map.get(q.no))){correct++;points+=s.sa;}}
    if(q.type==='mc'){total++;if(!answers[q.id])unanswered++;if(answers[q.id]===g.mc.map.get(q.no)){correct++;points+=s.mcq;}}
    if(q.type==='tf'){
      const before=correct;
      q.options.forEach((o,i)=>{const a=answers[q.id+'/'+i];total++;if(!a)unanswered++;if(a===g.tf.map.get(q.no)?.[i])correct++;});
      if(correct>before)points+=s.tfPoints[correct-before-1];
    }
  }
  scored=true;stopPreviewTimer();$('submit').hidden=true;$('boardSubmit').disabled=true;
  $('score').textContent=total?'Đúng '+correct+'/'+total+' mục'+(unanswered?' · Bỏ trống '+unanswered:'')+(bad||$('practice').checked?'':' · Điểm tự động '+formatPoints(points)+' / '+formatPoints(paintPoints()))+(roster('essay').length?' · Tự luận do mentor chấm.':''):'Tự luận do mentor chấm sau khi nhận ảnh.';
  show();$('student').scrollIntoView({block:'start'});
};

})();
 }
 if(!previewOnly&&!dialog.open){dialog.showModal();prepareEditor(editTarget);}
}
})();
