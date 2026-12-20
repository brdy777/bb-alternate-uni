// Activity records are public. Device credentials, pairing codes and acknowledgements never enter the feed.
const bad = (error,status=400)=>json({error},status);
async function discussion(req,env,input,editor,actor) {
  const db=env.DB, now=Date.now();
  const device=req.headers.get('X-Room-Device')||'';
  if(!/^[a-f0-9]{64}$/.test(device)) return bad('Missing browser identity.');
  const digest=await hash('device:'+device);
  const reader=(await db.prepare('SELECT reader FROM devices WHERE digest=?').bind(digest).first())?.reader||digest;
  const {action}=input;
  if(action==='pair'){
    const pin=crypto.randomUUID().replaceAll('-','').slice(0,16);
    await db.batch([
      db.prepare('DELETE FROM pairings WHERE reader=? OR expires<=?').bind(reader,now),
      db.prepare('INSERT INTO pairings VALUES(?,?,?)').bind(await hash('pair:'+pin),reader,now+300000)
    ]);
    return json({pin});
  }
  if(action==='link'){
    const pin=String(input.pin||'').toLowerCase().replace(/[- ]/g,'');
    const match=await db.prepare('DELETE FROM pairings WHERE digest=? AND expires>? RETURNING reader')
      .bind(await hash('pair:'+pin),now).first();
    if(!match) return bad('Code expired or already used. Generate a new one.');
    await db.prepare('INSERT OR REPLACE INTO devices VALUES(?,?)').bind(digest,match.reader).run();
    return json({linked:true});
  }
  if(action==='ack'){
    if(!/^[rn][1-9]\d{0,12}$/.test(input.item)) return bad('Unknown item.');
    const table=input.item[0]==='r'?'events':'discussion';
    await db.prepare('INSERT OR IGNORE INTO receipts SELECT ?,? WHERE EXISTS (SELECT 1 FROM '+table+' WHERE seq=?)')
      .bind(reader,input.item,Number(input.item.slice(1))).run();
    return json({ok:true});
  }
  if(action==='feed'){
    const [notes,writing,seen]=await db.batch([
      db.prepare('SELECT seq,body FROM discussion WHERE seq>? ORDER BY seq').bind(Number(input.after)||0),
      db.prepare('SELECT body FROM events WHERE seq>? ORDER BY seq').bind(Number(input.riffs)||0),
      db.prepare('SELECT item FROM receipts WHERE reader=?').bind(reader)
    ]);
    return json({notes:notes.results.map(r=>({...JSON.parse(r.body),seq:r.seq})),
      writing:writing.results.map(r=>JSON.parse(r.body)),seen:seen.results.map(r=>r.item)});
  }
  if(!['note','proposal','cast',...editorialActions].includes(action)) return bad('Unknown action.');
  if(!editor&&!['note','proposal','suggest'].includes(action)) return bad('Reviewer code required.',403);
  const target=field(input,'target',180);
  if(!/^(episode|act|scene|riff|cast|pick|gag|lore|session|decision|script|line):[a-z0-9._:-]+$/.test(target))
    return bad('Invalid discussion target.');
  const by=field(input,'writer',60);
  if(/[\r\n\t\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(by))return bad('Use a single-line display name.');
  const body={action,by,target,at:new Date(now).toISOString(),label:field(input,'label',150),
    note:field(input,'note',1600),quote:field(input,'quote',300,false)};
  if(!/^[0-9a-f-]{36}$/.test(input.nonce))return bad('Missing request identifier.');
  // Normalize the writer's contribution before looking up a retry. Ignore
  // server-generated timestamps, before-values and labels from prior records.
  if(action==='cast')body.after=field(input,'after',800);
  if(['suggest','publish','accept'].includes(action)){
    const failure=prepareRecord(input.record,body);
    if(failure)return failure;
  }
  const nonce=await hash(digest+input.nonce);
  async function previousSave(){
    const row=await db.prepare('SELECT seq,target,body FROM discussion WHERE nonce=?').bind(nonce).first();
    if(!row)return null;
    const saved=JSON.parse(row.body);
    if(row.target!==target || saved.action!==action || saved.by!==by ||
       saved.note!==body.note || saved.quote!==body.quote ||
       (!['archive','restore','decline'].includes(action) && saved.label!==body.label) ||
       (action==='cast' && saved.after!==body.after) ||
       (action==='origin' && saved.source!==input.source) ||
       (['accept','decline'].includes(action) && saved.proposal!==input.proposal) ||
       (['suggest','publish','accept'].includes(action) && JSON.stringify(saved.record)!==JSON.stringify(body.record)))
      return bad('Request identifier already used for a different update.',409);
    return json({seq:row.seq});
  }
  const existing=await previousSave();
  if(existing)return existing;
  const version=input.version;
  if(!Number.isSafeInteger(version)||version<0) return bad('Refresh this thread.');
  if(editorialActions.includes(action)){
    const failure=await editorial(db,input,body,editor);
    if(failure)return failure;
  }
  if(action==='cast'){
    if(!target.startsWith('cast:') || !Object.hasOwn(library.cast,target.slice(5)))return bad('Unknown character.');
    const prev=await db.prepare("SELECT body FROM discussion WHERE target=? AND json_extract(body,'$.action')='cast' ORDER BY seq DESC LIMIT 1").bind(target).first();
    body.before=prev?JSON.parse(prev.body).after:library.cast[target.slice(5)];
    if(body.after===body.before) return bad('Enter a different casting choice.');
  }
  const result=await db.prepare(
    // A skipped UNIQUE conflict under OR IGNORE consumes an AUTOINCREMENT
    // number. Exclude existing nonces before inserting to avoid that gap.
    'INSERT INTO discussion(target,body,nonce,actor,stamp) SELECT ?,?,?,?,? '+
    'WHERE (SELECT COALESCE(MAX(seq),0) FROM discussion WHERE target=?)=? '+
    'AND NOT EXISTS (SELECT 1 FROM discussion WHERE nonce=?) '+
    'AND (SELECT COUNT(*) FROM discussion WHERE actor=? AND stamp>?)<30')
    .bind(target,JSON.stringify(body),nonce,actor,now,target,version,nonce,actor,now-60000).run();
  if(!result.meta.changes)return await previousSave() || bad('Thread changed or too many requests. Check the latest notes and retry.',409);
  return json({seq:result.meta.last_row_id});
}
