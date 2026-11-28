/* Untrusted visitor draft, read only by a coordinator after an in-person handoff. */
(function(root){
  const signals=new Set(['help','person','smoke','locked','text']);
  const encoder=new TextEncoder();
  function identifier(){
    const random=crypto.getRandomValues(new Uint8Array(16));
    random[6]=(random[6]&15)|64;
    random[8]=(random[8]&63)|128;
    const hex=Array.from(random,n=>n.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }
  function build(config,roomId,signal,input,now=Date.now()){
    const room=Object.hasOwn(config.rooms,roomId) && config.rooms[roomId];
    if(!room || !signals.has(signal))throw new Error('invalid-room-or-signal');
    const note=(input || '').trim();
    if(encoder.encode(note).length>100 || /[\x00-\x1f\x7f]/.test(note))throw new Error('invalid-note');
    if(signal==='text' && !note)throw new Error('missing-note');
    return {v:1,id:identifier(),incident:config.incident,manifest:config.manifest,room_slot:room.slot,signal,...(note?{note}:{}),issued_ms:now};
  }
  function payload(draft){
    const bytes=encoder.encode(JSON.stringify(draft));
    return 'SWFR1.'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  const api={build,payload};
  root.DoorCodec=api;
  if(typeof module==='object' && module.exports)module.exports=api;
})(globalThis);
