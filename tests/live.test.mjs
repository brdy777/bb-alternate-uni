import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker, {apply} from '../tools/live/worker.mjs';
import {createHash} from 'node:crypto';
test('guest writing and private review share one queue without exposing credentials', async t=>{
  const events=[];
  const code='sample-test-value';
  const env={PILOT_REVIEW_HASH:createHash('sha256').update(code).digest('hex'),
    DB:{prepare:()=>({bind:(...args)=>({
      all:()=>({results:events.map(body=>({body}))}),
      run:()=>{ events.push(args[1]); return {meta:{changes:1}}; }
    })})}};
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('scenes/')?[{id:'pilot-breakfast'}]:[]));
  let revision;
  async function send(action,extra={},key='',expected=200){
    const req=new Request('https://room.test/api/pilot',{method:'POST',
      headers:{Origin:'https://room.test','Content-Type':'application/json','X-Pilot-Review':key},
      body:JSON.stringify({revision,writer:'Sam',action,...extra})});
    const response=await worker.fetch(req,env);
    const result=await response.json();
    assert.equal(response.status,expected,result.error);
    if(result.revision) revision=result.revision;
    return result;
  }
  assert.equal((await send('read')).editor,false);
  await send('read',{},'wrong',403);
  const pitch={title:'Toast',kind:'Gag',scene:'pilot-breakfast',idea:'Beat'};
  await send('submit',{...pitch,writer:' '},'',400);
  const {changed:id}=await send('submit',{...pitch,editor:true});
  for(const action of ['comment','accepted','incorporate','revise','declined'])
    await send(action,{id,editor:true,writer:'Sam'},'',403);
  assert.equal((await send('read',{},code)).editor,true);
  await send('accepted',{id,writer:'Jo'},code);
  const result=await send('incorporate',{id,writer:'Jo',beat:'Final'},code);
  assert.equal(result.rows[0].author,'Sam');
  assert.equal(result.rows[0].editor,'Jo');
  assert.equal(events.length,3);
  assert.ok(!events.join('').includes(code));
});
test('Pilot decisions are ordered and incorporation is final',()=>{
  const rows=[], scenes=[{id:'pilot-breakfast'}];
  const act=(seq,action,extra={})=>apply(rows,scenes,{seq,action,by:'Writer',at:'today',data:{id:'riff-live-1',action,...extra}});
  act(1,'submit',{scene:scenes[0].id,kind:'Gag',title:'Toast',idea:'Beat'});
  assert.throws(()=>act(2,'incorporate',{beat:'Early'}));
  act(2,'accepted');
  act(3,'incorporate',{beat:'Final'});
  assert.throws(()=>act(4,'accepted'));
  assert.equal(rows[0].beat,'Final');
  assert.equal(rows[0].history.length,3);
});

import {readFileSync} from 'node:fs';
test('published history clears pending only for matching actions and wording',()=>{
  const source=readFileSync('tools/pilot.js','utf8');
  const pending=Function('return '+source.match(/function pendingActions[\s\S]*?\n}/)[0])();
  const row={id:'a',title:'Toast',idea:'Bite',status:'incorporated',beat:'Final',
    history:[{live:1,action:'submit'},{live:2,action:'accepted'},{live:3,action:'incorporate'}]};
  assert.equal(pending([row],[]),3);
  assert.equal(pending([row],[{...row,history:row.history.slice(0,2)}]),1);
  assert.equal(pending([row],[{...row,beat:'Wrong'}]),1);
  assert.equal(pending([row],[structuredClone(row)]),0);
});
