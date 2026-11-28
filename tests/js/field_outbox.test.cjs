const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const outbox = require('../../web/receiver/ptt-outbox.js');
const radio = fs.readFileSync(path.join(__dirname, '../../web/receiver/ptt.js'), 'utf8');
const hash = 'a'.repeat(64);
const approved = {
  manifest_sha256: hash, rooms:[{id:'babylon_a1', name:'Babylon A.1', state:'NO_REPORT'}],
  you:{label:'Casey',role:'occupant',assignments:[],checkin_scope:'invite-A'}, venue:'KALLE', counts:{NO_REPORT:1},
  as_of:new Date().toISOString(), op_rev:0
};
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(saved, upload, fragment='t=credential') {
  const nodes = new Map(), listeners = {};
  class Node {
    constructor() { this.dataset = {}; this.value=''; this.hidden=false; this.style={}; }
    setAttribute() {} addEventListener() {} replaceChildren() {} focus() {} querySelector() {return null;}
  }
  const el = id => { if (!nodes.has(id)) nodes.set(id,new Node()); return nodes.get(id); };
  const doc = {getElementById:el, querySelectorAll:()=>[], documentElement:{lang:'en'}, hidden:false,
    addEventListener:(name, fn)=>{listeners[name]=fn;}};
  const storage = {getItem:()=>null,setItem(){}};
  const win = {localStorage:storage,sessionStorage:storage,dispatchEvent(){},addEventListener(name,fn){listeners[name]=fn;}};
  win.sweepOutbox = {...outbox, put:async(scope,e)=>saved.set(e.idem,{...e,scope,busy:false}),
    load:async(scope)=>[...saved.values()].filter(r=>r.scope===scope), remove:async(_,id)=>saved.delete(id)};
  const timers = [];
  const context = {safeFill:(el,h)=>{el.innerHTML=String(h);},safeAppend:(el,h)=>{el.innerHTML=(el.innerHTML||'')+String(h);},safePrepend:(el,h)=>{el.innerHTML=String(h)+(el.innerHTML||'');},SweepDOM:{apiPath:(x)=>String(x)}, window:win, document:doc, crypto:webcrypto, URLSearchParams, AbortController, Event, Date,
    history:{replaceState(){}}, location:{hash:'#'+fragment,pathname:'/ptt',search:''}, Option:class {},
    setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout(){},setInterval(){},clearInterval(){},
    fetch: async (url,options) => {
      const response = url.endsWith('/approved') ? {status:200,value:approved} : await upload(options);
      return {ok:response.status===200,status:response.status,json:async()=>response.value};
    }};
  vm.runInNewContext(radio,context);
  return {win,el,doc,listeners,timers};
}

test('door labels bind only to matching full venue hash and exact room',()=>{
  assert.deepEqual(outbox.doorRoom({v:hash,r:'babylon_a1'},approved),{slot:0,name:'Babylon A.1'});
  for(const hint of [{v:hash.slice(0,6),r:'babylon_a1'},{v:'b'.repeat(64),r:'babylon_a1'},{v:hash,r:'Babylon A.1'}]) {
    assert.equal(outbox.doorRoom(hint,approved),null);
  }
  assert.ok(outbox.retryable(429) && outbox.retryable(503) && outbox.retryable(undefined));
  assert.ok(!outbox.retryable(401) && !outbox.retryable(403) && !outbox.retryable(422));
  assert.deepEqual([1,2,3,10].map(outbox.nextDelay),[2000,4000,8000,60000]);
});

test('unsent draft stays private; confirmed send survives reload, reuses identity and removes payload on receipt',async()=>{
  const saved=new Map(), keys=[];
  const first=fixture(saved,async(options)=>{ keys.push(options.headers['X-Idem-Key']); throw Error('offline'); },
    't=credential&v='+hash+'&r=babylon_a1');
  await settle();
  assert.equal(first.win.sweepField.takeDoorHint().slot,0);
  assert.equal(first.win.sweepField.takeDoorHint(),null);
  first.el('txt').value='Smoke in Babylon';
  assert.equal(saved.size,0); assert.equal(keys.length,0);
  first.el('sendTxt').onclick(); await settle();
  assert.equal(saved.size,1);
  const e=[...saved.values()][0];
  assert.equal(e.text,'Smoke in Babylon'); assert.ok(e.due>Date.now());
  const second=fixture(saved,async(options)=>{
    keys.push(options.headers['X-Idem-Key']);
    assert.equal(Number(options.headers['X-Field-Observed-Ms']),e.at);
    return {status:200,value:{received:true,report_id:'fr-receipt',duplicate:true}};
  });
  await settle();
  assert.equal(second.win.__ptt.log[0].status,'NOT_SENT');
  second.win.__ptt.log[0].due=0;
  second.doc.hidden=true;second.listeners.online();await settle();
  assert.equal(keys.length,1);
  second.doc.hidden=false;second.listeners.visibilitychange();await settle();
  assert.deepEqual(keys,[e.idem,e.idem]); assert.equal(saved.size,0);
  assert.equal(second.win.__ptt.log[0].status,'RECEIVED');
});

test('SOS posts while ordinary report is waiting; explicit rejection stops retry', async()=>{
  const saved=new Map(),sent=[];let finish;
  const p=fixture(saved,async(options)=>{
    const data=JSON.parse(options.body);sent.push(data);
    if(data.text) return new Promise(resolve=>{finish=resolve;});
    return {status:422,value:{error:'Wrong session'}};
  });
  await settle();
  p.el('txt').value='Audio queue details';p.el('sendTxt').onclick();await settle();
  p.el('sos').onclick();await settle();
  assert.ok(finish);assert.equal(sent[1].signal,'help');
  const sos=p.win.__ptt.log.find(e=>e.signal==='help');
  assert.ok(sos.terminal);sos.due=0;p.listeners.online();await settle();
  assert.equal(sent.length,2);
  finish({status:200,value:{received:true,report_id:'fr-other'}});await settle();
});
