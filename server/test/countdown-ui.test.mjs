import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../../social-client.js',import.meta.url),'utf8');
test('countdown supports touch dragging, clamps to screen, remembers position and keyboard movement',()=>{
 const events={},storage=new Map(),box={style:{},offsetWidth:190,offsetHeight:90,setAttribute(){},setPointerCapture(){},addEventListener:(n,f)=>events[n]=f,getBoundingClientRect(){return {left:parseFloat(this.style.left)||18,top:parseFloat(this.style.top)||18};}};
 const c={el:()=>box,currentUser:{id:2},safeStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},innerWidth:390,innerHeight:700,window:{addEventListener(){}},JSON,Math,Number};vm.createContext(c);
 vm.runInContext(src.slice(src.indexOf('  const countdown='),src.indexOf("  const panel=host.querySelector")),c);
 events.pointerdown({button:0,pointerId:1,clientX:20,clientY:20});events.pointermove({pointerId:1,clientX:900,clientY:900});events.pointerup({pointerId:1});assert.equal(box.style.left,'192px');assert.equal(box.style.top,'602px');assert.ok(storage.size);
 events.keydown({key:'ArrowLeft',preventDefault(){}});assert.equal(box.style.left,'180px');
 box.style.left='0px';c.restoreCountdownPosition();assert.equal(box.style.left,'180px');
 c.innerWidth=250;c.restoreCountdownPosition();assert.ok(parseFloat(box.style.left)<=52);
});
