import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const importer=readFileSync(new URL('../../word-import-preview.js',import.meta.url),'utf8');
const parser=vm.runInNewContext(
  importer.slice(importer.indexOf('const imageMark='),importer.indexOf('async function zipRead('))+
  importer.slice(importer.indexOf('function rowFromBlocks('),importer.indexOf('async function readDoc('))+
  '({splitParts,shapeWarnings,keys})'
);
const parse=(...rows)=>parser.splitParts(rows.map(row=>typeof row==='string'?{text:row}:row));
const mc='A. 1\tB. 2\tC. 3\tD. 4';
const tf=['a) Một','b) Hai','c) Ba','d) Bốn'];

test('numbering restarts by topic, with distinct keys for each format',()=>{
  const paper=parse('Câu 1. Mở đầu',mc,'DẠNG 1: Bài tập','Câu 1. Xét các nhận định',...tf,
    'Câu 2. Bao nhiêu?',mc,'Dạng 2. Đếm','Câu 1. Có bao nhiêu giá trị?','Câu 2. Chọn',mc);
  assert.equal(paper.duplicates.length,0);
  assert.equal(parser.shapeWarnings(paper.items).length,0);
  assert.equal(paper.items.map(q=>q.type+q.no).join(','),'mc1,tf1,mc2,short1,mc3');
  assert.equal(paper.origins.get(paper.items[4]).no,2);
  assert.equal(paper.origins.get(paper.items[4]).name,'Dạng 2');
  assert.equal(paper.items[1].options.map(o=>o.letter).join(''),'abcd');
  assert.equal(paper.items[0].options[3].body[0].text,'4');
  assert.equal(parser.keys('ABC',paper.items.filter(q=>q.type==='mc')).map.get(3),'C');
  assert.equal(parser.keys('ĐSĐS',[paper.items[1]],true).map.get(1),'DSDS');
});

test('duplicates in one topic and incomplete options still block publishing',()=>{
  const paper=parse('Dạng 2: Đếm','Câu 1. Có bao nhiêu?',mc,'Câu 1. Có bao nhiêu?','A. 1','B. 2');
  assert.equal(paper.duplicates.length,1);
  assert.equal(parser.shapeWarnings(paper.items).length,1);
  const standard=parse('Câu 1. Chọn',mc,'Câu 1. Chọn',mc);
  assert.equal(parser.shapeWarnings(standard.items).length,1);
});

test('explicit format and numbering remain intact for a standard test',()=>{
  const paper=parse('Phần I. Trắc nghiệm','Câu 4. Chọn',mc,'Phần II. Đúng sai','Câu 5. Xét',...tf,
    'Phần III. Trả lời ngắn','Câu 6. Điền kết quả.');
  assert.equal(paper.items.map(q=>q.type+q.no).join(','),'mc4,tf5,short6');
  assert.equal(parser.shapeWarnings(paper.items).length,0);
});

test('map questions keep their data and display a grading note',()=>{
  const table=[[{blocks:[{text:'10'}]}]];
  const paper=parse('DẠNG 5: Bản đồ','Câu 4. Hãy lập bản đồ di truyền.',{table});
  assert.equal(paper.items[0].type,'short');
  assert.equal(paper.items[0].body.at(-1).table,table);
  assert.match(paper.warnings[0],/không chấm hình vẽ/);
});


const helpers=importer.slice(importer.indexOf('function readWordBlob('),importer.indexOf('async function zipRead('));
test('reading an obsolete Word file aborts the in-flight browser file reader',async()=>{
 let reads=0,aborts=0;
 class Reader {
  readAsArrayBuffer(){reads++;}
  abort(){aborts++;this.onabort();}
 }
 const read=vm.runInNewContext(helpers+';readWordBlob',{FileReader:Reader,DOMException});
 const controller=new AbortController(),pending=read({},controller.signal);
 assert.equal(reads,1);controller.abort();
 await assert.rejects(pending,{name:'AbortError'});assert.equal(aborts,1);
 await assert.rejects(read({},controller.signal),{name:'AbortError'});assert.equal(reads,1);
});

test('large Word traversal yields and observes a cancellation at the next checkpoint',async()=>{
 let now=0;const events=[];
 const checkpoint=vm.runInNewContext(helpers+';wordReadCheckpoint',{performance:{now:()=>now},setTimeout:cb=>events.push(cb)});
 const c=new AbortController(),step=checkpoint(c.signal);
 for(let i=0;i<31;i++)assert.equal(step(),undefined);
 now=13;const pending=step();
 assert.equal(events.length,1);
 c.abort();events.shift()();
 await assert.rejects(pending,{name:'AbortError'});
});
