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
function installWordRoom(){
  if(typeof window.prepareExamRoom!=='function')return;
  const fonts=document.createElement('link');
  fonts.rel='stylesheet';
  fonts.href='https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@500;600;700&family=Noto+Sans:wght@400;500;600;700&display=swap';
  document.head.append(fonts);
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

let dialog,closeButton,prepareEditor,editTarget;
window.editWordExam=exam=>{editTarget=exam;trigger.click();editTarget=null;};
trigger.addEventListener('click', () => {
 if (trigger.closest('#adminExamBtnContainer') && (currentUser?.role !== 'admin'||currentUser.status!=='approved')) return;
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
button.link{font-size:13px;color:var(--green);background:none;border-color:transparent;padding:6px}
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
  <button class="link" id="downloadSample">${icon('download')}Tải mẫu Word</button>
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
  dialog.addEventListener('close',()=>{const back=surface.getElementById('back');if(dialog.classList.contains('preview-taking'))back.click();trigger.focus();});
  (function(){'use strict';
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M='http://schemas.openxmlformats.org/officeDocument/2006/math';
const MAX=20*1024*1024;
const imageMark='\uFFFC';
const labels={mc:'Trắc nghiệm A–D',tf:'Đúng / Sai',short:'Trả lời ngắn',essay:'Tự luận'};
const fold=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
const norm=s=>s.replace(/\u00a0/g,' ').trim();
async function zipRead(buffer){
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
    const x=map.get(name); if(!x)return null;
    if(x.offset+30>end||(x.flags&1)||u32(x.offset)!==0x04034b50)throw Error('Thành phần Word bị lỗi hoặc mã hóa.');
    const start=x.offset+30+u16(x.offset+26)+u16(x.offset+28);
    if(start+x.packed>end)throw Error('Dữ liệu Word không đầy đủ.');
    const data=b.subarray(start,start+x.packed);
    if(x.method===0&&data.length===x.size)return data;
    if(x.method!==8)throw Error('Kiểu nén Word không được hỗ trợ.');
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const result=new Uint8Array(x.size); let p=0;
    try{for(;;){const {value,done}=await reader.read();if(done)break;if(p+value.length>x.size)throw Error('Thành phần Word vượt dung lượng khai báo.');result.set(value,p);p+=value.length;}}
    catch(e){await reader.cancel().catch(()=>{});throw e;}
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
async function readDoc(buffer){
  const open=await zipRead(buffer), decode=new TextDecoder();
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
    if(imgs.has(id))return imgs.get(id);
    const target=rels.get(id)||'', path=target.startsWith('/')?target.slice(1):'word/'+target.replace(/^\.\//,'');
    const mime=/\.png$/i.test(path)?'image/png':/\.jpe?g$/i.test(path)?'image/jpeg':null;
    const data=mime&&/^word\/media\/[^/\\]+$/.test(path)&&await open(path);
    if(!data||!data.length||data.length>4*1024*1024||imgs.size>=60){imgs.set(id,null);return null;}
    const url=await new Promise((yes,no)=>{const f=new FileReader();f.onload=()=>yes(f.result);f.onerror=no;f.readAsDataURL(new Blob([data],{type:mime}));});
    imgs.set(id,url);return url;
  }
  let problemNumber=0, mathNumber=0, unsupported=0, numbering=0, tableWarning=0;
  const paras=[];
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
      if(is(c,'p')||is(c,'oMath',M)||is(c,'oMathPara',M))result.push(...await paragraph(c));
      else if(is(c,'tbl'))result.push({table:await table(c,depth)});
      else if(['sdt','sdtContent','ins','customXml','Choice','Fallback'].includes(c.localName))result.push(...await collect(c,depth+1));
      else if(c.localName==='AlternateContent'){const selected=branch(c);if(selected)result.push(...await collect(selected,depth+1));}
    }
    return result;
  }
  paras.push(...await collect(body));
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



const $=id=>surface.getElementById(id);
let state=null, stamp=0, student=false, scored=false;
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
  $('publishLabel').textContent=hidden?'Lưu và ẩn':editing?.studentHidden?'Mở đề cho lớp':editing?'Lưu thay đổi':'Đăng đề';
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
  $('linked').hidden=!!exam&&!linkEdit;$('linked').open=linkEdit;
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
  $('studentHidden').checked=!!exam?.studentHidden;
  $('code').disabled=!!exam;$('code').value=exam?.code||'';
  $('title').value=exam?.title||'';$('minutes').value=exam?.timeLimit||45;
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
  try{
    const data=await BioBling.call('/exam/word/read',{code:exam.code,revision:exam.revision});
    if(request!==stamp||!dialog.open)return;
    const keys=(o,format)=>Object.entries(o||{}).map(([n,v])=>n+': '+format(v)).join('\n');
    showPaper({items:data.wordItems,warnings:[]},exam.title,keys(exam.mcqKeys,String),keys(exam.tfKeys,v=>['a','b','c','d'].map(k=>v[k]).join('')),keys(exam.saKeys,String));
    $('notice').textContent='Thay tệp nếu cần đổi câu hỏi. Các lượt đã bắt đầu giữ nguyên phiên bản cũ.';
  }catch(e){if(request===stamp){message(e.message,true);$('notice').textContent='Chưa mở được đề.';}}
};
function closeEditor(){
  if(saving||dirty&&!confirm('Đóng và bỏ thay đổi chưa đăng?'))return;
  dialog.close();
}
closeButton.onclick=closeEditor;
dialog.oncancel=e=>{if(!student){e.preventDefault();closeEditor();}else{e.preventDefault();endStudent();}};
dialog.addEventListener('close',()=>{
  stamp++;state=null;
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
  const code=$('code').value.trim(), name=$('title').value.trim(), targetClassIds=selected(),time=Number($('minutes').value);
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
  if(!editing&&examsList.some(e=>e.code===code))return invalid('code','Mã đề đã tồn tại. Hãy chọn mã khác.');
  if(!targetClassIds.length){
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
const sample64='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';
function sampleBytes(){return Uint8Array.from(atob(sample64),c=>c.charCodeAt(0));}
async function start(file){
  const my=++stamp;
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
    const parsed=await readDoc(await file.arrayBuffer());
    if(my!==stamp)return;
    if(!editing){
      if(!$('title').value.trim()||$('title').value===lastName)$('title').value=lastName=file.name.replace(/\.docx$/i,'').replace(/[_-]/g,' ');
      if(!$('code').value.trim()||$('code').value===lastCode)$('code').value=lastCode=parsed.code||'BIO_'+Date.now().toString(36).toUpperCase();
      if(parsed.minutes&&!timeSet)$('minutes').value=parsed.minutes;
    }
    dirty=true;
    $('notice').textContent='';
    showPaper(parsed,file.name);
    Object.defineProperty(state,'driveOriginal',{value:file,configurable:true});
  }catch(e){if(my===stamp){state=null;$('notice').classList.add('error');$('notice').textContent=e.message||'Không đọc được Word.';message($('notice').textContent,true);syncSettings();}}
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
const reviewObserver=new IntersectionObserver(()=>{
  backToKeys.hidden=!state||student||usingDocs()||$('result').hidden||$('answerPanel').getBoundingClientRect().bottom>scroll.getBoundingClientRect().top;
},{root:scroll,threshold:0});
reviewObserver.observe($('answerPanel'));
$('downloadSample').onclick=()=>save(sampleBytes(),'BioBling-Mau-18-4.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document');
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
 if(!dialog.open){dialog.showModal();prepareEditor(editTarget);}
});
})();
