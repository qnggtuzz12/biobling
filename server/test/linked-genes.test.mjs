import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../word-import-preview.js',import.meta.url),'utf8');
const {linkedPairs,geneRuns}=vm.runInNewContext(
  source.slice(source.indexOf('function linkedPairs('),source.indexOf('function geneAnswerPreview('))+
  '({linkedPairs,geneRuns})'
);
const notation=text=>Array.from(linkedPairs(text),p=>p.top+'/'+p.bottom);
test('linked groups retain allele case, adjacent independent pairs and multiple bars',()=>{
  assert.deepEqual(notation('AaBD/bd × AB/abDd, AB/abMn/mN'),['BD/bd','AB/ab','AB/ab','Mn/mN']);
  assert.deepEqual(notation('ABDeG / abdEg, Ab//aB × bv⁄bv'),['ABDeG/abdEg','Ab/aB','bv/bv']);
  assert.deepEqual(notation('BB/dd. Bb/Dd. Bd/bD. BB/Dd.'),['BB/dd','Bb/Dd','Bd/bD','BB/Dd']);
});
test('ordinary fractions, units, URLs and prose remain text',()=>{
  assert.deepEqual(notation('2/9  0,5/1  đúng/sai  A/B  DNA/RNA  m/s  mg/kg  kg/kg  https://ab/ab  AB/cd'),[]);
});
test('fraction runs survive Word splitting and keep surrounding styles intact',()=>{
  const blocks=[{text:'P: AaB',bold:true},{text:'D'},{text:'/'},{text:'b'},{text:'d × X'},{text:'D',vertical:'super'},{text:'Y'}];
  const before=structuredClone(blocks);
  const output=[...geneRuns(blocks)];
  assert.equal(output[0].text,'P: Aa');
  assert.equal(output[0].bold,true);
  assert.equal(output[1].pair.top,'BD');
  assert.equal(output[1].pair.bottom,'bd');
  assert.equal(output[2].text,' × X');
  assert.equal(output[3].vertical,'super');
  assert.deepEqual(blocks,before);
});
test('do not combine genotype fragments across images or unresolved fields',()=>{
  for(const middle of [{image:'x'},{table:[]},{text:'/',problem:{}}]){
    assert.ok([...geneRuns([{text:'AB'},middle,{text:'/ab'}])].every(b=>!b.pair));
  }
});
