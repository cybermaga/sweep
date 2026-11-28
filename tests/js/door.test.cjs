const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const qrcode=require('../../node_modules/qrcode-generator/dist/qrcode.js');
const jsqr=require('../../node_modules/jsqr/dist/jsQR.js');
const codec=require('../../web/door/codec.js');
const venue={incident:randomUUID(),manifest:'5b78962fe092a884757ace1aa3284887eba1ca5c7135158d51bd03d612c0a0b3',rooms:{babylon_a1:{name:'Babylon A.1',slot:23}}};
test('Door note is local and signed maps stay a separate format',()=>{
  const draft=codec.build(venue,'babylon_a1','person','Один человек'), value=codec.payload(draft);
  assert.match(draft.id,/^[0-9a-f-]{14}4/);
  assert.equal(draft.room_slot,23);
  assert.deepEqual(JSON.parse(Buffer.from(value.slice(6),'base64url')),draft);
  assert.match(value,/^SWFR1\.[A-Za-z0-9_-]{1,712}$/);
  const qr=qrcode(0,'M');qr.addData(value,'Byte');qr.make();
  const n=qr.getModuleCount(),s=(n+8)*4,pixels=new Uint8ClampedArray(s*s*4).fill(255);
  for(let i=0;i<s;i++)for(let j=0;j<s;j++){
    const y=Math.floor(i/4)-4,x=Math.floor(j/4)-4;
    if(x>=0 && y>=0 && x<n && y<n && qr.isDark(y,x))pixels.fill(0,4*(i*s+j),4*(i*s+j)+3);
  }
  assert.equal(jsqr(pixels,s,s).data,value);
});
test('Venue references, local signal and note bounds',()=>{
  assert.throws(()=>codec.build(venue,'constructor','help',''));
  assert.throws(()=>codec.build(venue,'babylon_a1','undefined',''));
  assert.throws(()=>codec.build(venue,'babylon_a1','text','   '));
  assert.throws(()=>codec.build(venue,'babylon_a1','text','ю'.repeat(51)));
  const locked=codec.build(venue,'babylon_a1','locked','');
  assert.equal(locked.note,undefined);
});
