const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const source = readFileSync(path.join(__dirname, '../../web/atlas/radio-queue.js'));
const esm = import('data:text/javascript;base64,' + source.toString('base64'));
const start = '2026-11-28T10:00:01Z';

function signal(id, kind, slot = 3, at = start, overrides = {}) {
  const priorities = {locked: 'P2', smoke: 'P2', outside: 'P3', help: 'P1'};
  return { id, priority: priorities[kind], status: 'NEEDS_REVIEW', received_at: at,
    callsign: 'Alpha', device_id: 'radio-1', signal: {kind, room_slot: slot},
    rooms_named: slot == null ? [] : [slot], ...overrides };
}

function inspection(id, after, slot=3, at=start) {
  return {id, received_at: at, rooms_named: [slot], priority: after === 'PERSON_INSIDE' ? 'P1':'P2',
    status:'PROPOSAL_READY', proposal:{items:[{slot, before:{inspection:'NO_REPORT'},after:{inspection:after}}]}};
}

test('300 smoke signals in temporary view form one case with all original IDs', async () => {
  const {buildRadioQueue} = await esm;
  const reports = Array.from({length:300}, (_,i)=>signal(String(i),'smoke'));
  const {lanes, conflicts} = buildRadioQueue(reports);
  assert.equal(lanes.room.length, 1);
  assert.deepEqual(new Set(lanes.room[0].items.map(r=>r.id)),new Set(reports.map(r=>r.id)));
  assert.equal(conflicts.size, 0);
  assert.equal(lanes.room[0].items.length,300);
});

test('different rooms, different conditions, missing rooms and a later interval remain distinct', async () => {
  const {buildRadioQueue} = await esm;
  const signals=[signal('1','locked'), signal('2','smoke'), signal('3','locked',4),
    signal('4','locked',null), signal('5','locked',null), signal('6','locked',3,'2026-11-28T10:06:00Z')];
  assert.equal(buildRadioQueue(signals).lanes.room.length,6);
});

test('independent P1 records, including kept and location unknown, stay visible above ordinary work',async()=>{
  const {buildRadioQueue} = await esm;
  const index=buildRadioQueue([signal('first','locked'),signal('sos1','help',null),
    signal('sos2','help',null,'2026-11-28T10:02:00Z',{status:'KEPT_UNVERIFIED',requires_help_resolution:true}),
    signal('outside','outside')]);
  assert.equal(index.lanes.urgent.length,2);
  assert.equal(index.next.id,'sos1');
  assert.deepEqual(index.lanes.general[0].items.map(r=>r.id),['outside']);
});

test('conflict is visible across windows while located help is outstanding and ends on resolution',async()=>{
  const {buildRadioQueue} = await esm;
  const help=signal('help','help',3,start,{requires_help_resolution:true});
  const clear=inspection('clear','REPORTED_CLEAR',3,'2026-11-28T12:03:00Z');
  const otherRoom=inspection('other','REPORTED_CLEAR',4,'2026-11-28T12:03:00Z');
  assert.deepEqual(buildRadioQueue([help,clear,otherRoom]).conflicts,new Set(['clear','help']));
  const closed={...help,status:'DISMISSED',requires_help_resolution:false};
  assert.equal(buildRadioQueue([closed,clear,otherRoom]).conflicts.size,0);
  assert.equal(buildRadioQueue([closed]).lanes.reviewed.length,1);
});

test('uncertain text, ambiguous room and pending audio remain individually inspectable',async()=>{
  const {buildRadioQueue} = await esm;
  const reports=[{id:'rumor',status:'NEEDS_REVIEW',priority:'P3'},
    {id:'record',status:'RECEIVED',transcription:{status:'PENDING'}},
    {...inspection('ambiguous','UNCONFIRMED'),rooms_named:[3,4]}, inspection('named','UNCONFIRMED')];
  const {lanes,next}=buildRadioQueue(reports);
  assert.equal(lanes.pending[0].items[0].id,'record');
  assert.equal(lanes.general.length,1); assert.equal(lanes.room.length,2);
  assert.ok(['ambiguous','named'].includes(next.id));
});
