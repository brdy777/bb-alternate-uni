// Rebuild the board from its Markdown baseline and ordered editorial decisions.
const catalog=DATA.board;
const boardFilter={q:'',show:'active'};
const boardVersions=['publish','accept','archive','restore'];
const isBoardKey=k=>k.startsWith('gag:')||/^lore:(world|bible):/.test(k);
const boardGroup=k=>k.startsWith('gag:')?'gags':k.split(':')[1];
const boardHref=k=>'#gags/'+boardGroup(k)+'/'+k;
const sessionHref=path=>'#sessions/'+encodeURIComponent(path);
function boardState(key) {
  const events=threadItems(key);
  const current=events.findLast(e=>boardVersions.includes(e.action));
  const pending=events.filter(e=>e.action==='suggest'&&!events.some(other=>other.proposal===e.seq));
  const record=current?.record||catalog.records[key];
  const archived=current?.action==='archive';
  const status=archived?'Archived':current?'Approved':record?(DATA.gags.find(g=>'gag:'+g.id===key)?.status||'Draft'):pending.length?'Proposed':'Declined';
  return {key,events,current,pending,record,archived,status,shown:record||pending[0]?.record||events.findLast(e=>e.record)?.record};
}
function boardItems(){
  const keys=new Set(Object.keys(catalog.records));
  for(const event of activity.notes)if(isBoardKey(event.target)&&event.record)keys.add(event.target);
  return Array.from(keys,boardState).filter(b=>b.shown);
}
function sourceOf(key){
  if(isBoardKey(key))return boardState(key).shown?.source||'';
  return threadItems(key).findLast(e=>e.action==='origin')?.source??catalog.origins[key]??'';
}
function passageLink(id,full=false){
  const row=catalog.passages[id];
  const session=DATA.sessions.find(s=>s.rel_path===row?.path);
  if(!session)return '<span class="small">Source unlinked</span>';
  const link=`<a href="${sessionHref(row.path)}/${id}">${esc(session.title)}</a>`;
  return full?`<div class="small">From ${link}<blockquote>${inlineMd(row.text.replace(/^- /,''))}</blockquote></div>`:link;
}
function sourceControls(key){
  const source=sourceOf(key);
  return `<div class="origin small">${passageLink(source)}
    ${hosted?`<button class="thread-btn" data-origin="${esc(key)}">${source?'Change source':'Link session'}</button>`:''}</div>`;
}
function slotLink(slot){
  const [pos,id]=slot.split(':');
  const scene=pos==='act'?pilot.scenes.find(s=>slug(s.act)===id)?.id:id;
  return `<a class="slot" href="#episode/${pilot.id}/${scene||pilot.scenes[0].id}">${esc(catalog.slots[slot])}</a>`;
}
function placementText(r){
  return r.slots.map(slotLink).join(' ')||'<span class="small">No Pilot placement</span>';
}
function manageButton(key,label='Manage'){
  return hosted?`<button type="button" class="btn btn-sm" data-manage="${esc(key)}">${label}</button>`:
    pagesPilot?`<a class="btn btn-sm" href="${hostedURL}${boardHref(key)}">Open live room</a>`:'';
}
function boardRow(b,expanded){
  const {key,shown:r,pending,status}=b;
  const original=DATA.gags.find(g=>'gag:'+g.id===key);
  const plain=key.startsWith('gag:')?'Gag':boardGroup(key)==='world'?'World':'Bible';
  const versions=b.events.filter(n=>boardVersions.includes(n.action));
  return `<article class="board-row" id="entry-${key}">
    <details ${expanded?'open':''}>
      <summary><span>${esc(r.title)}</span> <small>${plain} · ${esc(status)}${pending.length?' · '+pending.length+' pending':''}</small></summary>
      <div class="board-copy">
      ${b.current||!b.record?`<p class="preserve">${esc(r.body)}</p>`:original?inlineMd(r.body):`<div data-lore>${renderMd(r.body)}</div>`}
      ${[['Characters',r.characters],['Open questions',r.gaps],['Alternatives',r.alternatives]].filter(([,v])=>v).map(([k,v])=>`<p><b>${k}</b> · ${esc(v)}</p>`).join('')}
      ${original?`<details><summary>Original episode ideas</summary>${inlineMd(original.episodes_text)} ${episodeChips(original.episode_codes)}</details>`:''}
      <p>${placementText(r)}</p>${passageLink(r.source,true)}
      ${noteButton(key,r.title,r.body,'Discussion')}
      ${pending.map(p=>`<div class="pitch-review"><b>Proposal · ${esc(p.by)}</b> ${esc(p.note)}
          <p>${esc(p.record.body)}</p>${placementText(p.record)}
          <button class="btn btn-sm" data-manage="${key}" data-proposal="${p.seq}">Review proposal</button></div>`).join('')}
      ${versions.length||b.events.some(n=>n.action==='decline')?`<details><summary>Version history</summary>
        ${b.events.filter(n=>boardVersions.includes(n.action)||n.action==='decline').reverse().map(n=>`<article>${describe(n)}
        ${n.record&&!b.archived?`<button class="btn btn-sm" data-manage="${key}" data-version="${n.seq}">Use this version</button>`:''}</article>`).join('')}
        ${catalog.records[key]?`<p>Original · ${esc(catalog.records[key].body)}</p>${!b.archived?`<button class="btn btn-sm" data-manage="${key}" data-version="0">Use original</button>`:''}`:''}
        </details>`:''}
      </div>
    </details>
    <div class="board-actions">${r.slots.length?`<span class="small">${r.slots.length} placed</span>`:''}
    ${manageButton(key,b.archived?'Restore':pending.length?'Review':'Manage')}</div>
  </article>`;
}
function boardList(group){
  const focus=location.hash.split('/')[2];
  const items=boardItems().filter(b=>boardGroup(b.key)===group);
  const selected=items.find(b=>b.key===focus);
  if(selected){boardFilter.show=selected.archived||selected.status==='Declined'?'archived':'active';boardFilter.q='';}
  return `<div class="filters">
    <input type="search" aria-label="Search this section" id="board-search" placeholder="Search ideas, cast, sessions or scenes" value="${esc(boardFilter.q)}">
    <select id="board-filter" aria-label="Show entries">${[['active','Active'],['pending','Needs review'],['placed','Placed in Pilot'],['archived','Archived & declined']].map(([value,name])=>`<option value="${value}" ${boardFilter.show===value?'selected':''}>${name}</option>`).join('')}</select>
    ${hosted?`<button class="btn btn-primary btn-sm" data-new-board="${group}">+ New ${group==='gags'?'gag':'lore entry'}</button>`:''}
    <span id="board-count" class="small"></span>
    </div><div class="compact-list" id="board-list"></div>`;
}
function paintBoard(){
  const dest=document.getElementById('board-list');
  if(!dest)return;
  const focus=location.hash.split('/')[2];
  const expanded=new Set([...dest.querySelectorAll('.board-row>details[open]')].map(d=>d.parentElement.id));
  const list=boardItems().filter(b=>{
    if(boardGroup(b.key)!==state.loreSub)return false;
    const hidden=b.archived||b.status==='Declined';
    if((boardFilter.show==='archived')!==hidden)return false;
    if(boardFilter.show==='pending'&&!b.pending.length)return false;
    if(boardFilter.show==='placed'&&!b.record?.slots.length)return false;
    const r=b.shown;
    const source=catalog.passages[r.source];
    return [r.title,r.body,r.characters,r.gaps,r.alternatives,source?.text,DATA.sessions.find(s=>s.rel_path===source?.path)?.title,
      ...r.slots.map(s=>catalog.slots[s])].join(' ').toLowerCase().includes(boardFilter.q.toLowerCase().trim());
  });
  dest.innerHTML=list.map(b=>boardRow(b,b.key===focus||expanded.has('entry-'+b.key))).join('')||'<p class="item-row muted">No matching entries.</p>';
  document.getElementById('board-count').textContent=list.length+' entries';
  annotateSections();
}
function sceneBoard(scene){
  const slots=['episode','act:'+slug(scene.act),'before:'+scene.id,'at:'+scene.id,'after:'+scene.id];
  const rows=boardItems().filter(b=>b.record&&!b.archived);
  const matches=slots.flatMap(slot=>rows.filter(b=>b.record.slots.includes(slot)).map(b=>({b,slot})));
  return `<div class="scene-board"><div class="card-head"><b>Gags &amp; lore · ${matches.length}</b>
    ${hosted?`<button class="btn btn-sm" data-place="${scene.id}">Place here</button>`:''}</div>
    ${matches.map(({b,slot})=>`<div class="placement"><small>${esc(catalog.slots[slot])}</small>
      <div><a href="${boardHref(b.key)}">${esc(b.record.title)}</a> ${manageButton(b.key)}</div>
      <div class="small">${passageLink(b.record.source)}</div></div>`).join('')}</div>`;
}
function allOutcomes(){
  const targets={...catalog.outcomes};
  for(const scene of pilot.scenes)for(const r of scene.riffs){
    targets['riff:'+r.id]={title:r.title,status:r.status,href:'#episode/'+pilot.id+'/'+scene.id+'/'+r.id};
  }
  return targets;
}
function sessionOutcomes(session){
  const rows=[];
  const belongs=id=>catalog.passages[id]?.path===session.rel_path;
  for(const b of boardItems()){
    if(belongs(b.shown.source))rows.push([boardHref(b.key),b.shown.title,b.status,b.shown.source]);
    for(const p of b.pending)if(p.record!==b.shown&&belongs(p.record.source))rows.push([boardHref(b.key),p.record.title,'Proposed',p.record.source]);
  }
  const targets=allOutcomes();
  for(const [key,item] of Object.entries(targets)){
    const source=sourceOf(key);
    if(belongs(source))rows.push([item.href,item.title,threadItems(key).some(n=>n.action==='cast')?'Updated':item.status,source]);
  }
  const requested=location.hash.split('/')[2];
  const selected=belongs(requested)?catalog.passages[requested]:null;
  return `<details class="outcomes" ${selected?'open':''}><summary>Derived from this session (${rows.length})</summary>
    ${selected?`<blockquote class="source-passage">${inlineMd(selected.text.replace(/^- /,''))}</blockquote>`:''}
    ${rows.map(([href,title,status,id])=>`<p><a href="${esc(href)}">${esc(title)}</a> · ${esc(status)} <a class="small" href="${sessionHref(session.rel_path)}/${id}">Passage</a></p>`).join('')||'<p class="small">No confirmed links yet.</p>'}
    </details>${hosted?`<button class="btn btn-sm" data-derive="${esc(session.rel_path)}">Use a passage</button>`:''}`;
}

function newBoardKey(group){
  return (group==='gags'?'gag:':'lore:'+group+':')+'new-'+crypto.randomUUID().replaceAll('-','');
}
function bindSource(form,source,path){
  const session=form.elements.session, passage=form.elements.passage;
  const show=()=>form.querySelector('.source-passage').textContent=catalog.passages[passage.value]?.text||'';
  const list=()=>{
    const items=Object.entries(catalog.passages).filter(([,p])=>p.path===session.value);
    passage.innerHTML='<option value="">Choose a passage</option>'+items.map(([id,p])=>`<option value="${id}">${esc(p.text.slice(0,124))}</option>`).join('');
    passage.required=!!session.value;
    passage.hidden=!session.value;
    show();
  };
  session.value=path||catalog.passages[source]?.path||'';
  session.onchange=list;
  passage.onchange=show;
  list();
  if(source&&!path)passage.value=source;
  show();
}
function sourceFields(){
  return `<label>Original session<select name="session"><option value="">Source unlinked</option>${DATA.sessions.map(s=>`<option value="${esc(s.rel_path)}">${esc(s.date)} · ${esc(s.title)}</option>`).join('')}</select></label>
    <select name="passage" aria-label="Source passage"></select><blockquote class="source-passage"></blockquote>`;
}
function reviewerFields(){
  return `<label>Public credit<input name="credit" value="${esc(room.writer||'')}" required maxlength="60"></label>
    <label>Reason or pitch<input name="reason" required maxlength="600"></label>
    ${reviewCode?'<div class="small">Reviewer access unlocked</div>':'<label>Private room code · Reviewer actions only<input type="password" autocomplete="off" name="code"></label>'}
    <div class="small">Changes and credit are public. Only reviewers can publish.</div>
    <div role="alert" class="save-error"></div>`;
}
function boardForm(key,label,html,read){
  const version=versionOf(key);
  openPanel(label,`<form class="board-form">${html}</form>`);
  notePanel.dataset.target=key;
  notePanel.dataset.version=version;
  const form=notePanel.querySelector('form'), f=form.elements;
  let nonce=crypto.randomUUID(),busy=false,saved=false,last='';
  form.oninput=()=>nonce=crypto.randomUUID();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||saved||!event.submitter)return;
    const action=event.submitter.value,alert=form.querySelector('[role=alert]');
    if(versionOf(key)!==version){
      alert.textContent='Newer changes arrived. Copy your edits and reopen this entry to compare them.';
      return;
    }
    const code=action==='suggest'?'':reviewCode||f.code?.value.trim()||'';
    if(action!=='suggest'&&!code){alert.textContent='Enter the private room code to use reviewer controls.';f.code?.focus();return;}
    if(!f.credit.value.trim()||!f.reason.value.trim()){alert.textContent='Add your display name and a reason.';return;}
    if(action!==last)nonce=crypto.randomUUID();
    last=action;
    if(['archive','restore','decline'].includes(action)&&!confirm(event.submitter.textContent+'? Version history will be preserved.'))return;
    const data=read();
    busy=true;
    if(action==='suggest'&&f.code)f.code.value='';
    const unlock=freezeForm(form);
    alert.textContent='Saving…';
    try{
      const result=await shared(action,{...data,writer:f.credit.value,nonce,version,label:label.slice(0,145),target:key,note:f.reason.value},code);
      saved=true;
      if(activity.reading)await activity.reading;
      await refreshActivity();
      if(!form.isConnected||!notePanel.open)return;
      if(!activity.notes.some(e=>e.seq===result.seq)){alert.textContent='Change saved. Reopen the entry to see the latest version.';return;}
      room.writer=f.credit.value;
      notePanel.close();
      const y=scrollY;
      if(isBoardKey(key)&&location.hash.startsWith('#gags')){
        history.replaceState(null,'',boardHref(key));
      }
      route();
      window.scrollTo(0,y);
      if(location.hash.startsWith('#gags'))document.getElementById('entry-'+key)?.scrollIntoView({block:'center'});
      toast(action==='suggest'?'Proposal saved for review.':'Change saved in the live room.');
    }catch(error){
      alert.textContent=error.message;
      await refreshActivity();
      if(versionOf(key)!==version&&form.isConnected){
        alert.textContent='This record changed. Copy your unsaved edits, then reopen to review the latest version.';
      }
    }finally{
      unlock();
      if(saved)for(const button of form.querySelectorAll('button[type=submit], button:not([type])'))button.disabled=true;
      busy=false;
    }
  };
  return form;
}
function originEditor(key,path=''){
  const row=catalog.outcomes[key]||pilot.scenes.flatMap(s=>s.riffs).find(r=>'riff:'+r.id===key);
  if(!row)return;
  const form=boardForm(key,'Session link · '+row.title,`${sourceFields()}${reviewerFields()}
    <button class="btn btn-primary" value="origin">Save session link</button>`,()=>({source:form.elements.passage.value}));
  bindSource(form,sourceOf(key),path);
}
function editRecord(key,{proposal,version,slot,path}={}){
  const b=boardState(key);
  const p=proposal?b.pending.find(n=>n.seq===Number(proposal)):(!b.record?b.pending[0]:null);
  const prior=version==='0'?catalog.records[key]:b.events.find(n=>n.seq===Number(version))?.record;
  const r=prior||p?.record||b.record||b.shown||{title:'',body:'',slots:[]};
  const slots=new Set(r.slots);
  if(slot)slots.add(slot);
  const stale=p&&b.current?.seq>p.seq;
  const other=b.pending.filter(n=>n!==p);
  const label=r.title||'New '+(key.startsWith('gag:')?'gag':'lore entry');
  const form=boardForm(key,label,`
    ${other.map(n=>`<button type="button" class="btn btn-sm" data-manage="${key}" data-proposal="${n.seq}">Review ${esc(n.by)} · ${esc(n.record.title)}</button>`).join('')}
    ${p?`<div class="pitch-review">Proposed by ${esc(p.by)} · ${esc(p.note)}</div>`:''}
    ${(p||prior)&&b.record?`<details ${stale?'open':''}><summary>Compare with current version</summary>${versionSummary(b.record)}</details>`:''}
    ${stale?'<label><input type="checkbox" name="merge"> I checked the newer version and reconciled the differences.</label>':''}
    <fieldset ${b.archived?'disabled':''}>
    <label>Title<input name="title" required maxlength="140" value="${esc(r.title)}"></label>
    <label>${key.startsWith('gag:')?'Core bit':'Lore'}<textarea required name="body" rows="4" maxlength="4000">${esc(r.body)}</textarea></label>
    <details><summary>Characters, gaps &amp; alternatives</summary>
      ${[['characters','Characters',600],['gaps','Open questions',1200],['alternatives','Alternatives',1200]].map(([k,t,l])=>`<label>${t}<textarea name="${k}" maxlength="${l}">${esc(r[k]||'')}</textarea></label>`).join('')}</details>
    <fieldset><legend>Pilot placements</legend><div class="slot-list"></div>
      <div class="byline"><select aria-label="New placement" name="newSlot"></select>
  </div>
    </fieldset>
    ${sourceFields()}</fieldset>
    ${reviewerFields()}
    <div class="byline">
      ${b.archived?'<button class="btn btn-primary" value="restore">Restore entry</button>':
        p?'<button class="btn btn-primary" value="accept">Accept &amp; publish</button><button class="btn" value="decline" formnovalidate>Decline proposal</button>':
        `<button class="btn btn-primary" value="suggest">Submit proposal</button>
        <button class="btn" value="publish">Publish changes</button>
        ${b.record?'<button class="btn" value="archive" formnovalidate>Archive entry</button>':''}`}
    </div>`,()=>{
      const f=form.elements;
      return {proposal:p?.seq,reconciled:!!f.merge?.checked,record:{slots:[...slots],source:f.passage.value,
        ...Object.fromEntries(['title','body','characters','alternatives','gaps'].map(k=>[k,f[k].value]))}};
    });
  const f=form.elements;
  bindSource(form,r.source,path);
  const options=selected=>Object.entries(catalog.slots).map(([k,v])=>`<option value="${k}" ${k===selected?'selected':''} ${slots.has(k)&&k!==selected?'disabled':''}>${esc(v)}</option>`).join('');
  const render=()=>{
    const box=form.querySelector('.slot-list');
    box.innerHTML=[...slots].map(k=>`<div class="byline"><select aria-label="Move placement" data-move="${k}">${options(k)}</select><button type="button" class="btn btn-sm" data-remove="${k}">Remove</button></div>`).join('');
    f.newSlot.innerHTML='<option value="">＋ Add episode, act or scene</option>'+options('');
    for(const el of box.querySelectorAll('[data-move]'))el.onchange=()=>{slots.delete(el.dataset.move);slots.add(el.value);render();};
    for(const el of box.querySelectorAll('[data-remove]'))el.onclick=()=>{slots.delete(el.dataset.remove);form.oninput();render();};
  };

  render();
  if(f.newSlot)f.newSlot.onchange=()=>{if(f.newSlot.value){slots.add(f.newSlot.value);render();}};
}
function versionSummary(r){
  return `<div class="version"><b>${esc(r.title)}</b><p class="preserve">${esc(r.body)}</p>
    ${[r.characters,r.gaps,r.alternatives].filter(Boolean).map(v=>`<p>${esc(v)}</p>`).join('')}
    ${placementText(r)} ${passageLink(r.source,true)}</div>`;
}
function chooseEntry(slot,path){
  const available=boardItems().filter(b=>b.record&&!b.archived);
  openPanel(path?'Derive from a session':'Place in the Pilot',`<div class="byline">
    <button class="btn" data-new-board="gags">+ Gag</button>
    <button class="btn" data-new-board="world">+ World lore</button>
    <button class="btn" data-new-board="bible">+ Bible entry</button></div>
    <label>Existing gag or lore<select id="choose-record"><option value="">Choose entry</option>
    ${available.map(b=>`<option value="${b.key}">${esc(b.record.title)}</option>`).join('')}</select></label>
    ${path?`<label>Existing writing or decision<select id="choose-outcome"><option value="">Choose outcome</option>
    ${Object.entries(allOutcomes()).map(([k,v])=>`<option value="${k}">${esc(k.split(':')[0])} · ${esc(v.title)}</option>`).join('')}</select></label>`:''}`);
  for(const btn of notePanel.querySelectorAll('[data-new-board]'))btn.onclick=e=>{
    e.stopPropagation();editRecord(newBoardKey(btn.dataset.newBoard),{slot,path});
  };
  notePanel.querySelector('#choose-record').onchange=e=>{if(e.target.value)editRecord(e.target.value,{slot,path});};
  if(path)notePanel.querySelector('#choose-outcome').onchange=e=>originEditor(e.target.value,path);
}
document.addEventListener('click',e=>{
  const btn=e.target.closest('button,a');
  if(!btn)return;
  const d=btn.dataset;
  if(d.manage)editRecord(d.manage,d);
  if(d.newBoard)editRecord(newBoardKey(d.newBoard));
  if(d.place)chooseEntry('at:'+d.place);
  if(d.origin)originEditor(d.origin);
  if(d.derive)chooseEntry(null,d.derive);
  if(btn.tagName==='A'&&notePanel.contains(btn))notePanel.close();
});
