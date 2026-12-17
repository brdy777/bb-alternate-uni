// New versions are events. Only editor decisions alter the active projection.
const editorialActions=['suggest','publish','accept','decline','archive','restore','origin'];
async function editorial(db,input,body,editor) {
  const {action,target}=body;
  if(action!=='suggest'&&!editor)return bad('Reviewer code required.',403);
  const seed=boardSeed;
  if(action==='origin'){
    if(!Object.hasOwn(seed.outcomes,target)){
      const match=/^riff:riff-live-([1-9]\d*)$/.exec(target);
      if(!match || !(await db.prepare("SELECT seq FROM events WHERE seq=? AND json_extract(body,'$.data.action')='submit'").bind(Number(match[1])).first()))return bad('Unknown outcome.');
    }
    if(typeof input.source!=='string'||(input.source!==''&&!Object.hasOwn(seed.passages,input.source)))return bad('Choose a session passage.');
    body.source=input.source;
    return;
  }
  if(!Object.hasOwn(seed.records,target)&&!/^(gag:|lore:(world|bible):)new-[a-f0-9]{32}$/.test(target))
    return bad('Unknown gag or lore entry.');
  const {results}=await db.prepare('SELECT seq,body FROM discussion WHERE target=? ORDER BY seq').bind(target).all();
  const history=results.map(row=>({...JSON.parse(row.body),seq:row.seq}));
  const latest=history.findLast(e=>['publish','accept','restore','archive'].includes(e.action));
  const current=latest?.record||seed.records[target];
  const archived=latest?.action==='archive';
  if(['archive','restore'].includes(action)){
    if(!current || (action==='restore')!==archived)return bad('This change is no longer available.',409);
    body.record=current;
    body.label=current.title;
    return;
  }
  if(archived)return bad('Restore the entry before editing.',409);
  if(['accept','decline'].includes(action)){
    const p=history.find(e=>e.seq===input.proposal&&e.action==='suggest');
    if(!p||history.some(e=>e.proposal===p.seq))return bad('Proposal already resolved or unavailable.',409);
    body.proposal=p.seq;
    if(action==='decline'){body.label=p.record.title;return;}
    if((latest?.seq||0)>p.seq && input.reconciled!==true)return bad('Review the newer version before merging.',409);
  }
  if(!body.record)return prepareRecord(input.record,body);
}

function prepareRecord(r,body){
  const seed=boardSeed;
  if(!r||typeof r!=='object')return bad('Missing record.');
  if(typeof r.source!=='string'||(r.source&&!Object.hasOwn(seed.passages,r.source)))return bad('Select a valid source.');
  if(!Array.isArray(r.slots)||r.slots.length>129||r.slots.some(x=>typeof x!=='string'||!Object.hasOwn(seed.slots,x)))
    return bad('Choose a Pilot scene, act or episode.');
  body.record={title:field(r,'title',140),body:field(r,'body',4000),characters:field(r,'characters',600,false),
    gaps:field(r,'gaps',1200,false),alternatives:field(r,'alternatives',1200,false),
    slots:[...new Set(r.slots)],source:r.source};
  body.label=body.record.title;
}
