import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
test('student folding includes legacy submissions and isolates students; admin choices are independent',()=>{
 const c={adminHiddenExamCodes:['new'],currentUser:{id:2},studentSubmissions:[{examCode:'old',userId:'2'},{examCode:'other',userId:3}],compareExamSubmissions:()=>0};vm.createContext(c);
 vm.runInContext(html.slice(html.indexOf('    function examSubmissionsFor('),html.indexOf('    function attemptNumberFor(')),c);
 vm.runInContext(html.slice(html.indexOf('    function isExamFolded('),html.indexOf('    let adminHiddenExamCodes')),c);
 assert.equal(c.isExamFolded({code:'old'},false),true);assert.equal(c.isExamFolded({code:'new'},false),false);assert.equal(c.isExamFolded({code:'other'},false),false);
 assert.equal(c.isExamFolded({code:'new'},true),true);assert.equal(c.isExamFolded({code:'old'},true),false);
});
