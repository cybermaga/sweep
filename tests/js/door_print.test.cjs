// Exercise the actual browser entry point with deterministic portal bindings and a tiny DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const active = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const fingerprint = '5'.repeat(64);
const source = fs.readFileSync(path.join(__dirname, '../../web/atlas/door-print.js'),'utf8').replace(/^import .*$/gm,'');
const binding = {door_url:'http://localhost:18916/door',door_status:'ready',door_manifest_sha256:fingerprint,door_incident:active};
const state = {manifest_sha256:fingerprint,manifest:{name:'Test floor',site_id:'qa',zones:[{id:'room_a',name:'Room A',floor:'L1'}]}};

async function open(incident, successiveBindings) {
  const nodes = Object.fromEntries(['title','summary','room-label','print-one','print-all','room','sheet','pick','actions'].map(id=>[id,{hidden:true,textContent:''}]));
  const pages=[], calls=[];
  nodes.sheet.append=page=>pages.push(page);
  nodes.sheet.replaceChildren=()=>{pages.length=0;};
  nodes.sheet.querySelectorAll=()=>[];
  const sandbox={safeFill:(el,h)=>{el.innerHTML=String(h);},safeAppend:(el,h)=>{el.innerHTML=(el.innerHTML||'')+String(h);},safePrepend:(el,h)=>{el.innerHTML=String(h)+(el.innerHTML||'');},SweepDOM:{apiPath:(x)=>String(x)},URL,URLSearchParams,location:{search:'?session='+incident},esc:String,
    qrcode:()=>({addData(){},make(){},createSvgTag:()=>'<svg/>'}),
    document:{documentElement:{},querySelector:()=>({}),getElementById:id=>nodes[id],createElement:()=>({}),body:{classList:{toggle(){},remove(){}}}},
    window:{print:()=>calls.push('print'),addEventListener(){}},
    fetch:async url=>({ok:true,json:async()=>url.startsWith('/api/state?')?{...state,session_uuid:incident}:successiveBindings.shift()})
  };
  vm.runInNewContext(source,sandbox);
  await new Promise(resolve=>setImmediate(resolve));
  return {nodes,pages,calls};
}

test('two incidents sharing an identical floor cannot print one another’s bridge',async()=>{
  const {nodes,pages}=await open(other,[binding]);
  assert.equal(nodes.actions.hidden,true);
  assert.equal(nodes['print-one'].onclick,undefined);
  assert.equal(pages.length,0);
  assert.match(nodes.summary.textContent,/another drill/);
});

test('active incident prints after a fresh bridge lookup',async()=>{
  const {nodes,pages,calls}=await open(active,[binding,binding]);
  assert.equal(pages.length,1);
  assert.equal(nodes.actions.hidden,false);
  await nodes['print-all'].onclick();
  assert.deepEqual(calls,['print']);
});

test('a bridge rebound after opening prevents printing the previous preview',async()=>{
  const {nodes,pages,calls}=await open(active,[binding,{...binding,door_incident:other}]);
  assert.equal(pages.length,1);
  await nodes['print-one'].onclick();
  assert.equal(pages.length,0);
  assert.equal(nodes.actions.hidden,true);
  assert.deepEqual(calls,[]);
  assert.match(nodes.summary.textContent,/another drill/);
});

test('unavailable bridge cannot offer print',async()=>{
  const {nodes,pages}=await open(active,[{door_status:'unavailable'}]);
  assert.equal(nodes.actions.hidden,true);
  assert.equal(pages.length,0);
  assert.match(nodes.summary.textContent,/reach/);
});
