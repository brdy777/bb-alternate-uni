import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const read = file => readFileSync('tools/live/'+file,'utf8');
const fixtures = `const library={cast:{jesse:'Initial'}};
  const boardSeed={records:{'gag:toast':{}},slots:{episode:'Pilot'},
    passages:{sample:{}},outcomes:{'scene:pilot-breakfast':{}}};`;
const src = fixtures + ['editorial.mjs','discussion.mjs','worker.mjs'].map(read).join('\n');
const {default:worker} = await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));

function room(t) {
  t.mock.method(globalThis,'fetch',async ()=>Response.json([]));
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(read('0000_events.sql')+read('0001_discussion.sql'));
  const env = {PILOT_REVIEW_HASH:createHash('sha256').update('review-test').digest('hex'), DB:{
    prepare(sql) {
      const statement = db.prepare(sql);
      return {bind(...args) {
        return {
          first:()=>statement.get(...args),
          all:()=>({results:statement.all(...args)}),
          run() {
            const {changes,lastInsertRowid} = statement.run(...args);
            return {meta:{changes,last_row_id:lastInsertRowid}};
          }
        };
      }};
    },
    batch:statements=>statements.map(s=>s.all())
  }};
  const post = (body,path='activity',code='')=>worker.fetch(new Request('https://room.test/api/'+path,{
    method:'POST',headers:{Origin:'https://room.test','Content-Type':'application/json',
      'X-Room-Device':'a'.repeat(64),'X-Pilot-Review':code},
    body:typeof body==='string'?body:JSON.stringify(body)
  }),env);
  const note = (extra={})=>post({action:'note',writer:'Sam',note:'First',label:'Scene',
    target:'scene:pilot-breakfast',nonce:crypto.randomUUID(),version:0,...extra});
  return {db,post,note};
}

test('simultaneous retries acknowledge the same note and preserve import order', async t=>{
  const {db,note}=room(t);
  // Pause both requests after their initial lookup, as if two D1 reads overlapped.
  const prepare=db.prepare.bind(db);
  let release;
  let bothRead=new Promise(resolve=>{release=resolve;});
  let reads=0;
  t.mock.method(db,'prepare',sql=>{
    const stmt=prepare(sql);
    if(sql.startsWith('SELECT') && sql.includes('WHERE nonce=')){
      const get=stmt.get.bind(stmt);
      stmt.get=async (...args)=>{
        const row=get(...args);
        if(++reads===2)release();
        await bothRead;
        return row;
      };
    }
    return stmt;
  });
  const nonce=crypto.randomUUID();
  const duplicate=await Promise.all([note({nonce}),note({nonce})]);
  for(const reply of duplicate)assert.deepEqual(await reply.json(),{seq:1});
  reads=0;
  bothRead=new Promise(resolve=>{release=resolve;});
  const second=crypto.randomUUID();
  const competing=await Promise.all([note({nonce:second,version:1}),note({nonce:second,target:'scene:pilot-dawn'})]);
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(await (await note({target:'scene:pilot-supplies'})).json(),{seq:3});
  assert.deepEqual(prepare('SELECT seq FROM discussion ORDER BY seq').all().map(r=>r.seq),[1,2,3]);
});

test('reject required text Python would strip and malformed request bodies before saving',async t=>{
  const {db,post,note}=room(t);
  assert.equal((await note({note:'\u0085'})).status,400);
  for(const path of ['activity','pilot']){
    for(const input of ['{',null,[]])assert.equal((await post(input,path)).status,400);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM discussion').get().n,0);
});

test('reviewer code is excluded even in JSON-escaped writing',async t=>{
  const {post}=room(t);
  for(const path of ['activity','pilot']){
    const response=await post('{"action":"submit","idea":"review\\u002dtest"}',path,'review-test');
    assert.equal(response.status,400);
    assert.match((await response.json()).error,/private code/);
  }
});

test('expired pairing does not create a device binding',async t=>{
  const {db,post}=room(t);
  const start=Date.now();
  t.mock.method(Date,'now',()=>start);
  const {pin}=await (await post({action:'pair'})).json();
  assert.ok(pin);
  Date.now.mock.mockImplementation(()=>start+300000);
  assert.equal((await post({action:'link',pin})).status,400);
  assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n,0);
});

test('GitHub outage leaves Pilot queue unchanged and saved activity readable',async t=>{
  const {db,post,note}=room(t);
  assert.equal((await note()).status,200);
  fetch.mock.mockImplementation(async ()=>new Response(null,{status:503}));
  const response=await post({action:'submit',writer:'Sam',revision:'old'},'pilot');
  assert.equal(response.status,503);
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n,0);
  const feed=await (await post({action:'feed'})).json();
  assert.equal(feed.notes[0].note,'First');
});

test('a retry must match the normalized public content of the saved event',async t=>{
  const {post,db}=room(t);
  const record={title:'Toast',body:'Two slices',slots:['episode'],source:''};
  for(const [initial,changes] of [
    [{action:'note'},[{quote:'Different'},{label:'Another'}]],
    [{action:'cast',target:'cast:jesse',after:'Second'},[{after:'Third'}]],
    [{action:'suggest',target:'gag:toast',record},[{record:{...record,body:'Three slices'}},
      {record:{...record,source:'sample'}},{record:{...record,slots:[]}}]],
    [{action:'accept',target:'gag:toast',proposal:3,version:3,record},[{proposal:2}]],
    [{action:'origin',source:'sample',version:1},[{source:''}]],
  ]){
    const data={target:'scene:pilot-breakfast',nonce:crypto.randomUUID(),version:0,writer:'Sam',
      label:'Scene',note:'Reason',...initial};
    const send=extra=>post({...data,...extra},'activity','review-test');
    const first=await send({});
    assert.equal(first.status,200);
    const retry=await send(initial.record?{record:{...record,title:' Toast ',slots:['episode','episode']}}:{});
    assert.deepEqual(await retry.json(),await first.json());
    for(const extra of changes)assert.equal((await send(extra)).status,409);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM discussion').get().n,5);
});
