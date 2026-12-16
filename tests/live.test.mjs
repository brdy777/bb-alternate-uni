import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker, {apply} from '../tools/live/worker.mjs';
test('only authenticated requests can write',async()=>{
  const req=new Request('https://room.test/api/pilot',{method:'POST',headers:{Origin:'https://room.test','Content-Type':'application/json'},body:'{}'});
  assert.equal((await worker.fetch(req,{})).status,401);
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
