import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const read=file=>readFileSync('tools/live/'+file,'utf8');
const src='const library={cast:{jesse:"First"}};\n'+'const boardSeed={records:{"gag:toast":{title:"Toast"}},slots:{"at:pilot-breakfast":"Breakfast"},passages:{first:{}},outcomes:{"cast:jesse":{}}};'+read('editorial.mjs')+read('discussion.mjs')+read('worker.mjs');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
test('guest activity, conflict checks, named reviewers, independent receipts and one-use pairing',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(read('0000_events.sql')+read('0001_discussion.sql'));
  const env={PILOT_REVIEW_HASH:createHash('sha256').update('correct').digest('hex'),DB:{
    prepare(sql){const s=db.prepare(sql);return {bind(...params){
      return {all:()=>({results:s.all(...params)}),first:()=>s.get(...params),
        run(){const {changes,lastInsertRowid}=s.run(...params);return {meta:{changes,last_row_id:lastInsertRowid}};}};
    }};},batch:statements=>statements.map(s=>s.all())
  }};
  async function send(action,data={},device='a',status=200,code=''){
    const response=await worker.fetch(new Request('https://test.example/api/activity',{method:'POST',
      headers:{Origin:'https://test.example','Content-Type':'application/json','X-Room-Device':device.repeat(64),'X-Pilot-Review':code},
      body:JSON.stringify({writer:'Sam',target:'cast:jesse',label:'Jesse',note:'Suggestion',version:0,nonce:crypto.randomUUID(),action,...data})}),env);
    const result=await response.json();
    assert.equal(response.status,status,result.error);
    return result;
  }
  const nonce=crypto.randomUUID();
  assert.equal((await send('note',{nonce})).seq,1);
  assert.equal((await send('note',{nonce})).seq,1);
  await send('proposal',{},'b',409);
  await send('ack',{item:'n1'});
  assert.deepEqual((await send('feed')).seen,['n1']);
  assert.deepEqual((await send('feed',{},'b')).seen,[]);
  await send('cast',{after:'Second',version:1},'a',403);
  await send('cast',{after:'Second',version:1},'a',200,'correct');
  const {pin}=await send('pair');
  await send('link',{pin},'c');
  await send('link',{pin},'b',400);
  const feed=await send('feed',{},'c');
  assert.equal(feed.notes[1].before,'First');
  assert.equal(feed.notes[1].after,'Second');
  assert.deepEqual(feed.seen,['n1']);
  assert.equal(JSON.stringify(feed).includes(nonce),false);
  const record={title:'Toast',body:'Two slices',source:'first',slots:['at:pilot-breakfast']};
  const gag={target:'gag:toast',record};
  await send('publish',gag,'b',403);
  await send('suggest',{...gag,record:{...record,slots:['at:bogus']}},'b',400);
  const proposal=(await send('suggest',gag)).seq;
  await send('accept',{...gag,proposal,version:proposal},'b',403);
  const accepted=(await send('accept',{...gag,proposal,version:proposal},'b',200,'correct')).seq;
  await send('decline',{...gag,proposal,version:accepted},'b',409,'correct');
  const archived=(await send('archive',{...gag,version:accepted},'b',200,'correct')).seq;
  await send('suggest',{...gag,version:archived},'b',409);
  await send('restore',{...gag,version:archived},'b',200,'correct');
  assert.equal((await send('feed')).notes.at(-1).record.body,'Two slices');
  await send('origin',{source:'first',version:2},'a',403);
  await send('origin',{source:'first',version:2},'a',200,'correct');
  db.close();
});
